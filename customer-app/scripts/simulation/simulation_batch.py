"""Build Montréal case inputs and compile observed planner and matching results."""

import argparse
from collections import Counter, defaultdict
from contextlib import closing
from datetime import date, timedelta
import hashlib
import json
from pathlib import Path
import random
import re
import sqlite3
from statistics import median
import unicodedata


HERE = Path(__file__).resolve().parent
FIXTURES = ("scenarios-simple.json", "scenarios-compound.json", "scenarios-recurring-crew.json")
COUNTS = {"simple": 20, "compound": 40, "recurring": 20, "crew": 20}
GROUPS = {"simple": "Tâches simples", "compound": "Demandes composées", "recurring": "Services récurrents", "crew": "Demandes d’équipe"}
WEEKDAYS = ("lundi|monday", "mardi|tuesday", "mercredi|wednesday", "jeudi|thursday", "vendredi|friday", "samedi|saturday", "dimanche|sunday")
BOROUGH_NAMES = {
    "Ahuntsic-Cartierville": r"ahuntsic|cartierville", "Anjou": r"anjou", "Lachine": r"lachine", "LaSalle": r"lasalle",
    "Côte-des-Neiges - Notre-Dame-de-Grâce": r"cote.des.neiges|notre.dame.de.grace|cdn|ndg",
    "LÎle-Bizard - Sainte-Geneviève": r"ile.bizard|sainte.genevieve", "Le Plateau-Mont-Royal": r"plateau",
    "Le Sud-Ouest": r"sud.ouest|griffintown|point.*saint.charles|little burgundy|southwest",
    "Mercier - Hochelaga-Maisonneuve": r"mercier|hochelaga|maisonneuve", "Montréal-Nord": r"montreal.nord",
    "Outremont": r"outremont", "Pierrefonds - Roxboro": r"pierrefonds|roxboro",
    "Rivière-des-Prairies - Pointe-aux-Trembles": r"riviere.des.prairies|pointe.aux.trembles",
    "Rosemont - La Petite-Patrie": r"rosemont|petite.patrie", "Saint-Laurent": r"saint.laurent",
    "Saint-Léonard": r"saint.leonard", "Verdun": r"verdun", "Ville-Marie": r"ville.marie|downtown|centre.ville",
    "Villeray - Saint-Michel - Parc-Extension": r"villeray|saint.michel|parc.extension",
}
SEED = 723184


def normalized(words):
    return "".join(c for c in unicodedata.normalize("NFD", words.lower()) if not unicodedata.combining(c))


def slot(scenario, reference_date, number):
    request = normalized(scenario["request"])
    proposed_date = reference_date + timedelta(days=scenario["dateOffsetDays"])
    explicit_weekdays = [index for index, names in enumerate(WEEKDAYS) if re.search(rf"\b(?:{names})s?\b", request)]
    if len(explicit_weekdays) == 1:
        proposed_date += timedelta(days=(explicit_weekdays[0] - proposed_date.weekday()) % 7)
    twelve_hour = re.search(r"\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?\b", request)
    twenty_four_hour = re.search(r"\b([01]?\d|2[0-3])\s*h\b\s*(\d{2})?", request)
    hour, minute = (9, 0) if number % 3 == 0 else (13, 0) if number % 3 == 1 else (10, 0)
    if twelve_hour and 1 <= int(twelve_hour[1]) <= 12:
        hour = int(twelve_hour[1]) % 12 + (12 if twelve_hour[3] == "p" else 0)
        minute = int(twelve_hour[2] or 0)
    elif twenty_four_hour:
        hour, minute = int(twenty_four_hour[1]), int(twenty_four_hour[2] or 0)
    return proposed_date.isoformat(), f"{hour:02}:{minute:02}"


def address(location):
    return f'{location["address"]}, Montréal, QC {location["postal_code"]}'


def write_json(path, data, *, lines=False):
    with path.open("x", encoding="utf-8", newline="\n") as output:
        if lines:
            for row in data:
                output.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")
        else:
            json.dump(data, output, ensure_ascii=False, indent=2)
            output.write("\n")


