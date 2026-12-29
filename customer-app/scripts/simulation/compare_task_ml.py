"""Replay the planning endpoint with the task classifier off and on."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
from statistics import median
import subprocess
import unicodedata

from evaluate_matching import MatchingEvaluator
from match_confirmed_plan import match_confirmed_plan


AUDIT = {
    "ST06": (
        [("Move the bike to the next room", r"\b(?:move|carry|lift|reposition)\b.*\b(?:bike|bicycle)\b.*\b(?:next|adjoining) room\b")],
        [("Treat the door as the object to move", r"^\s*(?:move|reposition|carry|lift).*(?:\bthe door\b|\ba door\b)"),
         ("Ask how to move a door", r"^question:door_(?:details|access_fit)$")],
    ),
    "ST16": (
        [("Sort papers into labelled folders", r"\b(?:sort|fil[ei]|organi[sz])\w*\b.*\b(?:papers?|documents?)\b.*\bfolders?\b")],
        [("Assemble furniture", r"^\s*assemble\b.*\b(?:furniture|bookcase)\b"),
         ("Move the bookcase", r"^\s*(?:move|carry|reposition)\b.*\bbookcase\b"),
         ("Dispose of papers", r"^\s*(?:discard|dispose|recycle)\b.*\b(?:papers?|documents?)\b")],
    ),
    "MT03": (
        [("Disassemble the bed", r"\b(?:disassembl|dismantl)\w*\b.*\bbed\b"),
         ("Store the parts in the closet", r"\b(?:place|put|store|keep)\b.*\bparts\b.*\bcloset\b"),
         ("Clean the living-room carpet", r"\b(?:clean|extract|shampoo)\w*\b.*\bcarpet\b"),
         ("Return the keys to the designated box", r"\b(?:return|drop|place)\b.*\bkeys\b.*\bbox\b")],
        [],
    ),
    "MT23": (
        [("Replace and verify the dimmer", r"\b(?:replace|swap)\b.*\bdimmer\b.*\b(?:verify|check|test)\b"),
         ("Assemble the nightstands", r"\bassemble\b.*\bnightstands?\b"),
         ("Take the rug to a donation centre", r"\brug\b.*\bdonat")],
        [],
    ),
    "MT24": (
        [("Sort the garage clutter", r"\b(?:sort|organi[sz]|declutter)\w*\b.*\b(?:garage|clutter|keep/donate)\b"),
         ("Carry donation bags to the car", r"\b(?:carry|move|take|load)\w*\b.*\bdonation bags\b.*\b(?:car|vehicle|driveway)\b"),
         ("Vacuum the garage floor", r"\bvacuum\b.*\b(?:garage floor|garage)\b")],
        [("Move a vacuum as cargo", r"^\s*(?:move|carry|reposition)\b.*\bvacuum(?: cleaner)?\b"),
         ("Open the family photos box", r"^\s*(?:open|unpack)\b.*\bfamily photos\b")],
    ),
    "RC14": (
        [("Move the donation boxes into storage", r"\b(?:carry|move|take|transfer|place)\w*\b.*\bbox(?:es)?\b.*\bstorage\b"),
         ("Sort boxes by their existing labels", r"\b(?:sort|organi[sz])\w*\b.*\bbox(?:es)?\b.*\blabel\w*\b")],
        [],
    ),
}


def fold(text):
    return "".join(char for char in unicodedata.normalize("NFKD", text.casefold())
                   if not unicodedata.combining(char))


def audit(outcome):
    expected, excluded = AUDIT[outcome["id"]]
    analysis = next((turn["output"]["analysis"] for turn in reversed(outcome["turns"])
                     if turn["output"].get("analysis")), {})
    steps = [*analysis.get("tasks", []), *analysis.get("executionSteps", [])]
    steps.extend(phase["label"] for phase in (analysis.get("intelligence") or {}).get("primitives", []))
    steps.extend(f"question:{question['id']}" for question in outcome["openQuestions"])
    steps = [fold(step) for step in steps]
    missing = [label for label, pattern in expected if not any(re.search(pattern, step) for step in steps)]
    extras = [label for label, pattern in excluded if any(re.search(pattern, step) for step in steps)]
    issues = [*(f"Missing: {label}" for label in missing), *(f"Extra: {label}" for label in extras)]
    return "; ".join(issues) if issues else "All audited checks passed", not issues


def summarize(scenarios, observations, catalogue):
    pairs = [(case, observations[case["id"]]) for case in scenarios]
    outcomes = [outcome for _, outcome in pairs]
    confirmed = [(case, outcome) for case, outcome in pairs if outcome["planConfirmed"]]
    matches = [match_confirmed_plan(catalogue, case, outcome) for case, outcome in confirmed]
    audits = {row["id"]: audit(row) for row in outcomes if row["id"] in AUDIT}
    quote_checks = [quote for row in outcomes for quote in row["sampleMatcher"]["quoteChecks"]]
    metrics = {
        "Requests": len(outcomes),
        "Confirmed plans": len(confirmed),
        "Confirmed plans saved as learning cases": sum(row.get("learningCaseRecorded", False) for _, row in confirmed),
        "Cases influenced by the task classifier": sum(row["taskMlUsed"] for row in outcomes),
        "Rules blocked": sum(row["gateStatus"] == "blocked" for row in outcomes),
        "Waiting for information": sum(row["gateStatus"] == "needs_information" for row in outcomes),
        "Confirmed with a missing or generic execution phase": sum(row["incompleteConfirmed"] for row in outcomes),
        "All expected-task keyword signals in final draft": sum(row["taskCoverageCompleteBySignals"] for row in outcomes),
        "Confirmed with all expected-task keyword signals": sum(row["taskCoverageCompleteBySignals"] for _, row in confirmed),
        "All diagnostic scope checks passed": f"{sum(passed for _, passed in audits.values())}/{len(audits)}",
        "Planner calls": sum(len(row["turns"]) for row in outcomes),
        "Failed planner calls": sum(turn["status"] >= 400 for row in outcomes for turn in row["turns"]),
        "Mean required questions at first response": round(sum(row["initialQuestionCount"] for row in outcomes) / len(outcomes), 2),
        "Cases with repeated required questions": sum(bool(row["questionIdsRepeatedAfterAnswer"]) for row in outcomes),
        "Median initial response (ms, local)": median(row["firstMs"] for row in outcomes),
        "Confirmed plans with at least one SQLite crew option": sum(bool(match["options"]) for match in matches),
        "Confirmed plans with SQLite option and no pending approval": sum(match["status"] == "feasible_in_fixture" for match in matches),
        "Actual quote checks passing": f"{sum(200 <= quote['status'] < 300 for quote in quote_checks)}/{len(quote_checks)}",
    }
    return metrics, audits


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--scenarios", type=Path, required=True)
    cli.add_argument("--database", type=Path, required=True)
    cli.add_argument("--output-dir", type=Path, required=True)
    cli.add_argument("--report-only", action="store_true", help="Rebuild the report from existing paired observations.")
    args = cli.parse_args()
    fixture = args.scenarios.resolve(strict=True)
    database = args.database.resolve(strict=True)
    scenarios = json.loads(fixture.read_text(encoding="utf-8"))
    ids = {case["id"] for case in scenarios}
    if not scenarios or len(ids) != len(scenarios):
        cli.error("The scenario fixture must contain at least one unique request.")
    output_dir = args.output_dir.resolve()
    if not args.report_only:
        node = shutil.which("node")
        if not node:
            cli.error("Node.js 22.13+ is required to run the planner replay.")
        output_dir.mkdir(parents=True)
        script = Path(__file__).resolve().with_name("run_planner.ts")
        for arm in ("off", "on"):
            observations_path = output_dir / f"classifier-{arm}.jsonl"
            subprocess.run([node, "--import", "tsx", str(script), str(fixture), str(observations_path),
                            "--memory-off", f"--task-ml-{arm}"], cwd=script.parents[3], check=True)
    catalogue = MatchingEvaluator(database)
    observations = {}
    summaries = {}
    for arm in ("off", "on"):
        rows = [json.loads(line) for line in (output_dir / f"classifier-{arm}.jsonl").read_text(encoding="utf-8").splitlines()]
        observations[arm] = {row["id"]: row for row in rows}
        if len(rows) != len(ids) or observations[arm].keys() != ids or any(row["taskMl"] != arm for row in rows):
            raise ValueError(f"Replay {arm} did not produce exactly one observation per case with the expected flag.")
        summaries[arm] = summarize(scenarios, observations[arm], catalogue)

    off_metrics, off_audits = summaries["off"]
    on_metrics, on_audits = summaries["on"]
    changed = [scenario["id"] for scenario in scenarios
               if any(observations["off"][scenario["id"]][field] != observations["on"][scenario["id"]][field]
                      for field in ("planConfirmed", "gateStatus", "taskCoverageCompleteBySignals"))]
    fixture_hash = sha256(fixture.read_bytes()).hexdigest()
    model_versions = sorted({version for row in observations["on"].values() for turn in row["turns"]
                             if (version := (turn["output"].get("analysis") or {}).get("localTaskModel"))})
    lines = [
        "# Doneeo task classifier replay", "",
        f"Identical requests and scripted answer rules in both arms. Scenario SHA-256 `{fixture_hash}`.",
        f"Model versions observed in plans: {', '.join(model_versions) or 'none'}.",
        "Each arm used an isolated database, confirmed-plan template memory disabled, and zero external model calls.",
        "The paired replay performs inference on the supplied cases. Keyword evidence is a coverage signal and can miss paraphrases or extra work.",
        "SQLite matching was evaluated only for confirmed plans. Crew options are simulated and may require approval.",
        "Response times come from one local run per arm and include process warm-up.",
        "", "| Metric | Classifier off | Classifier on |", "|---|---:|---:|",
        *(f"| {name} | {value} | {on_metrics[name]} |" for name, value in off_metrics.items()),
        "", "## Diagnostic scope checks", "",
        "These checks use separately specified task and exclusion phrases. They measure plan scope evidence regardless of confirmation status.",
        "", "| Case | Classifier off | Classifier on |", "|---|---|---|",
        *(f"| {case_id} | {result[0]} | {on_audits[case_id][0]} |" for case_id, result in off_audits.items()),
        "", "Cases with a change in confirmation, gate status, or full keyword coverage.",
        ", ".join(changed) if changed else "None.", "",
    ]
    report = output_dir / "comparison.md"
    report.write_text("\n".join(lines), encoding="utf-8")
    print(report)


if __name__ == "__main__":
    main()
