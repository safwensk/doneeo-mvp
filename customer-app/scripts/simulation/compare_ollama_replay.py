"""Compare two saved Doneeo replays without calling a model."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
from statistics import median

from compare_task_ml import AUDIT, audit
from evaluate_matching import MatchingEvaluator
from match_confirmed_plan import match_confirmed_plan


def read_replay(path, ids):
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line.strip()]
    indexed = {row["id"]: row for row in rows}
    if len(rows) != len(ids) or indexed.keys() != set(ids):
        raise ValueError(f"{path} must contain exactly one result for each selected case.")
    return [indexed[case_id] for case_id in ids]


def final_crew(row):
    for turn in reversed(row["turns"]):
        analysis = turn["output"].get("analysis")
        if analysis:
            model = analysis.get("intelligence") or {}
            return (model.get("manpower") or {}).get("minimum")
    return None


def signals(row):
    evidence = row["taskCoverage"]
    return sum(task["evidence"] is not None for task in evidence), len(evidence)


def contribution(row):
    modes = row["modes"]
    if any(mode.startswith("ollama-architect") for mode in modes):
        return "Revised plan"
    if any(mode.startswith("ollama-clarification") for mode in modes):
        return "Clarification"
    attempt = row.get("ollama", {})
    if attempt.get("calls", 0):
        return "Response unused" if attempt.get("returned") else "No response"
    return "Local rules"


def summarize(scenarios, rows, catalogue):
    counts = [signals(row) for row in rows]
    crews = [(final_crew(row), case["minWorkers"]) for case, row in zip(scenarios, rows)]
    model_times = [row["ollama"]["totalMs"] for row in rows if row.get("ollama", {}).get("calls", 0)]
    changes = [contribution(row) for row in rows]
    metrics = {
        "Confirmed plans": sum(row["planConfirmed"] for row in rows),
        "Blocked plans": sum(row["gateStatus"] == "blocked" for row in rows),
        "Waiting for information": sum(row["gateStatus"] == "needs_information" for row in rows),
        "Expected task signals present": f"{sum(found for found, _ in counts)}/{sum(total for _, total in counts)}",
        "Cases with all expected task signals": sum(total > 0 and found == total for found, total in counts),
        "Cases below expected minimum crew": sum(crew is not None and crew < expected for crew, expected in crews),
        "Cases without a crew assessment": sum(crew is None for crew, _ in crews),
        "Required questions still open": sum(len(row["openQuestions"]) for row in rows),
        "Cases with repeated questions after an answer": sum(bool(row["questionIdsRepeatedAfterAnswer"]) for row in rows),
        "Cases with an accepted model revision": changes.count("Revised plan"),
        "Cases with an accepted model clarification": changes.count("Clarification"),
        "Ollama calls": sum(row.get("ollama", {}).get("calls", 0) for row in rows),
        "Cases with a model response": sum(bool(row.get("ollama", {}).get("returned")) for row in rows),
        "Cases with a model error": sum(bool(row.get("ollama", {}).get("error")) for row in rows),
        "Median first planner response (s)": f"{median(row['firstMs'] for row in rows) / 1000:.2f}",
        "Total time in local model calls (min)": f"{sum(model_times) / 60000:.2f}",
        "Median model time per called case (s)": f"{median(model_times) / 1000:.1f}" if model_times else "—",
    }
    if catalogue is not None:
        confirmed = [(case, row) for case, row in zip(scenarios, rows) if row["planConfirmed"]]
        metrics["Confirmed plans with a simulated SQLite crew option"] = sum(
            bool(match_confirmed_plan(catalogue, case, row)["options"]) for case, row in confirmed
        )
    return metrics


def case_summary(row, expected):
    found, total = signals(row)
    crew = final_crew(row)
    status = "confirmed" if row["planConfirmed"] else (row["gateStatus"] or "unassessed").replace("_", " ")
    return f"{status}, {found}/{total} signals, crew {crew if crew is not None else '—'}/{expected}, {len(row['openQuestions'])} open"


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--scenarios", type=Path, required=True)
    cli.add_argument("--rules", type=Path, required=True)
    cli.add_argument("--ollama", type=Path, required=True)
    cli.add_argument("--output", type=Path, required=True)
    cli.add_argument("--database", type=Path, help="Optional read-only SQLite test roster")
    args = cli.parse_args()
    inputs = (args.scenarios, args.rules, args.ollama, *((args.database,) if args.database else ()))
    if args.output.resolve() in {path.resolve() for path in inputs}:
        cli.error("The output must be separate from the saved inputs.")
    fixture = args.scenarios.read_bytes()
    scenarios = json.loads(fixture.decode("utf-8-sig"))
    ids = [case["id"] for case in scenarios]
    if not ids or len(set(ids)) != len(ids):
        cli.error("Select at least one scenario with a unique ID.")
    rules = read_replay(args.rules, ids)
    ollama = read_replay(args.ollama, ids)
    if any(row.get("ollama", {}).get("calls", 0) for row in rules):
        cli.error("The rules-only replay contains model calls.")
    if any(left.get("taskMl") != right.get("taskMl") for left, right in zip(rules, ollama)):
        cli.error("Run both arms with the same task classifier setting.")
    catalogue = MatchingEvaluator(args.database) if args.database else None
    rules_metrics = summarize(scenarios, rules, catalogue)
    ollama_metrics = summarize(scenarios, ollama, catalogue)
    lines = [
        "# Doneeo local Ollama pilot", "",
        f"{len(scenarios)} paired cases. Scenario SHA-256 `{sha256(fixture).hexdigest()}`.", "",
        "| Metric | Rules only | Rules with Ollama |", "|---|---:|---:|",
        *(f"| {name} | {value} | {ollama_metrics[name]} |" for name, value in rules_metrics.items()),
        "", "## Final planner outputs", "",
        "| Case | Rules only | Rules with Ollama | Model contribution |", "|---|---|---|---|",
        *(f"| {case['id']} | {case_summary(left, case['minWorkers'])} | {case_summary(right, case['minWorkers'])} | {contribution(right)} |"
          for case, left, right in zip(scenarios, rules, ollama)),
    ]
    focused = [(left, right) for left, right in zip(rules, ollama) if left["id"] in AUDIT]
    if focused:
        lines.extend(["", "## Existing focused scope checks", "",
                      "| Case | Rules only | Rules with Ollama |", "|---|---|---|",
                      *(f"| {left['id']} | {audit(left)[0]} | {audit(right)[0]} |" for left, right in focused)])
    lines.extend([
        "", "Coverage uses expected-task keywords in the final output after Doneeo's checks. Keywords can miss equivalent phrasing or overlook extra work, so use the original request and final plan for semantic review.",
        "Crew compares the planner's minimum with each test scenario's expected floor. A crew figure in a blocked plan is provisional. Model time includes warm-up in this run.",
        "",
    ])
    args.output.write_text("\n".join(lines), encoding="utf-8")
    print(args.output)


if __name__ == "__main__":
    main()
