"""Read-only, deterministic feasibility evaluation against the Montréal fixture catalog."""

import argparse
from calendar import monthrange
from collections import Counter, defaultdict
from contextlib import closing
from datetime import date, datetime, time, timedelta, timezone
from hashlib import sha256
import json
from math import asin, ceil, cos, radians, sin, sqrt
from pathlib import Path
import re
import sqlite3
import sys
import unicodedata
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def normalize(value):
    text = unicodedata.normalize("NFKD", str(value or "").casefold())
    text = "".join(character for character in text if not unicodedata.combining(character))
    return " ".join(re.findall(r"[a-z0-9]+", text))


def contains(text, phrase):
    return f" {normalize(phrase)} " in f" {text} "


BOROUGH_ALIASES = {
    "ahuntsic": "ahuntsic cartierville", "cartierville": "ahuntsic cartierville",
    "cdn": "cote des neiges notre dame de grace", "ndg": "cote des neiges notre dame de grace",
    "downtown": "ville marie", "centre ville": "ville marie", "old montreal": "ville marie",
    "quebec montreal": "ville marie", "montreal": "ville marie",
    "little burgundy": "le sud ouest", "griffintown": "le sud ouest", "st henri": "le sud ouest",
    "saint henri": "le sud ouest", "pointe saint charles": "le sud ouest",
    "mile end": "le plateau mont royal", "plateau mont royal": "le plateau mont royal",
    "plateau": "le plateau mont royal", "hochelaga": "mercier hochelaga maisonneuve",
    "hochelaga maisonneuve": "mercier hochelaga maisonneuve", "homa": "mercier hochelaga maisonneuve",
    "rosemont la petite patrie": "rosemont la petite patrie", "little italy": "rosemont la petite patrie",
    "la petite patrie": "rosemont la petite patrie", "saint michel": "villeray saint michel parc extension",
    "parc extension": "villeray saint michel parc extension", "park extension": "villeray saint michel parc extension",
    "st laurent": "saint laurent", "st leonard": "saint leonard", "cote des neiges ndg": "cote des neiges notre dame de grace",
    "lasalle": "lasalle", "la salle": "lasalle", "nun s island": "verdun", "ile des soeurs": "verdun",
    "rdp": "riviere des prairies pointe aux trembles", "pat": "riviere des prairies pointe aux trembles",
    "ile bizard": "lile bizard sainte genevieve", "l ile bizard": "lile bizard sainte genevieve",
}
TRADE_ALIASES = {
    "electrician": "electrical", "electricite": "electrical", "electricien": "electrical",
    "plumber": "plumbing", "plombier": "plumbing", "plomberie": "plumbing",
    "hvac": "heating and ventilation", "cvac": "heating and ventilation", "ventilation": "heating and ventilation",
    "gas fitter": "gas appliance service", "gaz": "gas appliance service", "refrigeration mechanic": "refrigeration",
    "carpenter": "carpentry", "menuiserie": "carpentry", "menuisier": "carpentry",
    "mason": "masonry", "maconnerie": "masonry", "general contractor": "general contracting",
    "entrepreneur general": "general contracting",
}
TOOL_ALIASES = {
    "diable": "hand truck", "chariot de manutention": "hand truck", "dolly": "furniture dolly",
    "chariot pour meubles": "furniture dolly", "moving dolly": "furniture dolly",
    "diable electromenager": "appliance dolly", "straps": "cargo straps", "sangles": "cargo straps",
    "caisse rembourree pour tv": "padded tv case", "perceuse": "cordless drill", "escabeau": "step ladder",
    "echelle": "work ladder", "aspirateur eau et poussiere": "wet dry vacuum", "laveuse a pression": "pressure washer",
    "tondeuse": "lawn mower", "souffleur a feuilles": "leaf blower", "extracteur a tapis": "carpet extractor",
    "ponceuse a plancher": "floor sander", "cle a tuyau": "pipe wrench", "drain auger": "drain snake",
    "hand tool set": "hand tools", "string trimmer": "garden trimmer",
}
SKILL_SIGNALS = (
    ("Cleaning", ("cleaning", "clean the", "vacuum", "mop", "wipe", "dry the laundry floor", "wash the front walkway", "aspirer", "nettoyage", "menage", "nettoyer", "laver les")),
    ("Lifting and moving", ("carry", "move the", "move both", "move three", "move packing", "move boxes", "moving", "load desks", "unload", "put back", "deplacer", "demenagement", "monter la laveuse", "descendre", "remettre les bacs", "porter")),
    ("Delivery", ("deliver", "delivery", "drop off", "pick up", "pickup", "transport", "transporter", "rapporter", "ramasser", "livrer", "livraison", "recuperer", "deposer", "return the empty pallet", "return the light stand", "take the riser")),
    ("Furniture assembly", ("assemble", "assembly", "assemblage", "assembler", "remonter la table", "remonter les", "ancrer l armoire", "ancrer la bibliotheque", "set up chairs", "set up folding tables", "tables pliantes", "monter le meuble", "monter une commode")),
    ("Outdoor work", ("mow", "lawn", "gutter", "snow", "hedge", "shovel", "pelouse", "tondre", "neige", "haie", "gouttieres", "degager la glace")),
    ("Organizing", ("organize", "organizing", "declutter", "organiser", "ranger", "classer", "trier", "box and label", "noter le contenu", "rentrez les bacs")),
    ("Errands", ("groceries", "errands", "epicerie", "courses", "commission", "donate", "collect the mail", "return parcels", "bring packages", "recycling", "recyclage", "remettre les cles")),
    ("Painting", ("paint the", "painting", "peindre", "peinture")),
    ("Electrical installation", ("rewire", "replace an outlet", "replace and verify the dimmer", "changer le gradateur", "plafonnier cable", "remplacer une prise", "brancher un luminaire")),
    ("Electrical diagnostics", ("diagnose the intermittent outlet", "diagnostiquer le circuit")),
    ("Leak diagnostics", ("find a leak", "locate a leak", "recurring under sink drip", "detecter une fuite", "localiser la fuite")),
    ("Plumbing", ("washer supply leak", "changer le siphon", "raccorder la plomberie", "remettre l evier", "drain repair")),
    ("Ventilation", ("ventilation fan", "airflow", "verifier la ventilation", "diagnostiquer le ventilateur", "air handler")),
    ("Refrigeration", ("panne du frigo", "refrigerant", "refrigeration diagnosis")),
    ("Carpentry", ("weatherstrip", "repair the rubbing door", "remplacer et ajuster la porte", "poser et ajuster la porte", "loose drawer handle")),
    ("Concrete repair", ("loose stone step", "reparer la marche en pierre")),
    ("Drywall repair", ("damaged drywall panels", "reparer le gypse")),
    ("Appliance installation", ("installer et tester le nouveau lave vaisselle", "debrancher l ancien appareil", "install the dishwasher")),
    ("Plant care", ("water the indoor plants", "water the plants", "arroser les plantes", "arroser les dix plantes")),
    ("Companionship", ("companionship", "accompaniment", "accompagner")),
    ("Dog walking", ("dog walk", "dog walking", "walk my dog", "promener mon chien", "promener le chien", "promenade de chien")),
)