def prepare(database, out, clarifications_path=None):
    inputs = [row for name in FIXTURES for row in json.loads((HERE / name).read_text(encoding="utf-8"))]
    if Counter(row["category"] for row in inputs) != COUNTS or len({row["id"] for row in inputs}) != 100:
        raise ValueError("Expected exactly 100 distinct cases in the agreed proportions.")
    rng = random.Random(SEED)
    clarifications = json.loads(clarifications_path.read_text(encoding="utf-8")) if clarifications_path else {}
    groups = defaultdict(list)
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        for location in db.execute("SELECT * FROM simulation_locations ORDER BY id"):
            groups[location["borough"]].append(location)
        fingerprint = hashlib.sha256(database.read_bytes()).hexdigest()
        reference_date = date.fromisoformat(db.execute("SELECT value FROM simulation_metadata WHERE key='as_of'").fetchone()[0])
    splits = {}
    for category, size in COUNTS.items():
        ids = [row["id"] for row in inputs if row["category"] == category]
        rng.shuffle(ids)
        for index, identity in enumerate(ids):
            splits[identity] = "train_candidate" if index < size * 0.7 else "validation_candidate" if index < size * 0.85 else "test_candidate"
    test_rows = []
    for number, row in enumerate(inputs):
        start_date, start_time = slot(row, reference_date, number)
        service, pickup, destination = rng.sample(groups[row["borough"]], 3)
        request = normalized(row["request"])
        external = re.findall(r"\b(?:vers|a|to|in|from|de|jusqu a) (sherbrooke|sherbook|laval|longueuil|brossard|terrebonne|ottawa|gatineau)\b", request)
        external = list(dict.fromkeys("Sherbrooke" if city == "sherbook" else city.title() for city in external))
        transfer = re.search(r"\b(?:pick up|pickup|deliver\w*|transporter|transport|recuperer|livrer|livraison|ramasser|collect)\b", request)
        stops = []
        if transfer:
            mentions = sorted((match.start(), borough) for borough, alias in BOROUGH_NAMES.items()
                              if (match := re.search(rf"\b(?:{alias})\b", request)))
            if len(mentions) >= 2:
                pickup = rng.choice(groups[mentions[0][1]])
                destination = rng.choice(groups[mentions[-1][1]])
        pickup_text = address(pickup)
        if "costco" in request and "anjou" in request:
            pickup = rng.choice(groups["Anjou"])
            pickup_text = "Costco Anjou — point de retrait de simulation au " + address(pickup)
        if transfer:
            stops.append(pickup["id"])
            if not external:
                stops.append(destination["id"])
        delivery_text = f"300 Rue Exemple, {external[0]}, QC (adresse de simulation)" if external else address(destination)
        input_row = {**row, "split": splits[row["id"]], "startDate": start_date, "localDate": start_date,
                     "startLocalTime": start_time, "locationId": service["id"], "serviceAddress": address(service),
                     "pickupAddress": pickup_text, "pickupLocationId": pickup["id"], "deliveryAddress": delivery_text,
                     "deliveryLocationId": None if external else destination["id"]}
        if stops:
            input_row["locationIds"] = [identity for identity in dict.fromkeys(stops) if identity != service["id"]]
        if external:
            input_row["additionalBoroughs"] = external
        if row["id"] in clarifications:
            input_row["scriptedClarifications"] = clarifications[row["id"]]
        if transfer and not row["recurring"]:
            if re.search(r"\b(?:tv|dishwasher|lave vaisselle|fridge|refrigerator|frigo|canape|couch|van|truck|camionnette)\b", request):
                input_row["requiresVehicle"] = True
        test_rows.append(input_row)
    out.mkdir(parents=True, exist_ok=False)
    write_json(out / "scenarios.json", test_rows)
    write_json(out / "provenance.json", {"databaseSha256": fingerprint, "databaseReferenceDate": reference_date.isoformat(),
               "seed": SEED, "plannerMode": "offline_deterministic", "scenarioCount": len(test_rows),
               "supplementedCases": sorted(clarifications),
               "languageCounts": Counter(row["locale"] for row in test_rows), "plannedSplitCounts": Counter(splits.values()),
               "referenceAuthorship": "synthetic scenario labels; human review required before training"})
    print(f"Prepared {len(test_rows)} cases in {out}.")


