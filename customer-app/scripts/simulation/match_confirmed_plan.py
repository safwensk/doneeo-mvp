"""Compare SQLite rosters against the plan Doneeo actually confirmed."""

from calendar import monthrange
from datetime import date, time, timedelta
from itertools import product
import re

from evaluate_matching import find_required_skills, local_datetime, normalize


DOMAIN_SKILLS = {
    "cleaning": "Cleaning", "organization": "Organizing", "furniture_assembly": "Furniture assembly",
    "painting": "Painting", "yard_garden": "Outdoor work", "mounting": "Wall mounting",
    "appliance_installation": "Appliance installation", "elder_support": "Companionship",
}
DOMAIN_TRADES = {"plumbing": "Plumbing", "electrical": "Electrical", "hvac": "Heating and ventilation",
                 "ventilation": "Heating and ventilation", "refrigeration": "Refrigeration"}
EQUIPMENT_NAMES = {
    "blankets": ("Moving blankets",), "straps": ("Cargo straps",), "dolly": ("Furniture dolly",),
    "appliance_dolly": ("Appliance dolly",), "screen_case": ("Padded TV case",), "drill": ("Cordless drill",),
    "level": ("Spirit level",), "ladder": ("Step ladder",), "assembly_tools": ("Hand tools",),
    "plumbing_tools": ("Pipe wrench",), "electrical_tools": ("Electrical multimeter",),
    "vacuum": ("Wet/dry vacuum",), "mop": ("Mop and bucket",), "cleaning_equipment": ("Wet/dry vacuum", "Mop and bucket"),
    "mower": ("Lawn mower",), "trimmer": ("Garden trimmer",),
}
LARGE_CARGO = re.compile(r"\b(?:dishwasher|washing machine|refrigerator|fridge|stove|wardrobe|couch|sofa|tv|television)\b", re.I)
MATCHES = {"feasible_in_fixture", "requires_customer_approval"}


def confirmed_locations(analysis, scenario, catalogue):
    anchors = {normalize(scenario[name]): scenario.get(key) for name, key in (
        ("serviceAddress", "locationId"), ("pickupAddress", "pickupLocationId"), ("deliveryAddress", "deliveryLocationId"))}

    def lookup(address):
        key = normalize(address)
        # A named retailer uses the test point explicitly attached during case preparation.
        if key == "costco anjou" and normalize(scenario["pickupAddress"]).startswith("costco anjou "):
            return scenario.get("pickupLocationId")
        return catalogue.addresses.get(key) or anchors.get(key)

    stops = [node["location"] for node in analysis.get("routeNodes", [])]
    answers = analysis.get("extractedAnswers", {})
    local_address = (analysis.get("handlingAndDelivery") or {}).get("onsiteAddress") or answers.get("service_address")
    if not local_address and len(stops) == 1:
        local_address = stops[0]
    if not local_address and stops:
        local_address = stops[-1]
    return (local_address or "Service address to verify", lookup(local_address)), [(stop, lookup(stop)) for stop in stops]


def parse_clock(value):
    parsed = re.fullmatch(r"(\d{1,2}):(\d{2})(?:\s*(AM|PM))?", value.strip(), re.I)
    if not parsed:
        return None
    hour, minute = int(parsed[1]), int(parsed[2])
    if parsed[3]:
        if not 1 <= hour <= 12:
            return None
        hour = hour % 12 + (12 if parsed[3].upper() == "PM" else 0)
    if hour >= 24 or minute >= 60:
        return None
    return time(hour, minute)


