import assert from "node:assert/strict";
import test from "node:test";
import { requestedPlanOutcomes, verifyPlanCoverage } from "../lib/plan-scope";
import { fallbackAnalysis, type JobIntelligence, type TaskPrimitive } from "../lib/planner";

function coverage(request: string, plan: Array<Pick<TaskPrimitive, "label" | "domain" | "workAction" | "itemId">>) {
  const primitives: TaskPrimitive[] = plan.map((phase, index) => ({
    ...phase, id: `phase_${index}`, quantity: 1, unitMinutes: 30, personMinutes: 30, parallelizable: false, dependencies: [],
  }));
  const workstreams: JobIntelligence["workstreams"] = primitives.map((phase, index) => ({
    id: `stream_${index}`, sequence: index + 1, title: phase.label, domain: phase.domain ?? "general_maintenance",
    qualification: "general_helper", phaseIds: [phase.id], resourceIds: [], minimumCrew: 1, recommendedCrew: 1,
    likelyMinutes: 30, rangeLow: 25, rangeHigh: 40, completionGate: "Confirm the task.", serviceGroup: "in_home",
    assignedRole: "Executor", handoffRequired: false,
  }));
  return verifyPlanCoverage({ ...fallbackAnalysis(request), sourceText: request }, workstreams, primitives);
}

test("Québec wording and a French object pronoun retain both TV legs after an on-site move", () => {
  const request = "J'ai besoin d'un coup de main pour bouger mon sofa du salon au bureau à Anjou. Je peux tenir l'autre bout. Après ça faut ramasser une télé chez un vendeur à Anjou pis la livrer à Sherbrooke, elle a pu sa boîte. Compare les équipes.";
  assert.deepEqual(requestedPlanOutcomes(request).map(outcome => [outcome.action, outcome.itemIds]), [
    ["move", ["sofa"]], ["pickup", ["television"]], ["delivery", ["television"]],
  ]);
  const sofa = { label: "Move the sofa to the office", domain: "transport_handling", itemId: "sofa" };
  assert.deepEqual(coverage(request, [sofa]), ["faut ramasser une télé chez un vendeur à Anjou", "la livrer à Sherbrooke, elle a pu sa boîte"]);
  assert.deepEqual(coverage(request, [sofa,
    { label: "Pick up the TV in Anjou", domain: "transport_handling", workAction: "pickup", itemId: "television" },
    { label: "Deliver the TV in Sherbrooke", domain: "transport_handling", workAction: "delivery", itemId: "television" },
  ]), []);
});

test("a refrigerator delivery phase cannot cover disconnecting a dishwasher or carrying boxes", () => {
  const request = "Ramasse le lave-vaisselle chez Costco et l'apporter dans mon appart. Faut débrancher l'ancien pis installer tester le nouveau. Après, descendre mes 10 boîtes au garage.";
  const missing = coverage(request, [
    { label: "Pick up the dishwasher at Costco", domain: "transport_handling", workAction: "pickup", itemId: "dishwasher" },
    { label: "Deliver the refrigerator", domain: "transport_handling", workAction: "delivery", itemId: "refrigerator" },
    { label: "Connect and test the dishwasher", domain: "appliance_installation", workAction: "installation", itemId: "dishwasher" },
  ]);
  assert.deepEqual(missing, ["l'apporter dans mon appart", "Faut débrancher l'ancien", "descendre mes 10 boîtes au garage"]);
});

test("a generic assessment cannot cover a compound request even when the tasks echo the original", () => {
  const request = "Dans Villeray, ma mère veut que quelqu'un aille chercher ses courses déjà réglées, l'aide à ranger les provisions, et fasse le ménage léger de l'entrée. Son chat ne doit pas sortir.";
  assert.deepEqual(requestedPlanOutcomes(request).map(outcome => outcome.action), ["pickup", "organize", "clean"]);
  assert.equal(coverage(request, [
    { label: "Assess and complete confirmed household task", domain: "general_maintenance" },
  ]).length, 3);
});

test("explicitly sequential tasks need distinct evidence and preserve plan order", () => {
  const request = "Clean the kitchen, then assemble the shelf. No electrical work. If it rains, don't paint the porch.";
  const clean = { label: "Clean the kitchen", domain: "cleaning" };
  const assembly = { label: "Assemble the shelf", domain: "furniture_assembly", itemId: "shelf" };
  assert.deepEqual(coverage(request, [clean, assembly]), []);
  assert.deepEqual(coverage(request, [assembly, clean]), ["assemble the shelf"]);

  const pickups = "Pick up the TV at the first shop, then pick up another TV at the second shop.";
  const tv = { label: "Pick up the TV", domain: "transport_handling", workAction: "pickup" as const, itemId: "television" };
  assert.deepEqual(coverage(pickups, [tv]), ["pick up another TV at the second shop"]);
  assert.deepEqual(coverage(pickups, [tv, tv]), []);
});

test("a French paid-crew request cannot turn store pickup and delivery into an indoor move", () => {
  const request = "Me faut deux personnes pour reprendre une télé 65 pouces en magasin puis la livrer au 3e à Anjou.";
  assert.deepEqual(requestedPlanOutcomes(request).map(outcome => outcome.action), ["pickup", "delivery"]);
  assert.equal(coverage(request, [{ label: "Move and position the confirmed items within the property", domain: "transport_handling" }]).length, 2);
});

test("yard handling does not cover transport to the authorized disposal site", () => {
  const request = "Il faut sortir les sacs de jardin et empiler les branches, puis tout transporter au lieu de dépôt autorisé.";
  assert.deepEqual(requestedPlanOutcomes(request).map(outcome => outcome.action), ["move", "move", "delivery"]);
  assert.deepEqual(coverage(request, [
    { label: "Carry the filled garden bags", domain: "transport_handling" },
    { label: "Stack the cut branches", domain: "yard_garden" },
  ]), ["tout transporter au lieu de dépôt autorisé"]);
});

test("handling a vacuum does not cover carrying donation bags", () => {
  const request = "Sort the garage clutter, carry the donation bags to the car, and then vacuum the garage floor.";
  const sort = { label: "Sort clutter into keep and donate piles" };
  const clean = { label: "Vacuum the garage floor" };
  assert.deepEqual(coverage(request, [sort, { label: "Move the vacuum cleaner", itemId: "vacuum" }, clean]), [
    "carry the donation bags to the car",
  ]);
  assert.deepEqual(coverage(request, [sort, { label: "Carry the donation bags to the car" }, clean]), []);
});

test("a recurring visit preserves sorting separately from moving the boxes", () => {
  const request = "Our community centre needs four monthly Thursday visits to move the boxes into storage and sort them by their labels.";
  const move = { label: "Move the boxes to the storage room" };
  assert.deepEqual(coverage(request, [move]), ["sort them by their labels"]);
  assert.deepEqual(coverage(request, [move, { label: "Sort the boxes by their labels" }]), []);
});
