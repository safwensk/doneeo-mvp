"""Reproducible synthetic rental inventory for Doneeo's Montréal simulation."""

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from random import Random


@dataclass(frozen=True)
class Tool:
    category: str
    specs: str
    daily_dollars: tuple[int, int]
    deposit_dollars: int
    weight: int
    max_stock: int


# All rates and inventory are fixtures. Specifications help distinguish
# compatible tools rather than treating every listing with one name as equal.
CATALOG = {
    "Hand truck": Tool("Moving & material handling", "Folding or rigid, 90–180 kg capacity", (12, 28), 55, 12, 9),
    "Furniture dolly": Tool("Moving & material handling", "Low platform, padded deck, 180–300 kg", (12, 26), 45, 12, 8),
    "Appliance dolly": Tool("Moving & material handling", "Tall frame, retention strap, 180–275 kg", (24, 48), 95, 8, 5),
    "Moving blankets": Tool("Moving & material handling", "One washable quilted furniture blanket", (3, 8), 12, 12, 24),
    "Cargo straps": Tool("Moving & material handling", "Four ratchet tie-downs with capacity tags", (8, 18), 32, 12, 12),
    "Padded TV case": Tool("Moving & material handling", "Rigid padded adjustable case, 40–65 inch", (26, 52), 115, 8, 5),
    "Tool trolley": Tool("Moving & material handling", "Rolling work cart with two shelves", (13, 29), 55, 6, 5),
    "Drywall lift": Tool("Building & renovation", "Panel lift, wheeled base with locks", (36, 70), 165, 5, 4),
    "Door lift": Tool("Building & renovation", "Hands-free panel and door support", (11, 23), 50, 3, 4),
    "Cordless drill": Tool("Power tools", "18 V drill-driver, charger and two batteries", (15, 30), 75, 12, 9),
    "Hammer drill": Tool("Power tools", "Masonry drill with auxiliary handle", (26, 53), 130, 8, 7),
    "Angle grinder": Tool("Power tools", "115 or 125 mm guarded grinder", (19, 40), 95, 7, 6),
    "Circular saw": Tool("Power tools", "165 or 184 mm with adjustable shoe", (23, 42), 105, 8, 6),
    "Mitre saw": Tool("Power tools", "254 mm sliding mitre saw", (35, 68), 170, 6, 4),
    "Tile saw": Tool("Building & renovation", "Bench water-fed tile saw", (38, 70), 175, 5, 4),
    "Floor sander": Tool("Cleaning & floor care", "Orbital wood floor machine with dust bag", (52, 94), 240, 4, 4),
    "Cordless screwdriver": Tool("Power tools", "Low-torque driver with compact bit set", (11, 19), 44, 7, 8),
    "Spirit level": Tool("Measuring & testing", "Aluminium level, 60–120 cm", (5, 12), 24, 10, 9),
    "Laser level": Tool("Measuring & testing", "Self-levelling cross-line laser with stand", (18, 38), 100, 8, 6),
    "Electrical multimeter": Tool("Measuring & testing", "Digital meter with fused leads", (15, 31), 80, 6, 6),
    "Circuit tracer": Tool("Measuring & testing", "Compatible transmitter and receiver kit", (24, 47), 115, 4, 4),
    "Inspection camera": Tool("Measuring & testing", "Flexible probe, work light and screen", (25, 54), 120, 5, 4),
    "Moisture meter": Tool("Measuring & testing", "Selectable wood and building material modes", (12, 25), 70, 6, 5),
    "Hand tools": Tool("Hand tools", "General hand tool set in impact-resistant case", (12, 24), 55, 9, 8),
    "Pipe wrench": Tool("Hand tools", "Adjustable serrated jaw, 250–450 mm", (7, 19), 32, 7, 6),
    "Pipe cutter": Tool("Hand tools", "Manual tubing cutter, adjustable size", (10, 24), 40, 5, 5),
    "Drain snake": Tool("Building & renovation", "Drain inspection and clearing equipment", (28, 68), 160, 4, 4),
    "Wet/dry vacuum": Tool("Cleaning & floor care", "Wet and dry canister, 20–45 L", (22, 47), 105, 11, 8),
    "Shop vacuum": Tool("Cleaning & floor care", "Jobsite vacuum, cartridge filter and hose", (19, 40), 80, 8, 6),
    "Carpet extractor": Tool("Cleaning & floor care", "Portable carpet extraction and upholstery kit", (35, 69), 150, 9, 5),
    "Pressure washer": Tool("Cleaning & floor care", "Electric washer, 1,300–2,000 PSI", (28, 58), 125, 8, 6),
    "Dust extractor": Tool("Cleaning & floor care", "Fine dust filtration and tool connection", (32, 64), 145, 7, 5),
    "Paint sprayer": Tool("Building & renovation", "Portable paint sprayer with compatible hose and tip", (35, 78), 180, 6, 4),
    "Air mover": Tool("Cleaning & floor care", "Compact fan, multi-position housing", (16, 34), 65, 5, 10),
    "Dehumidifier": Tool("Cleaning & floor care", "Portable humidistat-controlled unit", (34, 72), 175, 5, 8),
    "Lawn mower": Tool("Lawn & garden", "Battery or corded, cutting width 40–53 cm", (24, 51), 125, 8, 7),
    "Leaf blower": Tool("Lawn & garden", "Handheld yard blower with blower nozzle", (15, 34), 80, 6, 6),
    "Garden trimmer": Tool("Lawn & garden", "Adjustable-head string trimmer", (14, 30), 60, 6, 7),
    "Hedge trimmer": Tool("Lawn & garden", "Two-handed trimmer, 45–60 cm bar", (18, 38), 90, 6, 6),
    "Extension ladder": Tool("Ladders & access", "Fibreglass extension ladder, 5–8 m", (24, 45), 130, 9, 6),
    "Step ladder": Tool("Ladders & access", "Free-standing ladder, 1.8–2.4 m", (12, 27), 60, 11, 8),
    "Work ladder": Tool("Ladders & access", "Adjustable jobsite ladder, 1.8–3 m", (16, 33), 75, 8, 6),
    "Portable work platform": Tool("Ladders & access", "Stable folding platform, height below 1 m", (17, 38), 95, 5, 6),
    "Safety barrier kit": Tool("Safety equipment", "Interlocking barriers and warning signs", (14, 30), 55, 5, 12),
    "Enclosed cargo trailer": Tool("Trailers & transport", "Weatherproof 5–7 ft wide trailer with ramp", (48, 96), 270, 5, 4),
    "Utility trailer": Tool("Trailers & transport", "Open trailer with rated tie-down points", (34, 74), 190, 5, 5),
    "Cargo van": Tool("Trailers & transport", "Enclosed load area with lashing points", (87, 165), 390, 4, 4),
    "Folding event table": Tool("Event equipment", "Folding indoor table, 1.5–1.8 m", (10, 23), 40, 4, 16),
    "Rolling garment rack": Tool("Event equipment", "Height-adjustable rack with locking casters", (9, 22), 36, 3, 12),
}

