"""Check simulation observations against the shared Montréal catalogue without placing orders."""

import argparse
from collections import Counter
import json
from pathlib import Path
import re

from evaluate_matching import MatchingEvaluator
from match_confirmed_plan import MATCHES, match_confirmed_plan


DEFAULT_DATABASE = Path(__file__).resolve().parents[2] / ".local-run" / "customers.sqlite"


def compact_option(strategy, status, groups):
    """Allowlist costs and counts. Never export identities, coordinates, answers or free text."""
    items = [item for group in groups for item in group["equipment"]]
    return {
        "strategy": strategy,
        "status": status,
        "knownSubtotalCents": sum(group["knownSubtotalCents"] for group in groups),
        "laborEstimateCents": sum(group["laborEstimateCents"] for group in groups),
        "equipmentKnownCostCents": sum(group["equipmentKnownCostCents"] for group in groups),
        "depositCents": sum(item.get("depositCents", 0) for item in items),
        "paidCrewByGroup": [len(group["workers"]) for group in groups],
        "equipmentStatusCounts": dict(Counter(item["status"] for item in items)),
    }


def compact_evaluation(result, *, fixture):
    if fixture:
        evaluations = [result]
        options = [compact_option("fixture", roster["status"], [roster])
                   for roster in result["rosters"] if roster["status"] in MATCHES]
    else:
        evaluations = [group for variant in result.get("evaluations", []) for group in variant]
        options = [compact_option(option["strategy"], option["status"], option["groups"])
                   for option in result.get("options", []) if option["status"] in MATCHES]
    rejected = Counter()
    missing = Counter()
    for group in evaluations:
        rejected.update(group.get("providerRejections", {}))
        missing.update(value.split(":", 1)[0] for value in group.get("missingCoverage", []))
    return {
        "status": result["status"],
        "options": options,
        "evaluatedGroups": len(evaluations),
        "calendarRejections": rejected["calendar"],
        "verificationRejections": rejected["verification"],
        "unrelatedSkillRejections": rejected["unrelated_skills"],
        "qualificationGap": not options and (
            result["status"] == "unclassified_skill_or_trade" or missing["trade"] + missing["skill"] > 0),
        "equipmentGap": not options and any(group["status"] == "blocked_by_equipment" for group in evaluations),
    }


def summarize(rows):
    return {
        "statusCounts": dict(Counter(row["status"] for row in rows)),
        "casesWithOptions": sum(bool(row["options"]) for row in rows),
        "optionCount": sum(len(row["options"]) for row in rows),
        "calendarRejections": sum(row["calendarRejections"] for row in rows),
        "verificationRejections": sum(row["verificationRejections"] for row in rows),
        "unrelatedSkillRejections": sum(row["unrelatedSkillRejections"] for row in rows),
        "qualificationGapCases": sum(row["qualificationGap"] for row in rows),
        "equipmentGapCases": sum(row["equipmentGap"] for row in rows),
    }


def indexed(rows):
    result = {}
    for row in rows:
        key = row.get("id")
        if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", key) or key in result:
            raise ValueError("Expected unique scenario codes.")
        result[key] = row
    if not result:
        raise ValueError("The batch is empty.")
    return result


def verify(database, scenarios, observations):
    # MatchingEvaluator opens SQLite with mode=ro and snapshots the seeded tables once per batch.
    catalogue = MatchingEvaluator(database)
    cases = []
    for key, row in observations.items():
        scenario = scenarios.get(key)
        if not scenario or not row.get("turns") or row["turns"][0]["input"].get("request") != scenario["request"]:
            raise ValueError(f"Observation {key} does not match its source scenario.")
        confirmed = row.get("planConfirmed") is True
        if confirmed and (row.get("incompleteConfirmed") or row.get("gateStatus") != "cleared"
                          or row.get("openQuestions") or row.get("lastError")):
            plan = {"status": "confirmation_needs_review"}
        elif confirmed:
            plan = match_confirmed_plan(catalogue, scenario, row)
        else:
            plan = {"status": "plan_not_confirmed"}
        # This independent diagnostic uses the scenario author's expected requirements.
        # It must never be substituted for a plan match when the planner is blocked.
        diagnostic = catalogue.evaluate(scenario)
        cases.append({"id": key, "planConfirmed": confirmed,
                      "matching_plan": compact_evaluation(plan, fixture=False),
                      "matching_fixture": compact_evaluation(diagnostic, fixture=True)})
    roles = Counter(profile["role"] for profile in catalogue.providers)
    return {
        "schemaVersion": 1, "currency": "CAD", "approvedOrReserved": False,
        "fixtureDate": catalogue.reference_date.isoformat(),
        "catalogue": {"helpers": roles["helper"], "professionals": roles["professional"],
                      "equipmentListings": len(catalogue.equipment)},
        "interpretation": {
            "matching_plan": "Checks confirmed work against simulated workers and stock.",
            "matching_fixture": "Diagnostic only. Checks the original scenario even if the plan is blocked.",
            "rejections": "Candidate checks per evaluated group, including alternative teams. Not distinct workers.",
            "costs": "Known labor and equipment only. Deposits are separate. Unknown purchases and taxes are excluded.",
            "distance": "Straight-line distances with simulated addresses and schedules.",
        },
        "summary": {"cases": len(cases), "confirmed": sum(case["planConfirmed"] for case in cases),
                    **{name: summarize([case[name] for case in cases]) for name in ("matching_plan", "matching_fixture")}},
        "cases": cases,
    }


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--database", type=Path, default=DEFAULT_DATABASE)
    cli.add_argument("--scenarios", type=Path, required=True, help="Prepared scenario JSON array.")
    cli.add_argument("--observations", type=Path, required=True, help="JSONL output of run_planner.ts.")
    cli.add_argument("--output", type=Path, required=True, help="New JSON report path.")
    args = cli.parse_args()
    try:
        scenarios = indexed(json.loads(args.scenarios.read_text(encoding="utf-8-sig")))
        with args.observations.open(encoding="utf-8-sig") as source:
            observations = indexed(json.loads(line) for line in source if line.strip())
        report = verify(args.database, scenarios, observations)
        with args.output.open("x", encoding="utf-8", newline="\n") as output:
            json.dump(report, output, ensure_ascii=False, indent=2)
            output.write("\n")
    except (OSError, ValueError, KeyError, TypeError, IndexError) as exc:
        cli.error(str(exc))
    print(json.dumps(report["summary"]))


if __name__ == "__main__":
    main()
