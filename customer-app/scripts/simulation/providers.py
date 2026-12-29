"""Reproducible synthetic worker profiles for the Montréal simulation catalog."""

from collections import defaultdict
from datetime import date, timedelta
from typing import NamedTuple


class Speciality(NamedTuple):
    name: str
    weight: int
    skills: tuple[str, ...]
    kit: tuple[str, ...]
    vehicle_chance: float
    hourly_range: tuple[int, int]


HELPER_SPECIALITIES = (
    Speciality("Residential cleaning", 20, ("Cleaning", "Organizing"),
               ("Wet/dry vacuum", "Carpet extractor", "Mop and bucket", "Cleaning brush kit"), .35, (27, 43)),
    Speciality("Moving and delivery", 19, ("Lifting and moving", "Delivery", "Furniture assembly"),
               ("Hand truck", "Furniture dolly", "Moving blankets", "Cargo straps", "Padded TV case"), .74, (30, 50)),
    Speciality("Furniture assembly", 15, ("Furniture assembly", "Lifting and moving", "Organizing"),
               ("Cordless drill", "Spirit level", "Hand tool set", "Stud finder", "Work ladder"), .47, (29, 48)),
    Speciality("Yard maintenance", 12, ("Outdoor work", "Lifting and moving"),
               ("Lawn mower", "String trimmer", "Leaf blower", "Pressure washer", "Shovel"), .61, (29, 49)),
    Speciality("Organization", 13, ("Organizing", "Lifting and moving", "Cleaning"),
               ("Storage bins", "Label maker", "Furniture dolly", "Hand tool set"), .32, (27, 44)),
    Speciality("Errands and companionship", 11, ("Errands", "Companionship", "Delivery"),
               ("Shopping cart", "Insulated delivery bag", "Storage bins"), .43, (25, 40)),
    Speciality("Surface preparation and painting", 10, ("Surface preparation", "Painting", "Cleaning"),
               ("Painting tool set", "Work ladder", "Drop cloths", "Orbital sander", "Shop vacuum"), .44, (29, 49)),
)

PRO_SPECIALITIES = (
    Speciality("Electrical", 18, ("Electrical installation", "Electrical diagnostics", "Fixture installation"),
               ("Electrical multimeter", "Non-contact voltage tester", "Cordless drill", "Work ladder", "Fish tape"), .91, (74, 131)),
    Speciality("Plumbing", 19, ("Plumbing", "Fixture installation", "Leak diagnostics"),
               ("Pipe wrench", "Drain auger", "Press tool", "Wet/dry vacuum", "Inspection camera"), .92, (72, 126)),
    Speciality("Heating and ventilation", 15, ("HVAC", "Ventilation", "Airflow testing"),
               ("Manometer", "Electrical multimeter", "Work ladder", "Airflow meter", "Cordless drill"), .93, (77, 133)),
    Speciality("Gas appliance service", 8, ("Gas appliance installation", "Gas appliance diagnostics"),
               ("Gas leak detector", "Manometer", "Pipe wrench", "Hand tool set"), .90, (86, 150)),
    Speciality("Refrigeration", 9, ("Refrigeration", "Equipment diagnostics", "Heat pump installation"),
               ("Refrigerant leak detector", "Manifold gauge set", "Vacuum pump", "Electrical multimeter"), .93, (82, 144)),
    Speciality("General contracting", 14, ("Renovation", "Surface preparation", "Carpentry"),
               ("Hammer drill", "Circular saw", "Laser level", "Work ladder", "Shop vacuum"), .87, (65, 121)),
    Speciality("Carpentry", 10, ("Carpentry", "Millwork installation", "Furniture assembly"),
               ("Circular saw", "Cordless drill", "Spirit level", "Laser level", "Angle grinder"), .86, (58, 103)),
    Speciality("Masonry", 7, ("Masonry", "Concrete repair", "Surface preparation"),
               ("Hammer drill", "Angle grinder", "Laser level", "Masonry tool set", "Shop vacuum"), .89, (64, 117)),
)

FIRST_NAMES = (
    "Adèle", "Alex", "Alexandra", "Amel", "Amine", "Ana", "André", "Anika", "Antoine",
    "Ariane", "Aya", "Benoît", "Camille", "Catherine", "Chloé", "Claire", "Dao",
    "Édouard", "Élise", "Émile", "Émilie", "Étienne", "Farah", "Fatima", "Gabriel",
    "Hana", "Hugo", "Inès", "Jade", "Jaspreet", "Jean", "Jonathan", "Joseph",
    "Julie", "Karim", "Leïla", "Liam", "Lina", "Louis", "Lucas", "Malik", "Marianne",
    "Martin", "Maya", "Mei", "Mélanie", "Mia", "Milan", "Myriam", "Nadia", "Naomi",
    "Nicolas", "Noah", "Olivier", "Omar", "Raphaël", "Rebecca", "Rosa", "Samir",
    "Sarah", "Sofia", "Thomas", "Victor", "Vincent", "Yasmine", "Youssef", "Zoé",
)

