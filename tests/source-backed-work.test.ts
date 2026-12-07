import assert from "node:assert/strict";
import test from "node:test";
import { householdItemScope, recognizeHouseholdItems } from "../lib/household-catalog";
import { buildJobIntelligence } from "../lib/job-intelligence";
import { requestedPlanOutcomes } from "../lib/plan-scope";
import { enforceSafety, fallbackAnalysis } from "../lib/planner";
import { applyDoneeoRulesGate } from "../lib/rules-gate";
import { verifyArchitectTaskClauses } from "../lib/source-backed-work";
import { augmentWithHouseholdKnowledge } from "../lib/work-ontology";

const plan = (request: string) => buildJobIntelligence(applyDoneeoRulesGate(enforceSafety(augmentWithHouseholdKnowledge(fallbackAnalysis(request)))));

test("reject a proposed split with another job, a negation or a load that needs a handling assessment", () => {
  const source = "Move sealed boxes from reception into the storage room and sort them by the existing labels. About 8 light boxes per visit.";
  const tasks = ["Move sealed boxes from reception into the storage room", "sort them by the existing labels"];
  assert.equal(verifyArchitectTaskClauses(source, undefined, tasks, undefined)?.length, 2);
  for (const text of [source + " Also repair the outlet.", "Do not " + source, source.replace("light", "heavy"), source.replace("storage room", "other warehouse")]) {
    assert.equal(verifyArchitectTaskClauses(text, undefined, tasks, undefined), undefined);
  }
  assert.equal(verifyArchitectTaskClauses(source, undefined, ["Move the boxes to a different office", tasks[1]], undefined), undefined);
});

test("a pressure washer and a shed destination are distinct from appliance installation or garden work", () => {
  const request = "Carry two patio planters to the shed before washing the front walkway. Bring a rented pressure washer. Then put the long outdoor bench in the garage.";
  const result = plan(request);
  assert.ok(!result.intelligence!.workstreams.some(s => ["appliance_installation", "yard_garden"].includes(s.domain)));
  assert.doesNotMatch(result.executionSteps.join(" "), /install|soil|washing machine/i);
  assert.equal(result.planConfirmed, false);
  assert.ok(recognizeHouseholdItems("Move the shed and install the laundry washer").some(item => item.id === "washing_machine"));
  assert.match(householdItemScope("Repair the garden shed"), /garden shed/);
});

test("a desk job preserves the two desks, the tray, the final placement and purchase approval", () => {
  const request = "At my Rosemont place, take apart a cramped desk, assemble my new standing desk, and then hang the cable tray. I own a cordless drill, can approve anchors if needed, and want the old desk pieces stacked flat next to the recycling room.";
  const result = plan(request);
  assert.deepEqual(result.executionSteps.map(step => step.split(" ")[0]), ["Disassemble", "Assemble", "Mount", "Stack"]);
  assert.match(result.executionSteps[2], /approval before buying/);
  assert.match(result.executionSteps[3], /flat next to the recycling room/);
  assert.equal(result.intelligence!.workstreams[2].qualification, "skilled_executor");
  assert.equal(result.intelligence!.resources.find(r => r.id === "drill")?.status, "customer_confirmed");
  assert.equal(result.routeNodes.length, 0);
  assert.ok(result.questions.some(q => /where should the cable tray attach/i.test(q.label)));
  assert.ok(!requestedPlanOutcomes("Si les crochets manquent, donne-moi le prix avant d'acheter.").some(o => o.action === "dispose"));
});

test("available utilities and a delivery cutoff on a cleaning visit are site facts", () => {
  const result = plan("Our building wants three monthly cleaning visits for the heated indoor loading bay, Wednesdays after the last delivery at 4 p.m. Rent a pressure washer if the worker doesn't have one. Water and a floor drain are available, and the bay must reopen before 7 p.m.");
  assert.deepEqual(result.intelligence!.workstreams.map(s => s.domain), ["cleaning"]);
  assert.match(result.executionSteps.join(" "), /clean the loading bay with a surface-compatible pressure washer/i);
  assert.ok(result.intelligence!.workstreams[0].resourceIds.includes("pressure_washer"));
  assert.equal(result.intelligence!.resources.find(r => r.id === "pressure_washer")?.status, "executor_to_verify");
  assert.equal(result.recurrence.cadence?.visitCount, 3);
  assert.ok(plan("Clean the loading bay, then repair the floor drain.").intelligence!.workstreams.some(s => s.domain === "plumbing"));
});
