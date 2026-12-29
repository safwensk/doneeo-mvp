"""Build a reproducible, isolated Montréal fixture database for Doneeo."""

import argparse
from contextlib import closing
from datetime import date, datetime, time, timezone
import json
from pathlib import Path
import random
import sqlite3
import uuid

from equipment import generate_equipment
from locations import load_locations
from providers import generate_providers


HERE = Path(__file__).resolve().parent
NATIVE_SCHEMA = HERE.parents[1] / "backend" / "src" / "main" / "resources" / "schema.sql"
AS_OF = "2026-12-02"
SEED = 74261
WEEKDAYS = ("MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY")
FIXTURE_NOTICE = "Fiche fictive de simulation Doneeo. Emplacement utilisé comme repère géographique."


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def instant_millis(value):
    if value is None or value == "":
        return None
    return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000)


def clock_minute(value):
    hour, minute = map(int, value.split(":"))
    if not 0 <= minute < 60 or not 0 <= hour <= 24 or (hour == 24 and minute != 0):
        raise ValueError(f"Heure de simulation invalide {value}")
    return hour * 60 + minute


def full_address(location):
    return f'{location["address"]}, Montréal, QC {location["postal_code"]}'


def profile_json(provider):
    location = provider["location"]
    return encode({
        "role": provider["role"], "serviceArea": location["borough"],
        "skills": ", ".join(skill["label"] for skill in provider["skills"]),
        "equipment": ", ".join(provider["kit"]), "timeZone": "America/Toronto",
        "availability": provider["availability"], "qualifications": provider["qualifications"],
        "setup": {
            "address": {"street": location["address"], "unit": "", "city": "Montréal", "region": "QC",
                        "postalCode": location["postal_code"], "country": "Canada"},
            "radiusKm": provider["radius_km"], "workTypes": provider["skills"], "kit": provider["kit"],
            "vehicle": provider["vehicle"], "driverLicensed": provider["driver_licensed"],
            "blockedDates": provider["blocked_dates"], "about": FIXTURE_NOTICE,
        },
    })


def insert_providers(db, providers, reference_date):
    timestamp = int(datetime.combine(reference_date, time(12), timezone.utc).timestamp() * 1000)
    db.executemany(
        "INSERT INTO customer_accounts (id,email,display_name,password_hash) VALUES (?,?,?,?)",
        [(p["id"], p["id"] + "@simulation.invalid", p["name"], "!simulation-account-disabled") for p in providers],
    )
    db.executemany(
        "INSERT INTO executor_profiles (account_id,profile_json) VALUES (?,?)",
        [(p["id"], profile_json(p)) for p in providers],
    )
    db.executemany(
        "INSERT INTO admin_provider_controls (account_id,suspended,note,updated_at) VALUES (?,1,?,?)",
        [(p["id"], FIXTURE_NOTICE, timestamp) for p in providers if not p["active"]],
    )
    db.executemany(
        """INSERT INTO simulation_provider_facts
        (account_id,location_id,role,specialty,radius_km,hourly_rate_cents,completed_jobs,
         rating,years_experience,driver_licensed,active) VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
        [(p["id"], p["location"]["id"], p["role"], p["profile_specialty"], p["radius_km"],
          p["hourly_rate_cents"], p["completed_jobs"], p["rating"], p["years_experience"],
          p["driver_licensed"], p["active"]) for p in providers],
    )
    db.executemany(
        "INSERT INTO executor_assets (account_id,kind,content_type,encrypted_content,status,note,revision) VALUES (?,?,'',NULL,?,?,?)",
        [(p["id"], c["kind"], c["status"], FIXTURE_NOTICE, str(uuid.uuid5(uuid.NAMESPACE_URL, f'Doneeo:{p["id"]}:{c["kind"]}')))
         for p in providers for c in p["credentials"]],
    )
    db.executemany(
        "INSERT INTO simulation_credential_expiry (account_id,kind,expires_on) VALUES (?,?,?)",
        [(p["id"], c["kind"], c["expires_on"]) for p in providers for c in p["credentials"]],
    )
    db.executemany(
        "INSERT INTO simulation_provider_languages (account_id,language_code) VALUES (?,?)",
        [(p["id"], lang) for p in providers for lang in p["language_codes"]],
    )
    db.executemany(
        "INSERT INTO simulation_provider_skills (account_id,skill,ability) VALUES (?,?,?)",
        [(p["id"], skill["label"], skill["level"]) for p in providers for skill in p["skills"]],
    )
    db.executemany(
        "INSERT INTO simulation_provider_tools (account_id,tool) VALUES (?,?)",
        [(p["id"], tool) for p in providers for tool in p["kit"]],
    )
    db.executemany(
        "INSERT INTO simulation_provider_hours (account_id,weekday,start_minute,end_minute) VALUES (?,?,?,?)",
        [(p["id"], WEEKDAYS.index(window["day"]), clock_minute(window["start"]), clock_minute(window["end"]))
         for p in providers for window in p["availability"]],
    )
    db.executemany(
        "INSERT INTO simulation_provider_days_off (account_id,local_date) VALUES (?,?)",
        [(p["id"], day) for p in providers for day in p["blocked_dates"]],
    )


def insert_equipment(db, suppliers, listings):
    db.executemany(
        """INSERT INTO rental_supplier_sites
        (id,name,supplier_type,pickup_address,area,contact,hours,latitude,longitude,active) VALUES (?,?,?,?,?,?,?,?,?,?)""",
        [(s["id"], s["name"], s["type"], full_address(s["location"]), s["location"]["borough"], "Simulation Doneeo",
          s["hours"], s["location"]["latitude"], s["location"]["longitude"], s["active"]) for s in suppliers],
    )
    db.executemany(
        """INSERT INTO rental_listings
        (id,supplier_id,owner_account_id,name,category,specs,condition_state,quantity,rate_cents,rate_unit,deposit_cents,
         pickup_address,pickup_contact,area,latitude,longitude,available_from,available_until,blackouts_json,active)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
        [(e["id"], e["supplier_id"], e["owner_id"], e["name"], e["category"], e["specs"], e["condition"],
          e["quantity"], e["rate_cents"], e["rate_unit"], e["deposit_cents"], full_address(e["location"]), "Simulation Doneeo",
          e["location"]["borough"], e["location"]["latitude"], e["location"]["longitude"],
          instant_millis(e["available_from"]), instant_millis(e["available_until"]), encode(e["blackouts"]), e["active"])
         for e in listings],
    )
    db.executemany(
        "INSERT INTO simulation_rental_locations (listing_id,location_id) VALUES (?,?)",
        [(e["id"], e["location"]["id"]) for e in listings],
    )