def canonical(value, aliases):
    key = normalize(value)
    return aliases.get(key, key)


def distance_km(origin, destination):
    lat1, lon1 = radians(origin["latitude"]), radians(origin["longitude"])
    lat2, lon2 = radians(destination["latitude"]), radians(destination["longitude"])
    a = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lon2 - lon1) / 2) ** 2
    return 6371.0088 * 2 * asin(sqrt(min(1, a)))


def local_datetime(day, clock):
    # CPython on Windows may lack the optional IANA data package. The fallback
    # applies Eastern offsets to the fixture's business-hour appointments.
    try:
        zone = ZoneInfo("America/Toronto")
    except ZoneInfoNotFoundError:
        march = date(day.year, 3, 1)
        november = date(day.year, 11, 1)
        spring = march + timedelta(days=(6 - march.weekday()) % 7 + 7)
        autumn = november + timedelta(days=(6 - november.weekday()) % 7)
        if day in (spring, autumn) and clock.hour < 3:
            raise ValueError("Specify a time after the Toronto daylight-saving transition.")
        zone = timezone(timedelta(hours=-4 if spring <= day < autumn else -5))
    return datetime.combine(day, clock, tzinfo=zone)


def millis(value):
    return int(value.timestamp() * 1000)


def appointment_windows(known_on, scenario):
    start_date = date.fromisoformat(scenario["startDate"]) if scenario.get("startDate") else known_on + timedelta(days=scenario["dateOffsetDays"])
    clock = time.fromisoformat(scenario.get("startLocalTime", "10:00"))
    if clock.tzinfo is not None:
        raise ValueError("Supply an unzoned local time for Montréal.")
    duration = int(scenario["durationMinutes"])
    if duration <= 0:
        raise ValueError("Duration must be positive.")
    recurrence = scenario.get("recurring") or {}
    count = int(recurrence.get("occurrences", 1))
    frequency = recurrence.get("frequency")
    if not 1 <= count <= 31 or (count > 1 and frequency not in ("weekly", "biweekly", "monthly")):
        raise ValueError("Invalid frequency or number of occurrences.")
    dates = []
    for index in range(count):
        if frequency == "monthly":
            year, month = divmod(start_date.year * 12 + start_date.month - 1 + index, 12)
            dates.append(date(year, month + 1, min(start_date.day, monthrange(year, month + 1)[1])))
        else:
            dates.append(start_date + timedelta(days=index * (14 if frequency == "biweekly" else 7)))
    return [(begin := local_datetime(day, clock), begin + timedelta(minutes=duration)) for day in dates]


