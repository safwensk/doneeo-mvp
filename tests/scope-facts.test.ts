import assert from "node:assert/strict";
import test from "node:test";
import { requestedPlanOutcomes, verifyPlanCoverage } from "../lib/plan-scope";
import { fallbackAnalysis, type JobIntelligence, type TaskPrimitive } from "../lib/planner";

const actions = (request: string) => requestedPlanOutcomes(request).map(o => o.action);
function gaps(request: string, ...labels: string[]) {
  const phases: TaskPrimitive[] = labels.map((label, i) => ({
    label, id: "step-" + i, quantity: 1, unitMinutes: 20, personMinutes: 20, parallelizable: false, dependencies: [],
  }));
  const streams: JobIntelligence["workstreams"] = phases.map((phase, i) => ({
    title: phase.label, id: "task-" + i, sequence: i + 1, domain: "general_maintenance",
    qualification: "general_helper", phaseIds: [phase.id], resourceIds: [], minimumCrew: 1, recommendedCrew: 1,
    likelyMinutes: 20, rangeLow: 15, rangeHigh: 30, completionGate: "Check work.", serviceGroup: "in_home",
    assignedRole: "Helper", handoffRequired: false,
  }));
  return verifyPlanCoverage({ ...fallbackAnalysis(request), sourceText: request }, streams, phases);
}

test("supplied equipment and site facts do not create actions, even with ambiguous nouns", () => {
  for (const fact of [
    "A wet/dry vacuum and mop are beside the entrance, and the only quiet window is 2–4 p.m.",
    "I already have a vacuum and mop. Vacuum is ready.",
    "Equipment: vacuum and mop. Paint is on site.",
    "Vacuum and mop supplied. La porte de service est étroite.",
    "Le lave-vaisselle est déjà branché. La porte de la cuisine est étroite.",
    "La porte est ouverte. J’ai déjà l’aspirateur et les produits de ménage.",
  ]) assert.deepEqual(actions(fact), [], fact);
  assert.deepEqual(actions("I have a vacuum and mop. Vacuum the carpet and mop the tile."), ["clean", "clean"]);
  assert.deepEqual(actions("Porte les boîtes au sous-sol. La porte est ouverte."), ["move"]);
});

test("two explicit cleaning methods can share a step only on their shared target", () => {
  const request = "We need someone every other Friday for three visits to vacuum and mop the stairs. A vacuum and mop are by the door.";
  assert.deepEqual(actions(request), ["clean", "clean"]);
  assert.deepEqual(gaps(request, "Vacuum and mop the stairs"), []);
  assert.deepEqual(gaps(request, "Vacuum the stairs", "Mop the stairs"), []);
  assert.equal(gaps(request, "Vacuum the stairs").length, 1);
  assert.equal(gaps(request, "Clean the requested areas").length, 2);
  assert.equal(gaps(request, "Bring a vacuum and mop").length, 2);
  assert.equal(gaps("Vacuum the carpet and mop the tile.", "Vacuum and mop the carpet").length, 1);
  assert.equal(gaps("Vacuum and mop the stairs. Then vacuum and mop the landing.", "Vacuum and mop the stairs").length, 2);
});

test("a flat pack assembly differs from carrying the same furniture upstairs", () => {
  const build = "Je cherche quelqu’un pour monter ma petite table de chevet en kit.";
  assert.deepEqual(actions(build), ["assemble"]);
  assert.deepEqual(gaps(build, "Assemble the bedside table"), []);
  assert.deepEqual(gaps(build, "Monter la table de chevet en kit"), []);
  assert.equal(gaps(build, "Dismantle the bedside table").length, 1);
  assert.equal(gaps(build, "Move a dresser").length, 1);
  assert.deepEqual(actions("Monter ma table de chevet en kit au deuxième étage."), ["move"]);
  assert.deepEqual(actions("Je voudrais du ménage chaque semaine."), ["clean"]);
  assert.deepEqual(actions("Reattach a loose cupboard handle."), ["repair"]);
});

test("route returns and teardown survive classification and require execution evidence", () => {
  const route = "Message pour le studio : reprends le colis chez Paul, apporte-le au studio et fixe deux cadres.";
  assert.deepEqual(actions(route), ["pickup", "delivery", "mount"]);
  const rent = "Installe les tables pliantes louées. Le lendemain, les tables doivent retourner au loueur.";
  assert.deepEqual(actions(rent), ["install", "delivery"]);
  assert.equal(gaps(rent, "Install the folding tables").length, 1);
  assert.deepEqual(gaps(rent, "Install the folding tables", "Return the folding tables to the rental company"), []);
  const event = "Mettre les tables pliantes dans la salle, puis démonter après la foire.";
  assert.equal(gaps(event, "Move the folding tables into position", "Assemble the folding tables").length, 1);
  assert.deepEqual(gaps(event, "Move the folding tables into position", "Dismantle the folding tables"), []);
  assert.deepEqual(gaps(event, "Placer les tables pliantes", "Après le salon, replier les tables pliantes"), []);
  assert.equal(gaps(event, "Placer les tables pliantes", "Inspect the folding tables").length, 1);
});

test("onsite removal is satisfied by carrying the right items to the requested storage", () => {
  const request = "Remove the empty packing crates to the back storage.";
  assert.deepEqual(gaps(request, "Carry the packing crates to the back storage area."), []);
  assert.deepEqual(gaps(request, "Collect the crates and move them to the back storage."), []);
  assert.equal(gaps(request, "Carry the crates from the back storage to the shop floor.").length, 1);
  assert.equal(gaps(request, "Carry the chairs to the back storage area.").length, 1);
  assert.equal(gaps(request, "Discard the empty crates.").length, 1);
});

test("a reference to prior assembly during crate handling cannot cover building the display", () => {
  const request = "Set up a large modular display in the shop, then remove the packing crates to the back storage.";
  const crates = ["Collect the packing crates from the shop floor after the display assembly.", "Carry the packing crates to the back storage area."];
  assert.deepEqual(gaps(request, ...crates), ["Set up a large modular display in the shop"]);
  assert.deepEqual(gaps(request, "Check the assembly instructions", ...crates), ["Set up a large modular display in the shop"]);
  assert.deepEqual(gaps(request, "Assemble and position the display", ...crates), []);
});

test("transport orientation qualifies the existing route and still requires matching instructions", () => {
  const request = "Apporte le rouleau au studio. Transporter à plat dans le véhicule et protéger les extrémités.";
  assert.deepEqual(actions(request), ["delivery"]);
  assert.equal(gaps(request, "Livrer le rouleau au studio.").length, 1);
  assert.equal(gaps(request, "Transporter le rouleau à plat au studio.").length, 1);
  assert.deepEqual(gaps(request, "Transporter le rouleau à plat au studio en protégeant ses extrémités."), []);
  assert.deepEqual(actions(request + " Transporter la chaise au bureau."), ["delivery", "delivery"]);
});
