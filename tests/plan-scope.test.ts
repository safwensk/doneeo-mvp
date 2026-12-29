import assert from "node:assert/strict";
import test from "node:test";
import { deterministicAudit } from "../lib/deterministic-planning";
import { requestedPlanOutcomes, verifyPlanCoverage } from "../lib/plan-scope";
import { fallbackAnalysis, type JobIntelligence, type TaskPrimitive } from "../lib/planner";
import { isReadyForPlanReview } from "../lib/planning-continuity";

function coverage(request: string, plan: Array<Pick<TaskPrimitive, "label" | "domain" | "workAction" | "itemId" | "locationIndex">>) {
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

test("a typo in the pickup request preserves apartment delivery and later assembly", () => {
  const request = "I want somone to pick up a dining table from a furniture store and bring it to my appartment, then assemble it.";
  const pickup = { label: "Collect the dining table", domain: "transport_handling", workAction: "pickup", itemId: "dining_table", locationIndex: 0 } as const;
  const delivery = { label: "Unload and place the dining table", domain: "transport_handling", workAction: "delivery", itemId: "dining_table", locationIndex: 1 } as const;
  const assembly = { label: "Assemble the dining table", domain: "furniture_assembly", itemId: "dining_table", locationIndex: 1 } as const;
  const outcomes = requestedPlanOutcomes(request);

  assert.deepEqual(outcomes.map(({ action, itemIds }) => [action, itemIds]), [
    ["pickup", ["dining_table"]], ["delivery", ["dining_table"]], ["assemble", ["dining_table"]],
  ]);
  assert.equal(outcomes[1].clause, "bring it to my appartment");
  assert.deepEqual(coverage(request, [pickup, delivery, assembly]), []);
  assert.ok(coverage(request, [pickup, assembly]).length > 0);
  assert.ok(coverage(request, [pickup, { ...delivery, locationIndex: 0 }, assembly]).length > 0);
});

test("yard handling does not cover transport to the authorized disposal site", () => {
  const request = "Il faut sortir les sacs de jardin et empiler les branches, puis tout transporter au lieu de dépôt autorisé.";
  assert.deepEqual(requestedPlanOutcomes(request).map(outcome => outcome.action), ["move", "move", "delivery"]);
  assert.deepEqual(coverage(request, [
    { label: "Carry the filled garden bags", domain: "transport_handling" },
    { label: "Stack the cut branches", domain: "yard_garden" },
  ]), ["tout transporter au lieu de dépôt autorisé"]);
});

test("garden trimming, an on-site box move and trash set-out have separate execution steps", () => {
  const request = "I want some one to trim my garden and move my boxes to my grage and then move out the trash.";
  const answers = {
    service_address: "302 Rue Atlas, Montréal", schedule: "Saturday at 9:00 AM",
    yard_size: "A small garden", yard_condition: "Ground-level shrubs", yard_equipment: "No tools available",
    yard_disposal: "Leave the bagged clippings onsite", box_details: "5 boxes", heaviest_box: "27 kg", handling_access: "The path to the garage has no stairs.",
    trash_amount: "2 bags", trash_destination: "The trash bin in the driveway", hidden_hazards: "No",
  };
  const result = deterministicAudit(fallbackAnalysis(request), "offline", answers, []);
  const [garden, boxes, trash] = result.intelligence!.workstreams;
  assert.equal(isReadyForPlanReview(result), true);
  assert.match(garden.title, /trim.+clippings/i);
  assert.match(result.intelligence!.primitives.find(phase => phase.id === boxes.phaseIds[0])?.label ?? "", /5 boxes to the garage/i);
  assert.equal(boxes.minimumCrew, 2);
  assert.match(trash.title, /trash.+collection point/i);
  assert.notEqual(boxes.phaseIds[0], trash.phaseIds[0]);
  assert.equal(result.routeNodes.length, 0);
  assert.ok(!result.executionSteps.some(step => /mow|deliver/i.test(step)));
  const hazardous = deterministicAudit(fallbackAnalysis(request), "offline", { ...answers, hidden_hazards: "Yes" }, []);
  assert.equal(isReadyForPlanReview(hazardous), false);
  const elevated = deterministicAudit(fallbackAnalysis(request), "offline", { ...answers, yard_condition: "The hedge requires a ladder" }, []);
  assert.equal(isReadyForPlanReview(elevated), false);
  const offsite = deterministicAudit(fallbackAnalysis(request), "offline", { ...answers, trash_destination: "The bags go to the landfill" }, []);
  assert.equal(isReadyForPlanReview(offsite), false);
});

test("another carrying step cannot cover taking out the household trash", () => {
  const request = "Trim my garden, carry the boxes to the garage, then take out the trash.";
  assert.deepEqual(coverage(request, [
    { label: "Trim the garden" },
    { label: "Carry the boxes to the garage" },
    { label: "Carry the confirmed items" },
  ]), ["take out the trash"]);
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

test("set-out, return and the requested collection schedule check require separate evidence", () => {
  const request = "Chaque jeudi, besoin que quelqu’un mette les bacs de recyclage au bord du trottoir, puis les ramène selon l’heure de collecte. Le jour de Noël, vérifier l’horaire de collecte.";
  const setOut = { label: "Move the recycling bins to the curb", domain: "transport_handling", itemId: "curbside_bins" };
  const back = { ...setOut, label: "Return the recycling bins to storage after collection" };
  const check = { label: "Check the municipal collection schedule for the holiday", domain: "organization" };
  assert.deepEqual(requestedPlanOutcomes(request).map(outcome => outcome.binLeg ?? outcome.action), ["set_out", "return", "inspect"]);
  assert.deepEqual(coverage(request, [check, setOut, back]), []);
  assert.equal(coverage(request, [check, back, setOut]).length, 1);
  assert.equal(coverage(request, [setOut, setOut, { label: "Check the gate" }]).length, 2);
});