def compact_report(cases):
    by_group = {group: [row for row in cases if row["input"]["category"] == group] for group in COUNTS}
    lines = ["# Doneeo — 100 scénarios de simulation", "", "Le test exécute la route de planification et les règles Doneeo en mode local déterministe, avec les mêmes migrations dans une base de travail isolée. Les réponses de suivi sont scriptées. Une question dont le simulateur ne connaît pas la réponse reste ouverte.", "",
             "| Groupe | Cas | Plans confirmés | Couverture par mots-clés | Jumelage SQLite faisable | Avec approbation requise |",
             "|---|---:|---:|---:|---:|---:|"]
    for group, rows in by_group.items():
        confirmed = sum(row["observed"]["planConfirmed"] for row in rows)
        coverage = sum(row["observed"]["taskCoverageCompleteBySignals"] for row in rows)
        feasible = sum(row["matching_fixture"]["status"] == "feasible_in_fixture" for row in rows)
        approval = sum(row["matching_fixture"]["status"] == "requires_customer_approval" for row in rows)
        lines.append(f"| {GROUPS[group]} | {len(rows)} | {confirmed} | {coverage} | {feasible} | {approval} |")
    steps = [turn for row in cases for turn in row["observed"]["turns"]]
    n_issues = sum(turn["status"] >= 400 for turn in steps)
    n_repeated = sum(bool(row["observed"]["questionIdsRepeatedAfterAnswer"]) for row in cases)
    rec = by_group["recurring"]
    by_lang = {lang: [row for row in rec if row["input"]["locale"] == lang] for lang in ("fr", "en")}
    tagged_recurring = {lang: sum(row["observed"]["recurringDetected"] is True for row in rows) for lang, rows in by_lang.items()}
    target_cadence = {"weekly": ("week", 1), "biweekly": ("week", 2), "monthly": ("month", 1)}
    cadence_matches = 0
    for row in rec:
        actual = row["observed"].get("recurringCadence") or {}
        expected = row["expected"]["recurring"]
        if ((actual.get("unit"), actual.get("interval")) == target_cadence[expected["frequency"]]
                and actual.get("visitCount") == expected["occurrences"]):
            cadence_matches += 1
    preview_cases = [row for row in cases if row["observed"]["sampleMatcher"]["available"]]
    flat_prices = sum(len({option["price"] for option in row["observed"]["sampleMatcher"]["options"]}) == 1 for row in preview_cases)
    quotes = [check for row in preview_cases for check in row["observed"]["sampleMatcher"].get("quoteChecks", [])]
    quote_successes = sum(check["status"] == 201 for check in quotes)
    undersized = sum(any(not check["meetsExpectedCrewFloor"] for check in row["observed"]["sampleMatcher"]["optionChecks"]) for row in preview_cases)
    trade_expected = [row for row in preview_cases if row["expected"]["requiredTrade"]]
    trade_mismatches = sum(any(not any(normalized(row["expected"]["requiredTrade"]) in normalized(member["role"])
                                      for member in option["teamFormation"])
                               for option in row["observed"]["sampleMatcher"]["options"]) for row in trade_expected)
    matched = Counter(row["matching_fixture"]["status"] for row in cases)
    matched_plans = [row for row in cases if row["matching_plan"]["options"]]
    plan_statuses = Counter(row["matching_plan"]["status"] for row in cases if row["observed"]["planConfirmed"])
    distinct_sqlite_prices = sum(len({option["knownSubtotalCents"] for option in row["matching_plan"]["options"]}) > 1 for row in matched_plans)
    partial_skills = sum(bool(row["matching_fixture"]["constraintEvidence"].get("taskLabelsWithoutClassifiedSkills")) for row in cases)
    initial_coverage = sum(all(task["evidence"] for task in row["observed"]["firstTaskCoverage"]) for row in cases)
    confirmed_with_scope_warning = sum(row["observed"]["planConfirmed"] and not row["observed"]["taskCoverageCompleteBySignals"] for row in cases)
    lines.extend(["", "## Planification", "",
                  f"- {len(steps)} appels enregistrés, dont {n_issues} réponses en erreur. Premier appel médian de {median(row['observed']['firstMs'] for row in cases):g} ms en local.",
                  f"- {n_repeated} cas ont répété au moins une question identifiée par le même ID après une réponse du simulateur.",
                  f"- Récurrence détectée dans {tagged_recurring['fr']}/{len(by_lang['fr'])} cas français et {tagged_recurring['en']}/{len(by_lang['en'])} cas anglais.",
                  f"- Intervalle et nombre de visites attendus retrouvés dans {cadence_matches}/{len(rec)} cas du corpus récurrent.",
                  f"- {initial_coverage}/100 premières réponses contiennent un signal pour chaque tâche attendue. {confirmed_with_scope_warning} plans confirmés présentent au moins un signal manquant après les clarifications.",
                  "- La couverture est un repérage par mots-clés dans des actions du plan. Un signal peut manquer à cause d’une reformulation ou signaler une action trop générique. Le corpus conserve les preuves pour relecture.",
                  "", "## Jumelage", "",
                  f"- Le comparateur de l’écran client a produit des options pour {len(preview_cases)} plans confirmés. Il utilise le catalogue de démonstration disponible dans l’application.",
                  f"- {quote_successes}/{len(quotes)} options ont passé l’API de devis en simulation.",
                  f"- {flat_prices}/{len(preview_cases)} cas ont des propositions toutes au même prix. {undersized} cas proposent au moins une équipe inférieure à l’effectif minimum attendu par le scénario.",
                  f"- Sur les {len(trade_expected)} cas proposés où une spécialité est attendue, {trade_mismatches} ont au moins une équipe de démonstration sans membre portant le rôle attendu. Ce contrôle compare les rôles affichés, l’évaluation SQLite vérifie séparément les dossiers simulés.",
                  f"- Sur la base SQLite, {matched['feasible_in_fixture']} cas ont au moins une équipe compatible et {matched['requires_customer_approval']} attendent une approbation d’achat ou de location. {matched['no_staffing_match'] + matched['no_crew_combination']} n’ont aucune équipe admissible sous les contraintes simulées, {matched['blocked_by_equipment']} sont bloqués par l’équipement et {matched['unresolved_location']} ont une destination hors couverture ou non résolue.",
                  f"- Dans {partial_skills} cas, au moins une tâche n’a pas été reliée à une compétence du catalogue. Les résultats de faisabilité portent sur les compétences reconnues et les contraintes explicites du scénario.",
                  "- L’évaluation basée sur le scénario de référence utilise la distance à vol d’oiseau. Elle exige la même équipe sur l’ensemble des lieux et des occurrences.",
                  "", "## Équipes SQLite vérifiées sur les plans produits", "",
                  f"- {len(matched_plans)} plans confirmés ont obtenu au moins une option dans le catalogue SQLite, dont {distinct_sqlite_prices} avec plusieurs sous-totaux différents. Classement par statut d’approbation et sous-total connu.",
                  "- Le jumelage reprend les étapes, effectifs, certifications, outils et durées du plan réellement produit. Il vérifie les créneaux, la disponibilité du matériel et la distance à vol d’oiseau. Pour les plans qui décrivent deux services successifs, il compare aussi leurs équipes par phase quand les deux groupes couvrent tout le travail.",
                  "- Les sous-totaux additionnent le temps aux tarifs horaires des intervenants et les locations chiffrables. Les achats sans prix et les taxes restent à chiffrer. Les disponibilités, coordonnées et tarifs sont simulés. Le comparateur du site continue à utiliser ses profils de démonstration.",
                  f"- États des plans confirmés dans le catalogue SQLite — {', '.join(f'{key} {count}' for key, count in sorted(plan_statuses.items()))}."])
    if matched_plans:
        sample = next((row for row in matched_plans if len({option["knownSubtotalCents"] for option in row["matching_plan"]["options"]}) > 1), matched_plans[0])
        prices = sorted({option["knownSubtotalCents"] for option in sample["matching_plan"]["options"]})
        amounts = ", ".join(f"{cents / 100:.2f}".replace(".", ",") + " $" for cents in prices)
        lines.append(f"- Exemple {sample['id']} · sous-totaux {amounts} CAD pour la même demande selon les équipes admissibles retenues.")
    lines.extend(["", "## Exemples à relire", ""])
    sample_ids = ("MT01", "MT02", "RC01", "RC12", "CW01", "ST06")
    for row in (row for row in cases if row["input"]["id"] in sample_ids):
        observed = row["observed"]
        missing = [task["target"] for task in observed["taskCoverage"] if not task["evidence"]]
        n_questions = len(observed["openQuestions"])
        review = "preuves pour toutes les tâches" if not missing else "preuves manquantes pour " + ", ".join(missing)
        lines.append(f"- **{row['input']['id']}** — {review}. {n_questions} question(s) ouverte(s), jumelage SQLite `{row['matching_fixture']['status']}`.")
    lines.extend(["", "## Corpus", "", "`corpus.jsonl` contient une ligne par cas avec la demande, les cibles écrites pour le test, les réponses réellement observées et le jumelage sur les données fictives. La répartition proposée par catégorie est de 70/15/15. Les cibles et les résultats demandent une validation humaine avant entraînement. Les observations du moteur servent de données d’évaluation et de correction.", ""])
    return "\n".join(lines)


