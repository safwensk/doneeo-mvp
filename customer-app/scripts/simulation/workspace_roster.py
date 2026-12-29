"""Read-only catalogue check for an authenticated, confirmed local preview quote."""
import json
from datetime import date, datetime, timezone
from pathlib import Path
import re
import sys

# Invoked with -I. Only the trusted directory beside this file supplies local modules.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from evaluate_matching import MatchingEvaluator, local_datetime, normalize
from match_confirmed_plan import match_confirmed_plan, parse_clock


def check(database, payload, now=None):
    analysis = payload["analysis"]
    if not analysis.get("planConfirmed") or analysis.get("rulesGate", {}).get("status") != "cleared":
        return {"status": "plan_not_confirmed"}
    model = analysis["intelligence"]
    if not model.get("workstreams") or not model["estimate"].get("ready") or model.get("unresolved"):
        return {"status": "plan_not_confirmed"}
    now = now or datetime.now(timezone.utc)
    schedule = analysis.get("scheduleWindow") or {}
    text = str(analysis.get("extractedAnswers", {}).get("schedule", ""))
    day = re.search(r"\b\d{4}-\d\d-\d\d\b", text + " " + str(schedule.get("dateLabel", "")))
    explicit = re.search(r"\b\d{1,2}:\d{2}(?:\s*[AP]M)?\b", text, re.I)
    timing = payload.get("timing") or {}
    clock = timing.get("arrivalTime") or schedule.get("arrivalTime") or (explicit and explicit[0])
    if not day or not clock or not parse_clock(clock):
        return {"status": "schedule_needs_review"}
    try:
        start = local_datetime(date.fromisoformat(day[0]), parse_clock(clock))
    except ValueError:
        return {"status": "schedule_needs_review"}
    if start <= now:
        return {"status": "schedule_needs_review"}
    if analysis.get("visitSchedule") or (analysis.get("recurrence", {}).get("recurring") and
            any(p.get("firstVisitOnly") for p in model.get("primitives", []))):
        return {"status": "schedule_needs_review"}
    # Respect the selected participation and supply choices. Do not count a customer as
    # paid crew and do not rely on the stock of sample people shown on a demo card.
    if not payload.get("customerParticipation"):
        for stream in model["workstreams"]:
            stream.pop("customerContribution", None)
    supplied = {row["id"] for row in (payload.get("equipmentRows") or []) if row.get("source") == "Customer"}
    for resource in model.get("resources", []):
        if resource["id"] in supplied:
            resource["status"] = "customer_confirmed"
    catalogue = MatchingEvaluator(database)
    catalogue.reference_millis = int(now.timestamp() * 1000)
    # Resolve only unique catalogue addresses. Never guess a street from a neighbourhood.
    aliases = {}
    for location in catalogue.locations.values():
        for suffix in ("", ", Montréal", ", Montréal, QC"):
            key = normalize(location["address"] + suffix)
            if key in aliases and aliases[key] != location["id"]:
                aliases[key] = None
            else:
                aliases[key] = location["id"]
    catalogue.addresses.update({key: value for key, value in aliases.items() if key and value is not None})
    scenario = {"id": "workspace", "startDate": day[0], "startLocalTime": clock,
                "serviceAddress": "", "pickupAddress": "", "deliveryAddress": ""}
    observed = {"planConfirmed": True, "turns": [{"output": {"analysis": analysis}}]}
    result = match_confirmed_plan(catalogue, scenario, observed, timing=timing)
    options = result["options"]
    return {"status": result["status"], "optionCount": len(options),
            "requiresApproval": bool(options) and all(o["status"] == "requires_customer_approval" for o in options)}


if __name__ == "__main__":
    try:
        raw = sys.stdin.buffer.read(500001)
        if len(raw) > 500000:
            raise ValueError("Oversize input")
        print(json.dumps(check(Path(sys.argv[1]), json.loads(raw))))
    except (ValueError, TypeError, KeyError, IndexError, OverflowError, OSError):
        print('{"status":"catalogue_unavailable"}')