FIXTURE_DATE = date(2026, 12, 2)


def _iso(day: date, hour: int = 12) -> str:
    return datetime.combine(day, time(hour), tzinfo=timezone.utc).isoformat().replace("+00:00", "Z")


def _pick_locations(rng: Random, locations: list[dict], count: int) -> list[dict]:
    by_borough = defaultdict(list)
    for location in locations:
        by_borough[location["borough"]].append(location)
    spread = [rng.choice(group) for group in by_borough.values()]
    rng.shuffle(spread)
    used = {location["id"] for location in spread}
    extra = [location for location in locations if location["id"] not in used]
    rng.shuffle(extra)
    return (spread + extra)[:count]


def _suppliers(rng: Random, locations: list[dict]) -> list[dict]:
    hours = (
        "Lun–ven 07:00–18:00 · sam 08:00–15:00",
        "Lun–sam 08:00–17:00",
        "Lun–ven 08:00–17:00",
        "Lun–ven 06:30–17:00 · sam 08:00–12:00",
    )
    suppliers = []
    for index, location in enumerate(_pick_locations(rng, locations, 32), 1):
        owned = index <= 7
        label = "Dépôt Doneeo simulé" if owned else "Partenaire de location simulé"
        suppliers.append({
            "id": f"sim-supplier-{index:03d}",
            "name": f"{label} {index:02d} · {location['borough']}",
            "type": "owned" if owned else "partner",
            "location": location,
            "hours": rng.choice(hours),
            "active": owned or rng.random() >= 0.06,
        })
    return suppliers


def _owner_slots(rng: Random, providers: list[dict], count: int) -> list[tuple[dict, str]]:
    choices = []
    for provider in providers:
        tools = sorted(set(provider["kit"]).intersection(CATALOG))
        if tools:
            # Each sampled owner exposes only a small portion of their job kit.
            rng.shuffle(tools)
            choices.append((provider, tools))
    rng.shuffle(choices)
    by_owner = [(provider, tools[0]) for provider, tools in choices]
    extras = [(provider, tools[1]) for provider, tools in choices if len(tools) > 1]
    rng.shuffle(extras)
    return (by_owner + extras)[:count]