def build(output, seed, reference_date):
    locations = load_locations()
    providers = generate_providers(random.Random(f"{seed}/providers"), locations, as_of=reference_date)
    suppliers, listings = generate_equipment(random.Random(f"{seed}/equipment"), locations, providers,
                                           reference_date=reference_date)
    output.parent.mkdir(parents=True, exist_ok=True)
    # A fixture build cannot overwrite an application database or a previous snapshot.
    with output.open("xb"):
        pass
    try:
        with closing(sqlite3.connect(output)) as db, db:
            db.execute("PRAGMA foreign_keys = ON")
            db.executescript(NATIVE_SCHEMA.read_text(encoding="utf-8"))
            db.executescript((HERE / "schema.sql").read_text(encoding="utf-8"))
            db.executemany(
                "INSERT INTO simulation_metadata (key,value) VALUES (?,?)",
                [("purpose", FIXTURE_NOTICE), ("schema_version", "1"), ("seed", str(seed)), ("as_of", reference_date.isoformat()),
                 ("timezone", "America/Toronto"), ("currency", "CAD"),
                 ("geography_source", "https://www.donneesquebec.ca/recherche/dataset/referentiel-quebecois-des-adresses"),
                 ("geography_publisher", "Ministère des Ressources naturelles et des Forêts du Québec"),
                 ("geography_dataset", "Référentiel québécois des adresses (RQA)"),
                 ("geography_license", "CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/"),
                 ("geography_notice", "Échantillon normalisé de points civiques, sans numéro d’unité. Les liens avec les fiches sont fictifs.")],
            )
            db.executemany(
                "INSERT INTO simulation_locations (id,address,postal_code,borough,latitude,longitude) VALUES (?,?,?,?,?,?)",
                [(p["id"], p["address"], p["postal_code"], p["borough"], p["latitude"], p["longitude"]) for p in locations],
            )
            insert_providers(db, providers, reference_date)
            insert_equipment(db, suppliers, listings)
            if db.execute("PRAGMA foreign_key_check").fetchall():
                raise ValueError("Référence de données manquante")
            counts = tuple(db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
                           for table in ("simulation_helpers", "simulation_professionals", "simulation_equipment"))
            if counts != (500, 500, 500):
                raise ValueError(f"Volumes de données incorrects {counts}")
    except BaseException:
        output.unlink()
        raise
    return {"database": str(output), "helpers": counts[0], "professionals": counts[1], "equipment": counts[2],
            "supplier_sites": len(suppliers), "montréal_locations": len(locations), "seed": seed,
            "as_of": reference_date.isoformat()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path, help="Path to a new SQLite database.")
    parser.add_argument("--seed", type=int, default=SEED)
    parser.add_argument("--as-of", type=date.fromisoformat, default=date.fromisoformat(AS_OF))
    arguments = parser.parse_args()
    print(encode(build(arguments.output.resolve(), arguments.seed, arguments.as_of)))


if __name__ == "__main__":
    main()
