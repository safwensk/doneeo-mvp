import test from "node:test";
import assert from "node:assert/strict";
import { photoFollowUpFor, proposeJobPhoto } from "../customer-app/frontend/src/github/lib/photo-follow-up";
import type { PlannerQuestion } from "../customer-app/frontend/src/github/lib/planner";

const couchRequest = {
  title: "Move a couch",
  sourceText: "I need someone to pick up a couch I bought on Marketplace and bring it to my apartment.",
  taskBlocks: [
    { id: "pickup", title: "Pick up the couch", sequence: 1, workstreamIds: [] },
    { id: "delivery", title: "Deliver the couch", sequence: 2, workstreamIds: [] },
  ],
  extractedAnswers: {},
};

test("asks for a carrying-path photo only on the matching access question", () => {
  assert.equal(proposeJobPhoto(couchRequest, {
    id: "stop_1_address", taskBlockId: "pickup", label: "Pickup · What is the seller’s exact pickup address?", type: "text",
  }), null);
  assert.equal(proposeJobPhoto(couchRequest, {
    id: "sofa_details", taskBlockId: "pickup", label: "How large and heavy is the couch?", type: "text",
    help: "Give its approximate length, depth, height and weight if known. Mention removable legs or sections that come apart.",
  }), null);
  const pickupPhoto = proposeJobPhoto(couchRequest, {
    id: "stop_1_access", taskBlockId: "pickup", label: "Pickup · What is the path from the couch to the vehicle?", type: "text",
  });
  assert.equal(pickupPhoto?.questionId, "stop_1_access");
  assert.equal(pickupPhoto?.taskId, "pickup");
  assert.equal(pickupPhoto?.label, "Add a photo of the pickup carrying path");
  const deliveryPhoto = proposeJobPhoto(couchRequest, {
    id: "stop_2_access", taskBlockId: "delivery", label: "Delivery · What is the path from the vehicle to the couch’s final room?", type: "text",
  });
  assert.equal(deliveryPhoto?.questionId, "stop_2_access");
  assert.equal(deliveryPhoto?.taskId, "delivery");
  assert.equal(deliveryPhoto?.label, "Add a photo of the delivery carrying path");
});

test("skips schedule and plan review even when the job contains visual work", () => {
  const schedule: PlannerQuestion = { id: "schedule", label: "What day should the work happen?", type: "text" };
  for (const sourceText of [
    "Move my sofa to the basement.",
    "Install my new dishwasher in the current opening.",
    "Mount a shelf on the wall in my garage.",
    "Repair the damaged countertop in my kitchen.",
  ]) {
    const analysis = { title: "My request", sourceText, extractedAnswers: {} };
    assert.equal(proposeJobPhoto(analysis, schedule), null, sourceText);
    assert.equal(proposeJobPhoto(analysis, undefined), null, sourceText);
  }
});

test("retains targeted appliance, mounting and damage prompts for the active question", () => {
  const cases: Array<[string, PlannerQuestion, string]> = [
    ["Install my new dishwasher", { id: "dishwasher_model", label: "What is the model number?", type: "text" }, "appliance model label"],
    ["Install my new dishwasher", { id: "dishwasher_connection", label: "Are the water and drain connections visible?", type: "text" }, "appliance hookup"],
    ["Mount a shelf", { id: "wall_type", label: "What is the mounting surface?", type: "choice" }, "mounting area"],
    ["Repair my countertop", { id: "surface_condition", label: "Where are the cracks?", type: "text" }, "affected area"],
  ];
  for (const [sourceText, question, label] of cases) {
    const photo = proposeJobPhoto({ title: sourceText, sourceText, extractedAnswers: {} }, question);
    assert.ok(photo);
    assert.ok(photo.label.includes(label));
    assert.equal(photo.questionId, question.id);
  }
});

test("ignores answered visual details and questions that need a written fact", () => {
  assert.equal(proposeJobPhoto({
    title: "Mount a shelf",
    sourceText: "Mount my shelf on the concrete wall.",
    extractedAnswers: { wall_type: "Concrete or brick" },
  }, { id: "wall_type", label: "What is the mounting surface?", type: "choice" }), null);
  assert.equal(photoFollowUpFor({ id: "stop_2_floor", label: "Which floor is the delivery on?", help: "Enter a floor number." }), null);
  assert.equal(photoFollowUpFor({ id: "pickup_address", label: "What is the pickup address?" }), null);
});
