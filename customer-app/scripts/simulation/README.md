# Base de simulation Doneeo pour Montréal

Cette base SQLite locale contient 500 aides locaux, 500 profils de professionnels et 500 fiches d’équipement. Les profils, les états de vérification et les tarifs sont fictifs. Les comptes de simulation sont désactivés. Les adresses servent de repères géographiques.

Pour les essais courants, le site client, l’administration et les vérifications de jumelage utilisent `customer-app/.local-run/customers.sqlite`. Les profils et les locations de simulation y sont disponibles dans le tableau de bord d’administration habituel.

La commande suivante fabrique un fichier de données source indépendant si une nouvelle génération est demandée. Lancer la commande depuis la racine du dépôt avec Python 3.10 ou plus récent.

```powershell
python -B -X utf8 customer-app/scripts/simulation/build_database.py --output ../../doneeo-simulation-montreal/customers.sqlite
```

Le générateur lit l’échantillon d’adresses local et refuse d’écraser un fichier existant. La graine par défaut est `74261` et la date de référence des disponibilités et des vérifications est le 2 décembre 2026. Les arguments `--seed` et `--as-of` permettent de générer un autre jeu de données.

Pour consulter les données, ouvrir `customers.sqlite` et lire les vues `simulation_helpers`, `simulation_professionals` et `simulation_equipment`. Les tables `simulation_provider_*` contiennent les compétences, les outils et les horaires. La table `simulation_locations` contient les coordonnées de référence. Les tarifs sont en cents CAD. Les coordonnées WGS84 permettent de calculer une distance à vol d’oiseau.

## Source des adresses

Ministère des Ressources naturelles et des Forêts du Québec, [Référentiel québécois des adresses](https://www.donneesquebec.ca/recherche/dataset/referentiel-quebecois-des-adresses), sous licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). `montreal_locations.csv` est un échantillon des adresses civiques de la ville sans numéro d’unité. Les coordonnées sont arrondies à six décimales. Les affectations aux profils, aux dépôts et aux partenaires sont simulées. `fetch_locations.py` permet d’extraire un nouvel échantillon à partir du service officiel.

## Rejouer les 100 scénarios

Utiliser la base locale partagée et un répertoire de résultats qui n’existe pas encore. Lancer les commandes depuis la racine du projet avec les dépendances Node installées.

```powershell
$sim = '../../doneeo-simulation-montreal'
$database = 'customer-app/.local-run/customers.sqlite'
$run = "$sim/rejeu"
python -B -X utf8 customer-app/scripts/simulation/simulation_batch.py prepare --database $database --output-dir $run
node --import tsx customer-app/scripts/simulation/run_planner.ts "$run/scenarios.json" "$run/planner-observations.jsonl"
python -B -X utf8 customer-app/scripts/simulation/simulation_batch.py report --database $database --output-dir $run
```

Le moteur local appelle les routes de planification et de devis dans une base en mémoire. Les réponses du client sont scriptées et les questions sans réponse restent ouvertes. Aucun fournisseur de modèle externe ni service de carte ne reçoit les demandes. Le comparateur client utilise ses profils de démonstration.

Dans le corpus, `matching_fixture` teste les contraintes attendues du scénario. `matching_plan` utilise les étapes et les exigences du plan produit par le moteur pour comparer des équipes dans le catalogue SQLite. Les vérifications portent sur les horaires, les distances à vol d’oiseau, les effectifs, les qualifications, les véhicules et l’équipement. Le sous-total additionne les heures estimées et les locations chiffrables. Les achats inconnus et les taxes restent à chiffrer. Les vérifications n’effectuent aucune réservation et ouvrent la base SQLite en lecture seule.

## Comparer Ollama aux règles locales

Le mode `--ollama` essaie `qwen3.5:4b` sur la machine après la tentative du planificateur local, avec un seul appel au modèle par scénario. Les deux passes utilisent la route de planification et ses contrôles de confirmation. Chaque scénario terminé conserve la réponse, la durée et le plan obtenu dans le fichier de résultats.

```powershell
node --import tsx customer-app/scripts/simulation/run_planner.ts "$run/scenarios.json" "$run/rules-only.jsonl" --memory-off --task-ml-on
node --import tsx customer-app/scripts/simulation/run_planner.ts "$run/scenarios.json" "$run/ollama.jsonl" --memory-off --task-ml-on --ollama
python -B -X utf8 customer-app/scripts/simulation/compare_ollama_replay.py --scenarios "$run/scenarios.json" --rules "$run/rules-only.jsonl" --ollama "$run/ollama.jsonl" --database $database --output "$run/comparison.md"
```

Pour inclure les précisions client simulées des demandes composées, ajouter `--clarifications customer-app/scripts/simulation/compound-regression-clarifications.json` à la commande `prepare`. Le corpus garde les attentes séparées des observations pour faciliter la revue avant entraînement.

## Rejouer des réponses OpenAI enregistrées

Avec les mêmes scénarios, `--replay` remet chaque réponse sauvegardée au planificateur quand il demande une aide. Le mode bloque les appels réseau et indique si la réponse a été utilisée.

```powershell
node --import tsx customer-app/scripts/simulation/run_planner.ts "$run/scenarios.json" "$run/repaired-replay.jsonl" --memory-off --task-ml-on "--replay=$run/openai.jsonl"
```

## Revue des cas d’apprentissage

Dans la base de planification D1, `job_learning_cases` conserve un cas par version du plan confirmé. La confirmation initialise le statut de revue à `pending`. La clôture de la commande ajoute un signal d’exécution, distinct pour les commandes de démonstration. Ces deux signaux documentent le cas. La validation des exemples d’entraînement reste une étape humaine.

Dans [Admin → Learning](http://localhost:5173/admin#learning), vérifier chaque cas et écrire une courte phrase anonymisée par action. Choisir l’action attendue, puis approuver les exemples. Les cas rejetés ou en attente sont exclus de l’export. Il est possible de rouvrir une revue. Le bouton **Import older plans** ajoute les anciens plans à la file de revue.

Choisir **Export approved examples**, puis lancer cette commande depuis la racine du dépôt avec le chemin du fichier téléchargé.

```powershell
node --import tsx customer-app/scripts/simulation/review-task-action-model.ts doneeo-reviewed-actions.jsonl outputs/learning-run-01
```

La commande crée `candidate.json`, `comparison.md` et `comparison.json` dans un nouveau dossier. Elle compare la reconnaissance des tâches sur des demandes anglaises et françaises gardées hors entraînement. Si le candidat améliore au moins une demande, sans régression ni action ajoutée à tort, il devient admissible à la revue. Vérifier ensuite la suite de régression complète avant de remplacer volontairement `lib/task-action-model.json`. Les plans confirmés et les commandes clôturées alimentent la revue au fil du temps.

Le pilote utilise le classifieur pour les demandes indirectes de tri. `DONEEO_TASK_ML=off` le désactive sans retirer l’enregistrement des cas d’apprentissage.
