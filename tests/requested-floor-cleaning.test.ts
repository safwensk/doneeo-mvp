import assert from "node:assert/strict";
import test from "node:test";
import { buildJobIntelligence } from "../lib/job-intelligence";
import { enforceSafety, fallbackAnalysis } from "../lib/planner";
import { verifyPlanCoverage } from "../lib/plan-scope";
import { applyDoneeoRulesGate } from "../lib/rules-gate";
import { augmentWithHouseholdKnowledge } from "../lib/work-ontology";

function plan(request: string) {
  return buildJobIntelligence(applyDoneeoRulesGate(enforceSafety(augmentWithHouseholdKnowledge(fallbackAnalysis(request)))));
}

test("the audited living-room job keeps both requested methods on their shared surface", () => {
  const request = "For a one-off clean, vacuum and mop the living room floor. It's one room of sealed hardwood; use my vacuum and fragrance-free cleaner. I'll be home.";
  const result = plan(request);
  const model = result.intelligence!;
  const phases = model.primitives.filter(phase => phase.id.startsWith("clean_floor_"));
  assert.deepEqual(phases.map(phase => phase.label), ["Vacuum the living room floor", "Mop the living room floor"]);
  assert.ok(phases.every(phase => model.workstreams.some(stream => stream.phaseIds.includes(phase.id))));
  assert.match(result.executionSteps[0], /check the cleaner label.+sealed hardwood.+get approval before mopping/i);
  assert.deepEqual(verifyPlanCoverage(result, model.workstreams, model.primitives), []);
  assert.deepEqual(verifyPlanCoverage(result, model.workstreams, model.primitives.filter(phase => phase.id !== phases[1].id)), ["mop the living room floor"]);
  assert.doesNotMatch(result.executionSteps.join(" "), /bedroom/i);
});

test("exclude declined floor work and avoid adding a full room clean for a floor-only request", () => {
  const result = plan("Mop the kitchen floor. Do not vacuum the bedroom floor. Use my cleaner and mop.");
  assert.deepEqual(result.executionSteps.filter(step => /^(?:mop|vacuum)|bedroom|kitchen/i.test(step)), ["Mop the kitchen floor"]);
});

test("cleaning a counted home retains its actual room counts", () => {
  const result = plan("Clean my three-bedroom house with two bathrooms and a kitchen every Friday. I have a vacuum.");
  assert.ok(result.executionSteps.includes("Clean 3 bedrooms"));
  assert.ok(result.executionSteps.includes("Clean and sanitize 2 bathrooms"));
  assert.ok(result.executionSteps.includes("Clean kitchen surfaces and floors"));
  assert.doesNotMatch(result.executionSteps.join(" "), /vacuum the/i);
});
