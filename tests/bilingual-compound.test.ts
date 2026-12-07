import assert from "node:assert/strict";
import test from "node:test";
import { fallbackAnalysis, enforceSafety } from "../lib/planner";
import { augmentWithHouseholdKnowledge } from "../lib/work-ontology";
import { applyDoneeoRulesGate } from "../lib/rules-gate";
import { applyCustomerAnswers, buildJobIntelligence } from "../lib/job-intelligence";

const apartment = "200 Rue Exemple, Saint-Léonard";

function plan(request: string, answers: Record<string, string | boolean> = {}) {
  const draft = fallbackAnalysis(request);
  const refreshed = enforceSafety({ ...draft, extractedAnswers: { ...draft.extractedAnswers, ...answers } });
  return buildJobIntelligence(applyDoneeoRulesGate(enforceSafety(applyCustomerAnswers(augmentWithHouseholdKnowledge(refreshed), answers))));
}

test("Québécois sofa and TV intake keeps the customer-assisted move and the fragile delivery separate", () => {
  const request = "J'ai besoin d'un coup de main pour bouger mon sofa du salon au bureau à Anjou. Je peux tenir l'autre bout, on reste sur le même étage. Après ça faut ramasser une télé 55 pouces chez un vendeur à Anjou pis la livrer à Sherbrooke, elle a pu sa boîte. Compare une personne qui peut faire les deux avec un transporteur séparé si ça revient moins cher.";
  const result = plan(request);
  assert.equal(result.sourceText, request);
  assert.deepEqual(result.tasks, ["Move the sofa from the living room to the office", "Pick up the TV in Anjou", "Deliver the TV to Sherbrooke"]);
  assert.deepEqual(result.routeNodes.map(node => node.location), ["Anjou", "Sherbrooke"]);
  assert.equal(result.extractedAnswers.customer_help__onsite_handling, true);
  assert.equal(result.extractedAnswers.delivery_packaging, false);
  assert.equal(result.extractedAnswers.delivery_item_size, "55 inch");
  assert.ok(result.questions.some(question => question.id === "pickup_address" && question.taskBlockId === "item_delivery"));
  assert.ok(result.questions.some(question => question.id === "delivery_address" && question.taskBlockId === "item_delivery"));
  assert.ok(!result.questions.some(question => question.id === "delivery_packaging"));
  assert.ok(result.equipment.some(item => item.id === "screen_case"));
  const complete = plan(request, {
    onsite_address: "100 Rue Exemple, Anjou",
    pickup_address: "220 Rue Exemple, Anjou",
    delivery_address: "300 Rue Exemple, Sherbrooke",
    handling_access: "Clear path on one level, no stairs",
    handling_size_weight: "23 kg",
    delivery_item_size: "55 inch, 19 kg",
    delivery_pickup_access: "Clear level path with a loading space",
    delivery_dropoff_access: "Clear level path from the van",
    schedule: "Saturday at 10:00 AM",
  });
  const [local, pickup, delivery] = complete.intelligence!.workstreams;
  assert.equal(local.customerContribution?.paidCrew, 1);
  assert.equal(pickup.minimumCrew, 2);
  assert.equal(delivery.minimumCrew, 2);
  assert.deepEqual(complete.routeNodes.map(node => node.location), ["220 Rue Exemple, Anjou", "300 Rue Exemple, Sherbrooke"]);
});

test("mixed-language dishwasher and boxes stay ordered and do not repeat known building facts", () => {
  const request = "salut je veux quelqun pour pickup dishwasher du Costco à Anjou et l'apporter dans mon appart à Saint-Léonard au 2e sans ascenseur. Faut débrancher l'ancien pis installer tester le nouveau. Si le kit de raccord manque, dis-moi le prix avant de l'acheter. Après, descendre mes 10 boîtes au garage du sous-sol. Je peux pas porter.";
  const preview = plan(request);
  assert.equal(preview.sourceText, request);
  assert.deepEqual(preview.routeNodes.map(node => node.location), ["Costco Anjou"]);
  assert.equal(preview.extractedAnswers.old_dishwasher, true);
  assert.equal(preview.extractedAnswers.stop_2_floor, "2nd floor");
  assert.equal(preview.extractedAnswers.stop_2_elevator, false);
  assert.ok(!preview.questions.some(question => ["pickup_address", "old_dishwasher", "stop_2_floor", "stop_2_elevator"].includes(question.id)));
  assert.ok(preview.questions.some(question => question.id === "old_dishwasher_removal"));
  assert.ok(preview.questions.some(question => question.id === "handling_origin" && question.taskBlockId === "onsite_boxes"));
  const resolved = plan(request, { service_address: apartment, handling_origin: "apartment" });
  assert.deepEqual(resolved.routeNodes.map(node => node.location), ["Costco Anjou", apartment]);
  assert.match(resolved.tasks[2], /install.*test.*disconnecting the existing dishwasher/i);
  assert.equal(resolved.tasks[3], "Carry 10 boxes from the apartment to the basement garage");
  assert.ok(resolved.intelligence?.primitives.some(phase => phase.id === "disconnect_old_appliance"));
  const boxMove = resolved.intelligence?.workstreams.find(stream => stream.phaseIds.includes("onsite_box_move"));
  assert.ok(boxMove);
  assert.equal(boxMove.customerContribution, undefined);
  assert.ok(!boxMove.resourceIds.includes("vehicle"));
});

test("TV intake asks for the missing measurement and keeps measurements stated in the request", () => {
  const first = "Move the sofa from the living room to the office, then pick up the TV in Anjou and deliver it to Sherbrooke.";
  const weightOnly = plan(first, { delivery_item_size: "14.5 kg" });
  assert.ok(weightOnly.questions.some(question => question.id === "delivery_screen_size"));
  assert.ok(!weightOnly.questions.some(question => ["delivery_item_size", "delivery_item_weight"].includes(question.id)));

  const both = plan(first.replace("the TV", "the 40-inch TV") + " The TV weighs 14.5 kg and is in its original box.");
  assert.equal(both.extractedAnswers.delivery_item_size, "40 inch");
  assert.equal(both.extractedAnswers.delivery_item_weight, "14.5 kg");
  assert.equal(both.extractedAnswers.delivery_packaging, true);
  assert.equal(both.routeNodes.at(-1)?.location, "Sherbrooke");
  assert.ok(!both.questions.some(question => ["delivery_item_size", "delivery_item_weight", "delivery_screen_size", "delivery_packaging"].includes(question.id)));
});