def overlap(left, right, start, end):
    return left < end and right > start


def find_required_skills(scenario):
    if "requiredSkills" in scenario:
        return {normalize(skill) for skill in scenario["requiredSkills"]}, "scenario", []
    skills = set()
    has_explicit_task_skills = False
    unknown = []
    for task in scenario.get("tasks", []):
        if "skills" in task:
            has_explicit_task_skills = True
            skills.update(normalize(skill) for skill in task["skills"])
            continue
        clues = normalize(" ".join([task["label"], *task.get("signals", [])]))
        detected = {normalize(name) for name, signals in SKILL_SIGNALS if any(contains(clues, word) for word in signals)}
        skills.update(detected)
        if not detected:
            unknown.append(task["label"])
    return skills, "task_annotations_and_keywords" if has_explicit_task_skills else "task_keywords", unknown


def site_open_at(hours, instant):
    schedule = ("lun", "mar", "mer", "jeu", "ven", "sam", "dim")
    minute = instant.hour * 60 + instant.minute
    for first, last, left_h, left_m, right_h, right_m in re.findall(
            r"(lun|mar|mer|jeu|ven|sam|dim)(?:[–-](lun|mar|mer|jeu|ven|sam|dim))? (\d+):(\d+)[–-](\d+):(\d+)",
            hours.lower()):
        if (schedule.index(first) <= instant.weekday() <= schedule.index(last or first)
                and int(left_h) * 60 + int(left_m) <= minute <= int(right_h) * 60 + int(right_m)):
            return True
    return False