def _supplier_slots(rng: Random, suppliers: list[dict], count: int) -> list[tuple[dict, str]]:
    categories = sorted({tool.category for tool in CATALOG.values()})
    ranked = []
    for supplier in suppliers:
        focus = set(rng.sample(categories, 3))
        for name, tool in CATALOG.items():
            bias = 2.8 if tool.category in focus else 1
            priority = rng.expovariate(tool.weight * bias)
            ranked.append((priority, supplier, name))
    ranked.sort(key=lambda slot: slot[0])
    return [(supplier, name) for _, supplier, name in ranked[:count]]


def _listing(
    rng: Random,
    ordinal: int,
    name: str,
    supplier: dict | None = None,
    provider: dict | None = None,
    reference_date: date = FIXTURE_DATE,
) -> dict:
    tool = CATALOG[name]
    owner = provider is not None
    source = provider if owner else supplier
    assert source is not None
    condition = rng.choices(("ready", "inspection_due", "maintenance"), (89, 7, 4), k=1)[0]
    if condition != "ready" or rng.random() < (0.045 if owner else 0.025):
        quantity = 0
    elif owner:
        quantity = 1 if tool.max_stock < 9 or rng.random() < 0.88 else 2
    else:
        quantity = rng.randint(1, tool.max_stock)

    is_hourly = tool.daily_dollars[1] >= 25 and rng.random() < (0.14 if owner else 0.32)
    base_rate = rng.randint(*tool.daily_dollars)
    if owner:
        base_rate *= rng.uniform(0.82, 1.03)
    if is_hourly:
        base_rate /= rng.uniform(3.6, 5.6)
    rate_cents = max(100, round(base_rate * 100 / 25) * 25)
    deposit = 0
    if rng.random() < (0.42 if owner else 0.72):
        deposit = max(500, round(tool.deposit_dollars * rng.uniform(0.65, 1.4) / 5) * 500)

    from_day = reference_date + timedelta(days=rng.randint(-20, 18)) if rng.random() < 0.26 else None
    until_day = reference_date + timedelta(days=rng.randint(45, 160)) if rng.random() < 0.27 else None
    blackouts = []
    for index in range(rng.choices((0, 1, 2), (64, 27, 9), k=1)[0]):
        start_day = reference_date + timedelta(days=rng.randint(0, 18) + index * 21)
        if from_day is not None:
            start_day = max(start_day, from_day)
        end_day = start_day + timedelta(days=rng.randint(1, 4))
        blackouts.append({"start": _iso(start_day, 14), "end": _iso(end_day, 22)})

    return {
        "id": f"sim-equipment-{ordinal:04d}",
        "supplier_id": None if owner else source["id"],
        "owner_id": source["id"] if owner else None,
        "name": name,
        "category": tool.category,
        "specs": tool.specs,
        "condition": condition,
        "quantity": quantity,
        "rate_cents": rate_cents,
        "rate_unit": "hour" if is_hourly else "day",
        "deposit_cents": deposit,
        "location": source["location"],
        "active": source["active"] and rng.random() >= (0.12 if owner else 0.04),
        "available_from": _iso(from_day) if from_day is not None else None,
        "available_until": _iso(until_day) if until_day is not None else None,
        "blackouts": blackouts,
    }


def generate_equipment(
    rng: Random,
    locations: list[dict],
    providers: list[dict],
    *,
    reference_date: date = FIXTURE_DATE,
) -> tuple[list[dict], list[dict]]:
    """Return supplier sites and exactly 500 listings without modifying inputs."""
    suppliers = _suppliers(rng, locations)
    owner_slots = _owner_slots(rng, providers, 140)
    supplier_slots = _supplier_slots(rng, suppliers, 500 - len(owner_slots))
    sources = [(None, provider, name) for provider, name in owner_slots]
    sources += [(supplier, None, name) for supplier, name in supplier_slots]
    if len(sources) != 500:
        raise ValueError("The provider and location input does not support 500 distinct listings.")
    rng.shuffle(sources)
    listings = [
        _listing(rng, index, name, supplier, provider, reference_date)
        for index, (supplier, provider, name) in enumerate(sources, 1)
    ]
    return suppliers, listings