def visit_windows(analysis, scenario, duration):
    schedule = analysis.get("scheduleWindow") or {}
    clock = parse_clock(schedule.get("arrivalTime") or scenario["startLocalTime"])
    if not clock:
        return [], "unconfirmed_arrival"
    day_label = schedule.get("dateLabel") or ""
    start = date.fromisoformat(day_label if re.fullmatch(r"\d{4}-\d{2}-\d{2}", day_label) else scenario["startDate"])
    if schedule.get("deadlineTime"):
        deadline = parse_clock(schedule["deadlineTime"])
        if deadline is None:
            return [], "unconfirmed_deadline"
        minutes = 60 * (deadline.hour - clock.hour) + deadline.minute - clock.minute
        if minutes < 0:
            minutes += 1440
        if duration > minutes:
            return [], "deadline_conflicts_with_plan_duration"
    days = [start]
    recurrence = analysis.get("recurrence", {})
    if recurrence.get("recurring"):
        cadence = recurrence.get("cadence") or {}
        count = cadence.get("visitCount")
        if not isinstance(count, int) or not 1 <= count <= 31:
            return [], "unconfirmed_series_length"
        interval = cadence.get("interval", 0)
        unit = cadence.get("unit")
        if not isinstance(interval, int) or interval < 1 or unit not in {"day", "week", "month"}:
            return [], "unconfirmed_series_cadence"
        if cadence.get("visitsPerPeriod", 1) > 1:
            return [], "multiple_visits_until_exact_dates_confirmed"
        if unit == "month":
            if cadence.get("weekdays"):
                return [], "monthly_weekday_dates_to_verify"
            days = []
            for index in range(count):
                year, month = divmod(start.year * 12 + start.month - 1 + interval * index, 12)
                days.append(date(year, month + 1, min(start.day, monthrange(year, month + 1)[1])))
        else:
            days = [start + timedelta(days=index * interval * (7 if unit == "week" else 1)) for index in range(count)]
    begin = [local_datetime(day, clock) for day in days]
    return [(time_at, time_at + timedelta(minutes=duration)) for time_at in begin], None


def work_requirements(stream, phases, analysis):
    domain, title = stream["domain"], stream["title"]
    actions = {phase.get("workAction") for phase in phases}
    driving = stream.get("serviceGroup") == "transport" or bool(actions & {"pickup", "delivery"})
    trades = set(stream.get("requiredTrades") or [])
    if not trades and stream.get("qualification") == "licensed_professional":
        if domain in DOMAIN_TRADES:
            trades.add(DOMAIN_TRADES[domain])
        elif domain == "appliance_installation":
            answers = analysis.get("extractedAnswers", {})
            if "hardwired" in str(answers.get("dishwasher_power_connection", "")).lower():
                trades.add("Electrical")
            if "new or modified" in str(answers.get("dishwasher_connection_scope", "")).lower():
                trades.add("Plumbing")
        if not trades:
            return None
    if stream.get("qualification") in {"regulated_care_provider", "specialist_only"} and not trades:
        return None
    if trades:
        skills = set()
    elif domain == "general_maintenance" and stream.get("assignedRole") == "Hardware adjustment":
        # Restricted to ordinary furniture hardware, never a fallback for all repairs.
        if not re.search(r"\b(?:drawer|cabinet|cupboard|wardrobe|tiroir|armoire|placard)\b", normalize(title)):
            return None
        skills = {"Furniture assembly"}
    elif domain == "transport_handling":
        skills = {"Delivery" if driving else "Lifting and moving"}
    elif domain in DOMAIN_SKILLS:
        skills = {DOMAIN_SKILLS[domain]}
    else:
        skills, _, _ = find_required_skills({"tasks": [{"label": title, "signals": [phase["label"] for phase in phases]}]})
        if not skills:
            return None
    allowed = {"Cargo van", "Truck"} if driving and LARGE_CARGO.search(title) else set()
    return skills, trades, driving, allowed