LAST_NAMES = (
    "Abbas", "Ahmed", "Arsenault", "Benali", "Bergeron", "Bouchard", "Boucher",
    "Camara", "Chen", "Cloutier", "Côté", "Da Costa", "Deschamps", "Diallo", "Dubé",
    "Dubois", "Fournier", "Gagnon", "García", "Gauthier", "Gomez", "Gosselin",
    "Hamid", "Hassan", "Jean", "Kaur", "Khan", "Lacroix", "Lam", "Lavoie", "Leblanc",
    "Lefebvre", "Lemieux", "Li", "Martel", "Martin", "Mercier", "Michaud", "Moreau",
    "Nguyen", "N’Diaye", "Ouellet", "Péladeau", "Pelletier", "Roy", "Santos", "Singh",
    "Tremblay", "Tran", "Wang", "Williams", "Wilson", "Wu",
)

DAYS = ("MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY")
VEHICLES = {
    "Car": "Closed trunk for tool cases and small parcels",
    "SUV": "Fold-flat cargo area for medium loads and tool cases",
    "Pickup": "Open bed with tie-down points",
    "Cargo van": "Enclosed cargo area with tie-down points",
    "Truck": "Enclosed box truck with loading ramp",
}


def _weighted(rng, choices):
    return rng.choices([value for value, _ in choices], [weight for _, weight in choices], k=1)[0]


def _clock(minutes):
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


def _availability(rng, professional):
    pattern = _weighted(rng, (
        ("daytime", 74 if professional else 37),
        ("part_time", 14 if professional else 25),
        ("evening", 4 if professional else 15),
        ("weekend", 5 if professional else 19),
        ("unavailable", 3 if professional else 4),
    ))
    if pattern == "unavailable":
        return []
    if pattern == "weekend":
        slots = [(day, 9 * 60 + rng.choice((0, 30, 60)), 15 * 60 + rng.choice((0, 60, 120))) for day in DAYS[5:]]
    elif pattern == "daytime":
        start = rng.choice((450, 480, 510, 540))
        end = start + rng.choice((450, 480, 510, 540))
        slots = [(day, start, end) for day in DAYS[:5]]
        if rng.random() < .16:
            slots.append(("SATURDAY", 540, 780))
    else:
        days = rng.sample(DAYS, rng.randint(2, 4))
        possible_starts = (1020, 1050, 1080, 1110) if pattern == "evening" else (510, 540, 600, 750, 840)
        slots = [(day, (start := rng.choice(possible_starts)), start + rng.choice((180, 210, 240, 270))) for day in days]
    return [
        {"day": day, "start": _clock(start), "end": _clock(end)}
        for day, start, end in sorted(slots, key=lambda slot: DAYS.index(slot[0]))
    ]


def _vehicle(rng, speciality, professional):
    if rng.random() >= speciality.vehicle_chance:
        return None
    weights = (8, 18, 18, 49, 7) if professional else (43, 25, 13, 17, 2)
    if speciality.name == "Moving and delivery":
        weights = (12, 18, 19, 41, 10)
    kind = rng.choices(list(VEHICLES), weights, k=1)[0]
    return {"type": kind, "cargo": VEHICLES[kind]}


def _credential(rng, kind, as_of):
    status = _weighted(rng, (("VERIFIED", 89), ("PENDING", 7), ("NEEDS_UPDATE", 4)))
    expires_on = None
    if kind != "identity":
        days = rng.randint(-220, -1) if status == "NEEDS_UPDATE" else rng.randint(20, 920)
        expires_on = (as_of + timedelta(days=days)).isoformat()
    return {"kind": kind, "status": status, "expires_on": expires_on}


def _location_sampler(rng, locations):
    by_borough = defaultdict(list)
    for location in locations:
        by_borough[location["borough"]].append(location)
    groups = sorted(by_borough)
    for borough in groups:
        rng.shuffle(by_borough[borough])
    counters = dict.fromkeys(groups, 0)
    weights = tuple(len(by_borough[borough]) ** .9 for borough in groups)
    initial_coverage = list(groups)
    rng.shuffle(initial_coverage)

    def choose():
        borough = initial_coverage.pop() if initial_coverage else rng.choices(groups, weights, k=1)[0]
        addresses = by_borough[borough]
        index = counters[borough] % len(addresses)
        counters[borough] += 1
        return addresses[index]

    return choose


