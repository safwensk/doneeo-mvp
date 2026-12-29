"""Sample non-unit civic addresses from Québec's open RQA service."""

from concurrent.futures import ThreadPoolExecutor
import csv
import json
import random
from urllib.parse import urlencode
from urllib.request import urlopen

from locations import LOCATIONS_FILE, POSTAL_CODE


SERVICE = "https://servicescarto.mrnf.gouv.qc.ca/pes/rest/services/Territoire/RQA/MapServer/0/query"
BOROUGHS = (
    "Ahuntsic%", "Anjou%", "Côte-des-Neiges%", "%Bizard%", "Lachine%", "LaSalle%",
    "%Plateau%", "%Sud-Ouest%", "Mercier%", "%Montréal-Nord%", "Outremont%", "Pierrefonds%",
    "%Prairies%", "Rosemont%", "Saint-Laurent%", "Saint-Léonard%", "Verdun%", "Ville-Marie%", "Villeray%",
)
FIELDS = (
    "ESRI_OID", "NUMERO_MUNICIPAL", "NUMERO_MUNICIPAL_SUFFIXE", "ODONYME_RECOMPOSE_NORMAL",
    "NOM_ARRONDISSEMENT", "CODE_POSTAL", "LATITUDE", "LONGITUDE",
)
LIMIT = 100


def query(**parameters):
    with urlopen(f"{SERVICE}?{urlencode(dict(f='json', **parameters))}", timeout=40) as response:
        payload = json.load(response)
    if "error" in payload:
        raise RuntimeError(f'RQA request failed {payload["error"]}')
    return payload


def location(attributes):
    raw_postal = str(attributes.get("CODE_POSTAL") or "").replace(" ", "").upper()
    postal_code = f"{raw_postal[:3]} {raw_postal[3:]}"
    street = str(attributes.get("ODONYME_RECOMPOSE_NORMAL") or "").strip()
    borough = str(attributes.get("NOM_ARRONDISSEMENT") or "").strip()
    civic = attributes.get("NUMERO_MUNICIPAL")
    suffix = str(attributes.get("NUMERO_MUNICIPAL_SUFFIXE") or "").strip()
    lat = attributes.get("LATITUDE")
    lon = attributes.get("LONGITUDE")
    if (not civic or not street or not borough or not POSTAL_CODE.fullmatch(postal_code)
            or lat is None or lon is None or not (45.35 <= lat <= 45.75 and -74.05 <= lon <= -73.44)):
        return None
    return {
        "address": f"{civic}{suffix} {street}", "postal_code": postal_code, "borough": borough,
        "latitude": round(lat, 6), "longitude": round(lon, 6),
    }


def sample_borough(pattern):
    predicate = (
        f"CODE_MUNICIPALITE = '66023' AND NOM_ARRONDISSEMENT LIKE '{pattern}' "
        "AND DATE_FIN IS NULL AND NUMERO_UNITE IS NULL AND CODE_POSTAL IS NOT NULL AND ETAT = 'Certifiée'"
    )
    count = query(where=predicate, returnCountOnly="true")["count"]
    if count < LIMIT:
        raise ValueError(f"Insufficient RQA coverage for {pattern!r}: {count} addresses.")
    rng = random.Random(f"doneeo-montreal-v1/{pattern}")
    seen_addresses = set()
    seen_points = set()
    rows = []
    for band in range(6):
        start, end = count * band // 6, count * (band + 1) // 6
        size = min(42, end - start)
        offset = rng.randint(start, end - size)
        try:
            features = query(where=predicate, resultOffset=offset, resultRecordCount=size, orderByFields="ESRI_OID ASC",
                             outFields=",".join(FIELDS), returnGeometry="false")["features"]
        except (KeyError, RuntimeError, OSError) as error:
            raise RuntimeError(f"Could not sample Montréal borough {pattern!r} at offset {offset}.") from error
        for feature in features:
            row = location(feature["attributes"])
            if row is None:
                continue
            key = row["address"], row["postal_code"]
            point = row["latitude"], row["longitude"]
            if key in seen_addresses or point in seen_points:
                continue
            seen_addresses.add(key)
            seen_points.add(point)
            rows.append(row)
    if len(rows) < LIMIT or len({row["borough"] for row in rows}) != 1:
        raise ValueError(f"Unexpected RQA coverage for {pattern!r}: {len(rows)} points.")
    return rng.sample(rows, LIMIT)


def main():
    with ThreadPoolExecutor(max_workers=5) as pool:
        rows = [row for group in pool.map(sample_borough, BOROUGHS) for row in group]
    # Some coincident or boundary points can appear under more than one borough.
    unique = {}
    points = set()
    for row in rows:
        key = row["address"], row["postal_code"]
        point = row["latitude"], row["longitude"]
        if key not in unique and point not in points:
            unique[key] = row
            points.add(point)
    result = sorted(unique.values(), key=lambda row: (row["borough"], row["postal_code"], row["address"]))
    if len(result) < 1850 or len({row["borough"] for row in result}) != 19:
        raise ValueError("Incomplete RQA sample, leaving the previous snapshot unchanged.")
    temporary = LOCATIONS_FILE.with_suffix(".csv.tmp")
    with temporary.open("w", newline="", encoding="utf-8") as output:
        writer = csv.DictWriter(output, fieldnames=("id", "address", "postal_code", "borough", "latitude", "longitude"))
        writer.writeheader()
        for index, row in enumerate(result, 1):
            writer.writerow({"id": f"mtl-{index:04d}", **row})
    temporary.replace(LOCATIONS_FILE)
    print(f"{len(result)} civic address points across 19 Montréal boroughs.")


if __name__ == "__main__":
    main()