def equipment_specs(analysis, identifiers, driving):
    resources = {item["id"]: item for item in analysis["intelligence"].get("resources", [])}
    items = []
    for item in analysis.get("equipment", []):
        identity = item["id"]
        if identity not in identifiers or not item.get("required") or identity == "ppe":
            continue
        if driving and identity == "vehicle":
            # The verified vehicle is part of the selected provider rather than a second rental.
            continue
        resource = resources.get(identity, {})
        if resource.get("status") == "customer_confirmed":
            source = "provided"
        else:
            source = "purchase" if item.get("supplyType") == "consumable" or resource.get("status") == "purchase_required" else "rental"
        mapped = EQUIPMENT_NAMES.get(identity, (item["name"],)) if source == "rental" else (item["name"],)
        if identity == "dolly" and "appliance" in normalize(item["name"]):
            mapped = ("Appliance dolly",)
        items.extend({"name": name, "source": source} for name in mapped)
    return list({(normalize(spec["name"]), spec["source"]): spec for spec in items}.values())


def match_confirmed_plan(catalogue, scenario, observed, *, timing=None):
    result = {"source": "confirmed_plan_on_synthetic_sqlite", "currency": "CAD", "approvedOrReserved": False, "options": []}
    if not observed["planConfirmed"]:
        return {**result, "status": "plan_not_confirmed"}
    analysis = next(turn["output"]["analysis"] for turn in reversed(observed["turns"]) if "analysis" in turn["output"])
    model = analysis["intelligence"]
    streams = sorted(model["workstreams"], key=lambda stream: stream["sequence"])
    phase_by_id = {phase["id"]: phase for phase in model["primitives"]}
    service, locations = confirmed_locations(analysis, scenario, catalogue)
    needs = []
    for stream in streams:
        phases = [phase_by_id[identity] for identity in stream["phaseIds"]]
        if not phases or any(phase["id"] == "general_assess" for phase in phases):
            return {**result, "status": "missing_executable_task_detail", "task": stream["title"]}
        requirements = work_requirements(stream, phases, analysis)
        if requirements is None:
            return {**result, "status": "unclassified_skill_or_trade", "task": stream["title"]}
        skills, trades, driving, vehicle_types = requirements
        if driving:
            # A driver has to cover the complete route, including both ends of a handoff.
            stops = locations or [("Route to verify", None)]
        else:
            indices = {phase["locationIndex"] for phase in phases if phase.get("locationIndex", -1) >= 0}
            stops = [locations[index] for index in sorted(indices) if index < len(locations)] or [service]
        needs.append({"stream": stream, "skills": skills, "trades": trades, "driving": driving,
                      "vehicleTypes": vehicle_types, "stops": stops})
    unresolved = list(dict.fromkeys(label for need in needs for label, key in need["stops"] if key is None))
    if unresolved:
        return {**result, "status": "unresolved_location", "locations": unresolved}

    base = model["estimate"]
    if (analysis.get("rulesGate") or {}).get("providerClass") == "licensed_professional" and not any(need["trades"] for need in needs):
        return {**result, "status": "unclassified_skill_or_trade"}
    if any(need["driving"] for need in needs) and len(locations) > 1 and base["routeMinutes"] <= 0:
        return {**result, "status": "travel_time_needs_review"}
    service_minutes = sum(max(1, item["stream"]["likelyMinutes"]) for item in needs)
    duration = max(service_minutes + base["routeMinutes"], base["totalMinutes"])
    timing = timing or {}
    duration = max(duration, timing.get("serviceMinutes", 0))
    if timing.get("arrivalTime"):
        analysis = {**analysis, "scheduleWindow": {**(analysis.get("scheduleWindow") or {}), "arrivalTime": timing["arrivalTime"]}}
    windows, issue = visit_windows(analysis, scenario, duration)
    if issue:
        return {**result, "status": "schedule_needs_review", "reason": issue}
    preparation = timedelta(minutes=max(0, timing.get("preparationMinutes", 0)))
    returns = timedelta(minutes=max(0, timing.get("rentalReturnMinutes", 0)))
    windows = [(start - preparation, end + returns) for start, end in windows]

    def evaluate_group(group, slot, label, *, all_order_resources=False):
        tasks = [need["stream"] for need in group]
        keys = list(dict.fromkeys(key for need in group for _, key in need["stops"]))
        skills = {skill for need in group for skill in need["skills"]}
        trades = {trade for need in group for trade in need["trades"]}
        driving = any(need["driving"] for need in group)
        identifiers = {key for item in tasks for key in item["resourceIds"]}
        if all_order_resources:
            identifiers.update(item["id"] for item in analysis.get("equipment", []))
            trades.update((analysis.get("rulesGate") or {}).get("requestedTrades") or [])
        count = max((item.get("customerContribution") or {}).get("paidCrew", item["minimumCrew"]) for item in tasks)
        if all_order_resources:
            count = max(count, (analysis.get("rulesGate") or {}).get("requestedPaidCrew") or 1)
        evaluation = catalogue.evaluate({"id": f'{scenario["id"]}/{label}', "locationId": keys[0], "locationIds": keys[1:],
                                         "minWorkers": count, "requiredSkills": sorted(skills), "requiredTrades": sorted(trades),
                                         "requiresVehicle": driving, "allowedVehicleTypes": sorted({vehicle for need in group for vehicle in need["vehicleTypes"]}),
                                         "customerHelps": any(item.get("customerContribution") for item in tasks),
                                         "equipment": equipment_specs(analysis, identifiers, driving), "checkAssignedKit": True}, windows=slot)
        return {"group": label, "taskSequences": [item["sequence"] for item in tasks], **evaluation}

    continuous = evaluate_group(needs, windows, "continuous", all_order_resources=True)
    groups = [[continuous]]
    cuts = model.get("fulfillment", {}).get("groups", [])
    if len(cuts) == 2:
        chunks = [[need for need in needs if need["stream"]["sequence"] in group["taskSequences"]] for group in cuts]
        chunks.sort(key=lambda group: group[0]["stream"]["sequence"] if group else float("inf"))
        captured = [need["stream"]["sequence"] for group in chunks for need in group]
        split_resources = {key for item in streams for key in item["resourceIds"]}
        essential = {item["id"] for item in analysis.get("equipment", []) if item.get("required") and item["id"] not in {"vehicle", "ppe"}}
        if all(chunks) and captured == [item["sequence"] for item in streams] and essential <= split_resources:
            first = sum(max(1, item["stream"]["likelyMinutes"]) for item in chunks[0])
            if any(item["driving"] for item in chunks[0]):
                first += base["routeMinutes"]
            boundary = timedelta(minutes=first) + preparation
            groups.append([evaluate_group(chunks[0], [(start, start + boundary) for start, _ in windows], "phase_1"),
                           evaluate_group(chunks[1], [(start + boundary, end) for start, end in windows], "phase_2")])

    alternatives = []
    for variant in groups:
        rosters = [[roster for roster in group["rosters"] if roster["status"] in MATCHES] for group in variant]
        for bundle in product(*rosters):
            alternatives.append({"strategy": "continuous" if len(variant) == 1 else "coordinated_phases",
                                 "status": "requires_customer_approval" if any(team["status"] == "requires_customer_approval" for team in bundle) else "feasible_in_fixture",
                                 "knownSubtotalCents": sum(team["knownSubtotalCents"] for team in bundle),
                                 "groups": [{"taskSequences": group["taskSequences"], **team} for group, team in zip(variant, bundle)]})
    alternatives.sort(key=lambda option: (option["status"] != "feasible_in_fixture", option["knownSubtotalCents"], option["strategy"]))
    options = alternatives[:3]
    if options and all(option["strategy"] == options[0]["strategy"] for option in options):
        different = next((option for option in alternatives if option["strategy"] != options[0]["strategy"]), None)
        if different:
            options = [*options[:2], different]
    return {**result, "status": options[0]["status"] if options else "no_complete_roster", "options": options, "evaluations": groups}
