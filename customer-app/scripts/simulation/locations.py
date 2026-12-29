"""Load the Montréal address sample used to locate fictional simulation records."""

import csv
from pathlib import Path
import re


LOCATIONS_FILE = Path(__file__).with_name("montreal_locations.csv")
POSTAL_CODE = re.compile(r"^H[0-9][A-Z] [0-9][A-Z][0-9]$")


def load_locations():
    with LOCATIONS_FILE.open(encoding="utf-8", newline="") as source:
        locations = [
            {**row, "latitude": float(row["latitude"]), "longitude": float(row["longitude"])}
            for row in csv.DictReader(source)
        ]
    if not locations or len({row["borough"] for row in locations}) != 19:
        raise ValueError("The Montréal location set must cover the 19 boroughs.")
    ids = set()
    points = set()
    for row in locations:
        point = row["latitude"], row["longitude"]
        if (not row["address"].strip() or not POSTAL_CODE.fullmatch(row["postal_code"])
                or not (45.35 <= point[0] <= 45.75 and -74.05 <= point[1] <= -73.44)
                or row["id"] in ids or point in points):
            raise ValueError(f'Invalid or duplicate Montréal point {row["id"]}.')
        ids.add(row["id"])
        points.add(point)
    return locations
