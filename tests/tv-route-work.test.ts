import assert from "node:assert/strict";
import test from "node:test";
import { planGroundedRouteWork } from "../lib/grounded-route-work";
import { buildJobIntelligence } from "../lib/job-intelligence";
import { verifyPlanCoverage } from "../lib/plan-scope";
import { fallbackAnalysis } from "../lib/planner";
import { augmentWithHouseholdKnowledge } from "../lib/work-ontology";
import { equipmentApproved, equipmentSupplyKey, optionsFor } from "../app/_domain/plan-options";

const request = "Me faut 2 personnes pour reprendre une télé 65 pouces en magasin près de Saint-Léonard puis la livrer à mon 3e à Anjou. Marches étroites, pas d’ascenseur, aucune pose murale. Elle n’a plus sa boîte, louer une caisse rembourrée; j’ai les sangles. Je ne peux pas aider et j’ai pris la fenêtre 13 h à 17 h.";
function plan(source: string, answers: Record<string, string | boolean> = {}) {
  const base = fallbackAnalysis(source);
  return buildJobIntelligence(augmentWithHouseholdKnowledge({ ...base, extractedAnswers: { ...base.extractedAnswers, ...answers } }));
}

test("a large unboxed TV retains its two handlers, both handoffs, access and the customer's window", () => {
  const initial = plan(request);
  const model = initial.intelligence!;
  assert.deepEqual(model.primitives.map(phase => [phase.workAction, phase.minimumCrew]), [["pickup", 2], ["delivery", 2]]);
  assert.deepEqual(model.primitives[1].dependencies, [model.primitives[0].id]);
  assert.deepEqual(verifyPlanCoverage(initial, model.workstreams, model.primitives), []);
  assert.match(initial.tasks[0], /65 pouces.*Saint-Léonard.*debout.*caisse rembourrée/);
  assert.match(initial.tasks[1], /3e à Anjou.*Marches étroites.*pas d’ascenseur/);
  assert.deepEqual(initial.equipment.map(item => item.id), ["vehicle", "straps", "screen_case"]);
  assert.match(model.workstreams[0].completionGate ?? "", /approuver.*location.*13 h à 17 h/);
  assert.equal(initial.customerCanHelp, false);
  assert.deepEqual(initial.routeNodes, []);
  assert.deepEqual(initial.questions.map(q => q.id).sort(), [
    "route_handoff_1_address", "route_handoff_2_address", "tv_pickup_release", "tv_dimensions_weight", "tv_carry_clearance", "schedule",
  ].sort());
  assert.match(initial.questions.find(q => q.id === "schedule")!.label, /date.*13 h à 17 h/);
  assert.match(initial.questions.find(q => q.id === "tv_dimensions_weight")!.label, /poids/);
  const detailedReply = plan(request, { tv_dimensions_weight: "28 kg. Stairway clearance is 105 cm." });
  assert.ok(!detailedReply.questions.some(q => ["tv_dimensions_weight", "tv_carry_clearance"].includes(q.id)));
  assert.equal(initial.questions.find(q => q.id === "tv_carry_clearance")?.taskBlockId, "task_2_transport_handling");
});

test("the TV itinerary uses two confirmed street addresses and retains their order", () => {
  const resolved = plan(request, {
    route_handoff_1_address: "820 Rue Jean-Talon", route_handoff_2_address: "500 Boulevard Yves",
    tv_pickup_release: "Le magasin a autorisé le retrait au quai de chargement.",
    tv_carry_clearance: "Largeur 105 cm, palier vérifié pour la caisse.",
    tv_dimensions_weight: "24 kg", schedule: "Le 15 décembre, 13 h à 17 h.",
  });
  assert.deepEqual(resolved.routeNodes.map(node => node.location), ["820 Rue Jean-Talon", "500 Boulevard Yves"]);
  assert.deepEqual(resolved.intelligence!.primitives.map(phase => phase.locationIndex), [0, 1]);
  assert.deepEqual(resolved.questions, []);
  const options = optionsFor(resolved, {});
  assert.equal(options.length, 3);
  for (const option of options) {
    const straps = option.equipmentRows.find(row => row.id === "straps")!;
    const screenCase = option.equipmentRows.find(row => row.id === "screen_case")!;
    assert.deepEqual([straps.source, straps.cost], ["Customer", 0]);
    assert.equal(screenCase.source, "Rental");
    assert.equal(equipmentApproved(screenCase, {}), false);
  }
  const supplied = optionsFor(resolved, { [equipmentSupplyKey("screen_case")]: true });
  assert.ok(supplied.every(option => option.equipmentRows.some(row => row.id === "screen_case" && row.source === "Customer" && row.cost === 0)));
  const conditional = plan(request.replace("louer une caisse rembourrée", "louer une caisse rembourrée si nécessaire"), resolved.extractedAnswers);
  assert.ok(optionsFor(conditional, {}).some(option => option.equipmentRows.some(row => row.id === "screen_case" && row.source === "Provider")));
});

test("a packaged screen uses its existing box and keeps missing handoff details open", () => {
  const source = "Pick up a 65-inch TV from the store in Anjou and deliver it to my apartment in Laval. It is in its original box. The TV weighs 24 kg. No mounting.";
  const resolved = plan(source);
  assert.deepEqual(resolved.intelligence!.primitives.map(phase => phase.workAction), ["pickup", "delivery"]);
  assert.ok(!resolved.equipment.some(item => item.id === "screen_case"));
  assert.ok(!resolved.questions.some(q => ["tv_dimensions_weight", "delivery_packaging"].includes(q.id)));
  assert.ok(resolved.questions.some(q => q.id === "route_handoff_1_address"));
  const uncertain = plan(source.replace("It is in its original box. ", ""));
  assert.ok(uncertain.questions.some(q => q.id === "delivery_packaging"));
  assert.ok(!uncertain.equipment.some(item => item.id === "screen_case"));
});

test("a transport template cannot swallow a requested installation or a move within one building", () => {
  const base = "Pick up a 65-inch TV from the store and deliver it to my apartment.";
  for (const source of [base + " Mount the TV on the living room wall.", base + " This is within the same building."]) {
    assert.equal(planGroundedRouteWork(fallbackAnalysis(source), {}), undefined);
  }
  assert.equal(planGroundedRouteWork(fallbackAnalysis("Pick up a 24-inch TV from the shop and deliver it home. It is unboxed."), {}), undefined);
});