def report(database, out):
    from evaluate_matching import MatchingEvaluator
    from match_confirmed_plan import match_confirmed_plan

    scenarios = json.loads((out / "scenarios.json").read_text(encoding="utf-8"))
    observations = [json.loads(line) for line in (out / "planner-observations.jsonl").read_text(encoding="utf-8").splitlines()]
    observed = {row["id"]: row for row in observations}
    if len(observations) != len(scenarios) or observed.keys() != {row["id"] for row in scenarios}:
        raise ValueError("The batch did not record exactly one result per scenario.")
    matching = MatchingEvaluator(database)
    cases = []
    for scenario in scenarios:
        outcome = observed[scenario["id"]]
        availability = matching.evaluate(scenario)
        confirmed_rosters = match_confirmed_plan(matching, scenario, outcome)
        target = {name: scenario[name] for name in ("tasks", "minWorkers", "customerHelps", "requiredTrade", "equipment", "recurring")}
        example = {name: value for name, value in scenario.items() if name not in target}
        cases.append({"id": scenario["id"], "split_candidate": scenario["split"], "input": example,
                      "expected": target, "observed": outcome, "matching_fixture": availability,
                      "matching_plan": confirmed_rosters, "training_review": "required"})
    write_json(out / "corpus.jsonl", cases, lines=True)
    with (out / "rapport.md").open("x", encoding="utf-8", newline="\n") as output:
        output.write(compact_report(cases))
    print(f"Compiled {len(cases)} cases.")


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("stage", choices=("prepare", "report"))
    cli.add_argument("--database", type=Path, required=True)
    cli.add_argument("--output-dir", type=Path, required=True)
    cli.add_argument("--clarifications", type=Path, help="Optional JSON file with scripted replies keyed by case ID.")
    args = cli.parse_args()
    database, out = args.database.resolve(strict=True), args.output_dir.resolve()
    if args.stage == "prepare":
        prepare(database, out, args.clarifications)
    else:
        report(database, out)


if __name__ == "__main__":
    main()