def _names(rng):
    names = [f"{first} {last}" for first in FIRST_NAMES for last in LAST_NAMES]
    rng.shuffle(names)
    return iter(names)


def _kit(rng, speciality, professional, vehicle):
    kit = [item for item in speciality.kit if rng.random() < (.79 if professional else .68)]
    if rng.random() < .53:
        kit.append("Work gloves")
    if vehicle is not None and vehicle["type"] in {"Pickup", "Cargo van", "Truck"} and rng.random() < .4:
        kit.append("Cargo straps")
    return list(dict.fromkeys(kit))


def _skills(rng, speciality, professional, vehicle):
    candidates = speciality.skills
    selected = [candidates[0], *(skill for skill in candidates[1:] if rng.random() < .68)]
    if rng.random() < .24:
        secondary = rng.choice(("Lifting and moving", "Organizing", "Furniture assembly", "Cleaning"))
        if secondary not in selected:
            selected.append(secondary)
    return [
        {"label": skill, "level": "independent" if
         (skill == candidates[0] and professional)
         or (skill == "Delivery" and vehicle is not None and rng.random() < .82)
         or (skill != "Delivery" and rng.random() < (.81 if skill == candidates[0] else .59))
         else "assist"}
        for skill in selected
    ]


def _provider(rng, name, role, number, location, as_of):
    professional = role == "professional"
    specialities = PRO_SPECIALITIES if professional else HELPER_SPECIALITIES
    speciality = rng.choices(specialities, [value.weight for value in specialities], k=1)[0]
    vehicle = _vehicle(rng, speciality, professional)
    driver_licensed = vehicle is not None or rng.random() < .46
    credentials = [_credential(rng, "identity", as_of)]
    if professional:
        credentials.append(_credential(rng, "trade", as_of))
    if driver_licensed:
        credentials.append(_credential(rng, "driver", as_of))
    availability = _availability(rng, professional)
    years = round(rng.triangular(.5 if professional else 0, 32 if professional else 19, 6 if professional else 2), 1)
    if rng.random() < (.08 if professional else .18):
        completed_jobs = 0
    else:
        completed_jobs = int(min(1800, max(1, (years + .25) * rng.lognormvariate(3.43 if professional else 2.94, .69))))
    rating = None if not completed_jobs else round(min(5., max(3.1, rng.gauss(4.63, .42 if completed_jobs < 8 else .21))), 2)
    low_rate, high_rate = speciality.hourly_range
    experience_position = min(1., years / (12 if professional else 7))
    hourly = rng.triangular(low_rate, high_rate, low_rate + (high_rate - low_rate) * experience_position)
    if vehicle is not None and speciality.name == "Moving and delivery":
        hourly += rng.uniform(2, 7)
    travel_range = ((5, 32, 14) if vehicle is not None else (2, 14, 5)) if not professional else (7, 44, 17)
    languages = list(_weighted(rng, ((("fr", "en"), 67), (("fr",), 20), (("en",), 13))))
    if rng.random() < .22:
        languages.append(rng.choice(("ar", "es", "it", "pt", "vi", "zh")))
    if availability:
        blocked_dates = [(as_of + timedelta(days=offset)).isoformat() for offset in sorted(rng.sample(range(1, 119), rng.randint(0, 6)))]
    else:
        blocked_dates = []
    prefix = "pro" if professional else "helper"
    return {
        "id": f"sim-{prefix}-{number:04d}", "name": name, "role": role, "location": location,
        "radius_km": round(rng.triangular(*travel_range)), "skills": _skills(rng, speciality, professional, vehicle),
        "qualifications": {"trade": speciality.name, "region": "QC"} if professional else None,
        "credentials": credentials, "kit": _kit(rng, speciality, professional, vehicle),
        "availability": availability, "blocked_dates": blocked_dates, "vehicle": vehicle,
        "driver_licensed": driver_licensed, "hourly_rate_cents": round(hourly * 2) * 50,
        "completed_jobs": completed_jobs, "rating": rating, "active": rng.random() >= .035,
        "language_codes": languages, "years_experience": years, "profile_specialty": speciality.name,
    }


def generate_providers(rng, locations, *, as_of="2026-12-02"):
    """Build 500 helpers and 500 professionals using the supplied local RNG."""
    if not locations:
        raise ValueError("At least one Montréal reference location is required")
    if isinstance(as_of, str):
        as_of = date.fromisoformat(as_of)
    names = _names(rng)
    providers = []
    for role in ("helper", "professional"):
        choose_location = _location_sampler(rng, locations)
        providers.extend(
            _provider(rng, next(names), role, number, choose_location(), as_of)
            for number in range(1, 501)
        )
    return providers