class MatchingEvaluator:
    """Evaluate seeded provider rosters as-is. No accounts, bookings, or orders are written."""

    def __init__(self, database_path):
        uri = Path(database_path).resolve().as_uri() + "?mode=ro"
        with closing(sqlite3.connect(uri, uri=True)) as database:
            database.row_factory = sqlite3.Row
            database.execute("BEGIN")  # All eligibility and stock reads share one SQLite snapshot.
            meta = dict(database.execute("SELECT key,value FROM simulation_metadata"))
            self.reference_date = date.fromisoformat(meta["as_of"])
            self.locations = {}
            self.addresses = {}
            self.boroughs = defaultdict(list)
            for row in self._read(database, "SELECT * FROM simulation_locations ORDER BY id"):
                self.locations[row["id"]] = row
                key = normalize(f'{row["address"]}, Montréal, QC {row["postal_code"]}')
                self.addresses[key] = row["id"]
                self.boroughs[normalize(row["borough"])].append(row)
            self.providers = self._read(database, """
                SELECT p.*,coalesce(c.suspended,0) AS suspended FROM simulation_providers p
                LEFT JOIN admin_provider_controls c ON c.account_id=p.account_id ORDER BY p.account_id
                """)
            self.hours = self._group(database, "SELECT * FROM simulation_provider_hours")
            self.off_days = self._group(database, "SELECT * FROM simulation_provider_days_off")
            self.skills = self._group(database, "SELECT * FROM simulation_provider_skills")
            self.kit = self._group(database, "SELECT * FROM simulation_provider_tools")
            self.credentials = self._group(database, """
                SELECT a.account_id,a.kind,a.status,e.expires_on FROM executor_assets a
                LEFT JOIN simulation_credential_expiry e ON a.account_id=e.account_id AND a.kind=e.kind
                """)
            self.jobs = self._group(database, """
                SELECT account_id,start_at,end_at,plan_json FROM executor_jobs WHERE status IN ('UPCOMING','IN_PROGRESS','REVIEW')
                """)
            self.equipment = self._read(database, """
                SELECT e.*,coalesce(s.active,1) AS site_active,s.hours AS site_hours FROM simulation_equipment e
                LEFT JOIN rental_supplier_sites s ON e.supplier_id=s.id ORDER BY e.id
                """)
            self.bookings = self._group(database, """
                SELECT listing_id,pickup_at,return_at,picked_up_at,quantity,status,hold_expires_at
                FROM rental_bookings WHERE status IN ('held','confirmed','picked_up')
                """, key="listing_id")
        self.reference_millis = millis(local_datetime(self.reference_date, time()))

    @staticmethod
    def _read(database, query):
        return [dict(row) for row in database.execute(query)]

    def _group(self, database, query, key="account_id"):
        grouped = defaultdict(list)
        for row in self._read(database, query):
            grouped[row[key]].append(row)
        return grouped

    def _location(self, name, key):
        if not name:
            return None
        if name in self.locations:
            return self.locations[name]
        lookup = canonical(name, BOROUGH_ALIASES)
        rows = self.boroughs.get(lookup)
        if not rows:
            matching = [records for borough, records in self.boroughs.items() if contains(borough, lookup)]
            rows = matching[0] if len(matching) == 1 else None
        if rows:
            position = int.from_bytes(sha256(key.encode()).digest()[:8], "big") % len(rows)
            return rows[position]
        return None

    def _available(self, account, windows):
        days_off = {row["local_date"] for row in self.off_days[account]}
        for start, end in windows:
            start_minute = start.hour * 60 + start.minute
            end_minute = end.hour * 60 + end.minute + (1440 if end.date() != start.date() else 0)
            if start.date().isoformat() in days_off or (end.date() != start.date() and end_minute > 1440):
                return False
            slots = sorted((r["start_minute"], r["end_minute"]) for r in self.hours[account] if r["weekday"] == start.weekday())
            covered_until = start_minute
            for left, right in slots:
                if left <= covered_until:
                    covered_until = max(covered_until, right)
            if covered_until < end_minute:
                return False
            if any(overlap(job["start_at"], job["end_at"], millis(start), millis(end)) for job in self.jobs[account]):
                return False
        return True

    def _candidate_pool(self, stops, windows, skills, trades, driving, allowed_vehicle_types):
        eligible = []
        rejected = Counter()
        for profile in self.providers:
            account = profile["account_id"]
            required = ["identity"]
            if profile["role"] == "professional":
                required.append("trade")
            if profile["driver_licensed"]:
                required.append("driver")
            docs = {row["kind"]: row for row in self.credentials[account]}
            last_day = windows[-1][1].date().isoformat()
            worst_distance = max(distance_km(profile, stop) for stop in stops)
            if not profile["active"] or profile["suspended"]:
                rejected["paused"] += 1
            elif any(kind not in docs or docs[kind]["status"] != "VERIFIED"
                     or (docs[kind]["expires_on"] and docs[kind]["expires_on"] < last_day) for kind in required):
                rejected["verification"] += 1
            elif worst_distance > profile["radius_km"]:
                rejected["radius"] += 1
            elif not self._available(account, windows):
                rejected["calendar"] += 1
            else:
                covered = {"skill:" + normalize(row["skill"]) for row in self.skills[account]
                           if row["ability"] == "independent" and normalize(row["skill"]) in skills}
                trade = canonical(profile["trade"], TRADE_ALIASES)
                if profile["role"] == "professional" and trade in trades:
                    covered.add("trade:" + trade)
                vehicle_type = normalize(profile["vehicle_type"])
                usable_vehicle = vehicle_type and (not allowed_vehicle_types or vehicle_type in allowed_vehicle_types)
                if driving and profile["driver_licensed"] and (driving == "driver" or usable_vehicle):
                    covered.add(driving)
                assisting = any(normalize(row["skill"]) in skills for row in self.skills[account])
                if not covered and (skills or trades or driving) and not assisting:
                    rejected["unrelated_skills"] += 1
                    continue
                eligible.append({"id": account, "role": profile["role"], "distance": round(worst_distance, 3),
                                 "hourlyRateCents": profile["hourly_rate_cents"], "verifiedTrade": profile["trade"],
                                 "vehicleType": profile["vehicle_type"], "driverVerified": bool(profile["driver_licensed"]),
                                 "rating": profile["rating"], "completedJobs": profile["completed_jobs"], "covers": sorted(covered)})
        return eligible, rejected

    @staticmethod
    def _best_roster(candidates, count, requirements, strategy):
        recipe = {
            "lowest_staffing_cost": lambda row: (row["hourlyRateCents"], row["distance"], -row["completedJobs"]),
            "nearest_staffing": lambda row: (row["distance"], row["hourlyRateCents"], -row["completedJobs"]),
            "most_experience": lambda row: (-row["completedJobs"], -(row["rating"] or 0), row["hourlyRateCents"]),
            "kit_and_cost": lambda row: (-row.get("kitSavingsCents", 0), row["hourlyRateCents"], row["distance"]),
        }[strategy]
        bits = {requirement: 1 << i for i, requirement in enumerate(sorted(requirements))}
        full = (1 << len(bits)) - 1
        best = {(0, 0): ((0, 0, 0), ())}
        for row in candidates:
            cover = sum(bits[task] for task in row["covers"])
            score = recipe(row)
            for (size, mask), (prior, team) in list(best.items()):
                if size == count:
                    continue
                state = (size + 1, mask | cover)
                next_team = tuple(a + b for a, b in zip(prior, score)), (*team, row["id"])
                if state not in best or next_team < best[state]:
                    best[state] = next_team
        entry = best.get((count, full))
        return entry[1] if entry else ()

    def _rental_units(self, item, windows, renting):
        if item["condition_state"] != "ready" or item["quantity"] <= 0:
            return 0
        if renting and (not item["active"] or not item["site_active"]):
            return 0
        count = item["quantity"]
        for start, end in windows:
            start_ms, end_ms = millis(start), millis(end)
            if renting and ((item["available_from"] is not None and start_ms < item["available_from"])
                            or (item["available_until"] is not None and end_ms > item["available_until"])
                            or (item["supplier_id"] and not all(site_open_at(item["site_hours"], instant) for instant in (start, end)))
                            or any(overlap(millis(datetime.fromisoformat(period["start"])), millis(datetime.fromisoformat(period["end"])), start_ms, end_ms)
                                   for period in json.loads(item["blackouts_json"]))):
                return 0
            changes = defaultdict(int)
            for booking in self.bookings[item["id"]]:
                if booking["status"] == "held" and booking["hold_expires_at"] <= self.reference_millis:
                    continue
                left = min(booking["pickup_at"], booking["picked_up_at"] or booking["pickup_at"])
                right = booking["return_at"]
                if booking["status"] == "picked_up" and right <= self.reference_millis:
                    right = float("inf")
                if overlap(left, right, start_ms, end_ms):
                    changes[max(left, start_ms)] += booking["quantity"]
                    changes[min(right, end_ms)] -= booking["quantity"]
            simultaneous = highest = 0
            for _, delta in sorted(changes.items()):
                simultaneous += delta
                highest = max(highest, simultaneous)
            owner = item["owner_account_id"]
            committed_owner_kit = owner is not None and any(
                overlap(job["start_at"], job["end_at"], start_ms, end_ms)
                and any(canonical(tool, TOOL_ALIASES) == canonical(item["name"], TOOL_ALIASES)
                        for tool in json.loads(job["plan_json"]).get("workerKit", []))
                for job in self.jobs[owner]
            )
            count = min(count, item["quantity"] - highest - committed_owner_kit)
        return max(0, count)

    def _tool_in_kit(self, account, tool, listings, windows):
        if not any(canonical(row["tool"], TOOL_ALIASES) == tool for row in self.kit[account]):
            return False
        owned = [item for item in listings if item["owner_account_id"] == account]
        return not owned or any(self._rental_units(item, windows, renting=False) > 0 for item in owned)

    def _equipment_options(self, spec, team, location, windows):
        name, source = spec["name"], spec["source"]
        units = int(spec.get("quantity", 1))
        if units <= 0:
            raise ValueError("Equipment quantity must be positive.")
        if source == "provided":
            return {"name": name, "status": "provided_by_customer", "quantity": units, "costCents": 0}
        if source == "purchase":
            return {"name": name, "status": "purchase_pending_customer_approval", "quantity": units, "costCents": None}
        if source != "rental":
            raise ValueError(f"Invalid equipment source: {source}.")
        tool = canonical(name, TOOL_ALIASES)
        items = [item for item in self.equipment if canonical(item["name"], TOOL_ALIASES) == tool]
        available_own = [account for account in team if self._tool_in_kit(account, tool, items, windows)]
        if len(available_own) >= units:
            return {"name": name, "status": "included_in_team_kit", "quantity": units, "providerIds": available_own[:units], "costCents": 0}
        rental_windows = [(start - timedelta(minutes=30), end + timedelta(minutes=30)) for start, end in windows]
        needed = units - len(available_own)
        eligible = []
        for item in items:
            if self._rental_units(item, rental_windows, renting=True) < needed or item["owner_account_id"] in available_own:
                continue
            rate_duration = 60 if item["rate_unit"] == "hour" else 1440
            charge = sum(ceil((end - start).total_seconds() / 60 / rate_duration) for start, end in rental_windows)
            eligible.append({"listingId": item["id"], "pickupLocationId": item["location_id"], "sourceType": item["source_type"],
                             "pickupDistanceKm": round(distance_km(item, location), 3),
                             "costCents": charge * item["rate_cents"] * needed, "depositCents": item["deposit_cents"] * needed})
        eligible.sort(key=lambda item: (item["pickupDistanceKm"], item["costCents"], item["listingId"]))
        if not eligible:
            return {"name": name, "status": "no_available_rental" if items else "not_in_rental_catalog", "quantity": units,
                    "quantityToRent": needed, "costCents": None}
        return {"name": name, "status": "rental_pending_customer_approval", "quantity": units, "quantityToRent": needed,
                "fromTeamKit": available_own, **eligible[0], "candidateCount": len(eligible)}

    def evaluate(self, scenario, *, windows=None):
        scenario_id = scenario["id"]
        names = [scenario.get("locationId") or scenario["borough"], *scenario.get("locationIds", []), *scenario.get("additionalBoroughs", [])]
        request = normalize(scenario.get("request"))
        if not scenario.get("locationIds") and not scenario.get("additionalBoroughs"):
            destinations = ("sherbrooke", "laval", "longueuil", "brossard", "terrebonne", "quebec city", "ottawa", "gatineau")
            names.extend(name for name in destinations if any(contains(request, f"{prefix} {name}")
                         for prefix in ("to", "in", "from", "a", "de", "jusqu a", "vers")))
        stops = [self._location(name, f"{scenario_id}/{i}") for i, name in enumerate(names)]
        unresolved = [name for name, stop in zip(names, stops) if stop is None]
        if windows is None:
            windows = appointment_windows(self.reference_date, scenario)
        count = int(scenario["minWorkers"])
        if not 1 <= count <= 8:
            raise ValueError("The simulation covers one to eight paid workers on the requested window.")
        skills, skill_basis, unclassified_tasks = find_required_skills(scenario)
        raw_trades = scenario.get("requiredTrades") or ([scenario["requiredTrade"]] if scenario.get("requiredTrade") else [])
        trades = {canonical(trade, TRADE_ALIASES) for trade in raw_trades}
        driving = None
        if scenario.get("requiresVehicle"):
            separate_vehicle = any(canonical(spec["name"], TOOL_ALIASES) == "cargo van"
                                   for spec in scenario.get("equipment", []))
            driving = "driver" if separate_vehicle else "vehicle"
        requirements = {"skill:" + value for value in skills} | {"trade:" + value for value in trades}
        if driving:
            requirements.add(driving)
        result = {"source": "synthetic_sqlite_feasibility", "distanceMethod": "haversine_not_road_distance",
                  "fixtureDate": self.reference_date.isoformat(), "currency": "CAD",
                  "appointmentWindows": [{"start": start.isoformat(), "end": end.isoformat()} for start, end in windows],
                  "locations": [{"locationId": stop["id"], "borough": stop["borough"]} for stop in stops if stop],
                  "constraintEvidence": {"requiredCoverage": sorted(requirements), "skillBasis": skill_basis,
                                         "taskLabelsWithoutClassifiedSkills": unclassified_tasks,
                                         "customerHelps": bool(scenario.get("customerHelps")), "paidCrewSize": count,
                                         "sameCrewAtAllStopsAndOccurrences": True}, "approvedOrReserved": False}
        if unresolved:
            return {**result, "status": "unresolved_location", "unresolvedLocations": unresolved, "rosters": []}
        allowed_vehicle_types = {normalize(value) for value in scenario.get("allowedVehicleTypes", [])}
        candidates, rejected = self._candidate_pool(stops, windows, skills, trades, driving, allowed_vehicle_types)
        kit_requirements = set()
        if scenario.get("checkAssignedKit"):
            for spec in scenario.get("equipment", []):
                if spec["source"] != "rental" or spec.get("quantity", 1) != 1:
                    continue
                tool = canonical(spec["name"], TOOL_ALIASES)
                supply = self._equipment_options(spec, [], stops[0], windows)
                mandatory = supply["status"] in {"no_available_rental", "not_in_rental_catalog"}
                requirement = "tool:" + tool
                if mandatory:
                    kit_requirements.add(requirement)
                listings = [item for item in self.equipment if canonical(item["name"], TOOL_ALIASES) == tool]
                for candidate in candidates:
                    if self._tool_in_kit(candidate["id"], tool, listings, windows):
                        if mandatory:
                            candidate["covers"].append(requirement)
                        candidate["kitSavingsCents"] = candidate.get("kitSavingsCents", 0) + (supply["costCents"] or 0)
            requirements.update(kit_requirements)
            result["constraintEvidence"]["requiredCoverage"] = sorted(requirements)
        all_cover = {constraint for row in candidates for constraint in row["covers"]}
        result.update({"eligibleCandidateCount": len(candidates), "providerRejections": dict(rejected),
                       "missingCoverage": sorted(requirements - all_cover)})
        if len(candidates) < count or requirements - all_cover:
            missing_tools_only = len(candidates) >= count and requirements - all_cover <= kit_requirements
            return {**result, "status": "blocked_by_equipment" if missing_tools_only else "no_staffing_match", "rosters": []}
        by_id = {row["id"]: row for row in candidates}
        teams = {}
        strategies = ("lowest_staffing_cost", "nearest_staffing", "most_experience")
        if scenario.get("checkAssignedKit"):
            strategies += ("kit_and_cost",)
        for strategy in strategies:
            team = self._best_roster(candidates, count, requirements, strategy)
            if not team:
                break
            if team in teams:
                teams[team]["rankingCriteria"].append(strategy)
                continue
            labor_cents = round(sum(by_id[account]["hourlyRateCents"] for account in team)
                                * sum((end - start).total_seconds() for start, end in windows) / 3600)
            equipment = [self._equipment_options(spec, team, stops[0], windows) for spec in scenario.get("equipment", [])]
            equipment_known_cents = sum(row["costCents"] or 0 for row in equipment)
            reasons = {item["status"] for item in equipment}
            if reasons & {"no_available_rental", "not_in_rental_catalog"}:
                status = "blocked_by_equipment"
            elif reasons & {"purchase_pending_customer_approval", "rental_pending_customer_approval"}:
                status = "requires_customer_approval"
            else:
                status = "feasible_in_fixture"
            teams[team] = {"rankingCriteria": [strategy], "workers": [by_id[account] for account in team], "status": status,
                           "laborEstimateCents": labor_cents, "equipmentKnownCostCents": equipment_known_cents,
                           "knownSubtotalCents": labor_cents + equipment_known_cents, "equipment": equipment}
        order = {"feasible_in_fixture": 0, "requires_customer_approval": 1, "blocked_by_equipment": 2}
        rosters = sorted(teams.values(), key=lambda row: (order[row["status"]], row["knownSubtotalCents"]))
        return {**result, "status": rosters[0]["status"] if rosters else "no_crew_combination", "rosters": rosters}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True, type=Path, help="Path to the seeded SQLite database.")
    arguments = parser.parse_args()
    evaluator = MatchingEvaluator(arguments.database)
    for line in sys.stdin:
        if line.strip():
            scenario = json.loads(line)
            print(json.dumps({"id": scenario["id"], "matching": evaluator.evaluate(scenario)}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
