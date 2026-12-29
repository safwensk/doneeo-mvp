import assert from "node:assert/strict";
import test from "node:test";
import { mixedItemHandoffs, requestedPlanOutcomes, verifyPlanCoverage } from "../lib/plan-scope";
import { fallbackAnalysis, type JobIntelligence, type TaskPrimitive } from "../lib/planner";

const request = "i need somone  to pickup  sofa that i baught from market place and bring ot to my appartment , then i have fridge i need to take it to my other appartment";
const first = "Pick up the sofa and bring it to my apartment, then ";
const expected = [["pickup", "sofa"], ["delivery", "sofa"], ["pickup", "refrigerator"], ["delivery", "refrigerator"]];
const legs = (source: string) => requestedPlanOutcomes(source).map(o => [o.action, ...o.itemIds]);

test("a second item before the transport verb starts a new pair of handoffs", () => {
  for (const source of [
    request, first + "take the fridge to another condo.",
    first + "I have a frige that I need to bring to my other apartment.",
    first + "pick up the fridge and take it to my other apartment.",
    "Ramasser un divan et le livrer à mon appartement, puis j'ai un frigo à transporter à mon autre appartement.",
    "Récupérer le canapé et l'apporter à mon condo. Ensuite, prendre le réfrigérateur et le livrer à mon autre condo.",
  ]) {
    assert.deepEqual(legs(source), expected, source);
    assert.equal(mixedItemHandoffs(requestedPlanOutcomes(source)), true);
  }
  assert.deepEqual(legs("Pick up a fridge and bring it to my home, then take a sofa to my other apartment."),
    [...expected.slice(2), ...expected.slice(0, 2)]);
  assert.equal(requestedPlanOutcomes(request)[1].clause, "bring ot to my appartment");
});

test("ownership, negation and on-site moves cannot imply a second trip", () => {
  for (const text of ["I have a fridge already.", "do not take my fridge to my other apartment.",
    "I have a fridge that I do not need moved to my other address.",
    "move the fridge to the other room.", "take the fridge to another apartment in the same building."]) {
    assert.equal(mixedItemHandoffs(requestedPlanOutcomes(first + text)), false, text);
  }
});

const route: TaskPrimitive[] = expected.map(([workAction, itemId], i) => ({
  id: "phase_" + i, label: workAction + " " + itemId,
  workAction: workAction as "pickup" | "delivery", itemId, locationIndex: [0,1,1,2][i],
  quantity: 1, unitMinutes: 20, personMinutes: 40, parallelizable: false, dependencies: [],
}));
function missing(phases: TaskPrimitive[], count = 3) {
  const streams: JobIntelligence["workstreams"] = phases.map((p, i) => ({
    id: "stream_" + i, sequence: i + 1, title: "Move the sofa and refrigerator", domain:"transport_handling",
    qualification:"skilled_executor", phaseIds:[p.id], resourceIds:[], minimumCrew:2, recommendedCrew:2,
    likelyMinutes:20, rangeLow:15, rangeHigh:30, completionGate:"Confirm receipt", serviceGroup:"transport",
    assignedRole:"Driver", handoffRequired:false,
  }));
  const routeNodes = Array.from({ length: count }, (_, i) => ({location:"Stop " + i, actions:[]}));
  return verifyPlanCoverage({...fallbackAnalysis(request), routeNodes}, streams, phases);
}

test("coverage checks shared and separate handoffs, action order, load identity and stops", () => {
  assert.deepEqual(missing(route), []);
  assert.deepEqual(missing(route.map((p,i) => ({...p, locationIndex:i})),4), []);
  for (const index of [0,1,2,3]) {
    assert.ok(missing(route.filter((_,i) => i !== index)).length);
    assert.ok(missing(route.map((p,i) => i === index ? {...p, itemId: undefined} : p)).length);
    assert.ok(missing(route.map((p,i) => i === index ? {...p, workAction: undefined} : p)).length);
    assert.ok(missing(route.map((p,i) => i === index ? {...p, locationIndex: undefined} : p)).length);
  }
  assert.ok(missing([route[0], route[2], route[1], route[3]]).length);
  assert.ok(missing([route[0], route[1], route[2], {...route[3], locationIndex:1}]).length);
  assert.ok(missing([route[0], route[1], {...route[2], itemId:"sofa"}, route[3]]).length);
});
