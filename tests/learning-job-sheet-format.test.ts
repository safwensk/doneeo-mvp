import assert from "node:assert/strict";
import test from "node:test";
import { JobSheetInputError, readJobSheets } from "../lib/learning-job-sheets";

function complexSheet() {
  return {
    version: 2, jobs: [{
      id: "complex-example", title: "Deliver a dishwasher and move boxes",
      request: "Collect a dishwasher, install it using the existing connections and then carry the boxes to the garage.",
      confirmed: true,
      tasks: [
        { action: "pickup", description: "Collect the dishwasher from the retailer's pickup desk." },
        { action: "install", description: "Install and test the dishwasher at the destination.", qualification: "licensed_professional" },
        { action: "move", description: "Carry boxes to the garage after installing the dishwasher.", minimumCrew: 1 },
      ],
      followUps: [
        { question: "Where does the pickup start?", answer: "The retailer's pickup desk.", key: "pickup_address", task: 1 },
        { question: "Is the appliance ready to collect?", answer: true, key: "retailer_pickup_status", task: 1 },
        { question: "Do you need a proof of release?", answer: "A pickup slip is available.", key: "retailer_release_details", task: 1 },
        { question: "Which floor is the apartment on?", answer: "Third floor.", key: "stop_2_floor", task: 2 },
        { question: "Is there an elevator?", answer: true, key: "stop_2_elevator", task: 2 },
        { question: "Are the dishwasher connections already in place?", answer: true, key: "dishwasher_connection_scope", task: 2 },
        { question: "Is there an old dishwasher to remove?", answer: false, key: "old_dishwasher", task: 2 },
        { question: "Do you have the appliance kit?", answer: false, key: "dishwasher_parts", task: 2 },
        { question: "How many boxes need to move?", answer: "Ten light boxes.", task: 3 },
        { question: "Are stairs needed for the boxes?", answer: "No stairs on the service route.", task: 3 },
        { question: "Can you assist with the boxes?", answer: false, key: "customer_help", task: 3 },
        { question: "When can the team arrive?", answer: "Morning window.", key: "schedule" },
      ],
      matching: {
        customerHelps: false,
        assignments: [
          { type: "helper", count: 2, tasks: [1, 3], skill: "Appliance handling" },
          { type: "professional", count: 1, tasks: [2], skill: "Licensed appliance installer" },
        ],
      },
      equipmentPlan: [
        { name: "Appliance dolly", source: "rental", approval: "required", quantity: 1, task: 1 },
        { name: "Connection kit", source: "purchase", approval: "required", task: 2 },
      ],
      route: [
        { label: "Tool rental counter", type: "rental_pickup", task: 1 },
        { label: "Retailer pickup desk", type: "pickup", task: 1 },
        { label: "Apartment", type: "service", access: "Use the service elevator.", task: 2 },
        { label: "Garage", type: "dropoff", task: 3 },
        { label: "Tool rental counter", type: "rental_return", task: 1 },
      ],
      plan: {
        durationMinutes: 210,
        steps: [
          { task: 1, instruction: "Collect the dolly and verify the retailer release." },
          { task: 1, instruction: "Deliver the appliance to the apartment.", after: [1] },
          { task: 2, instruction: "Connect the appliance and run the checks.", after: [2] },
          { task: 3, instruction: "Carry the boxes to the garage.", after: [3] },
        ],
        success: "Dishwasher test passes and all boxes are in the garage.",
      },
    }],
  };
}

test("full sheets preserve ordered intake, worker assignments, resource decisions, route and dependent plan", () => {
  const input = complexSheet();
  const [sheet] = readJobSheets(input);
  assert.deepEqual(sheet.followUps, input.jobs[0].followUps);
  assert.deepEqual(sheet.matching, input.jobs[0].matching);
  assert.deepEqual(sheet.equipmentPlan, input.jobs[0].equipmentPlan);
  assert.deepEqual(sheet.route, input.jobs[0].route);
  assert.deepEqual(sheet.plan, input.jobs[0].plan);
  assert.equal(sheet.followUps?.length, 12);
});

test("structured sheets check their references, privacy and confirmation status", () => {
  const input = complexSheet();
  input.jobs[0].plan.steps[0].after = [2];
  assert.throws(() => readJobSheets(input), JobSheetInputError);
  delete input.jobs[0].plan.steps[0].after;
  input.jobs[0].route[1].task = 4;
  assert.throws(() => readJobSheets(input), JobSheetInputError);
  input.jobs[0].route[1].task = 1;
  input.jobs[0].followUps[0].answer = "Send to example@example.test.";
  assert.throws(() => readJobSheets(input), JobSheetInputError);
  input.jobs[0].followUps[0].answer = "The retailer's pickup desk.";
  input.jobs[0].confirmed = false;
  assert.throws(() => readJobSheets(input), JobSheetInputError);
  assert.equal(readJobSheets(input, "simulation")[0].confirmed, false);
});
