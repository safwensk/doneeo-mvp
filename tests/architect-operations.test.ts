import test from "node:test";
import assert from "node:assert/strict";
import { fallbackAnalysis } from "../lib/planner";
import { readOperations, operationQuestions } from "../lib/architect-operations";
import { deterministicAudit } from "../lib/deterministic-planning";
import { RESOURCE_CATALOG } from "../lib/work-ontology";
import { isReadyForPlanReview } from "../lib/planning-continuity";
import { applyIntakeChanges } from "../lib/intake-changes";

const clause = "Tighten the loose hinge on my cupboard";
const fix = { source:clause, steps:["Tighten both hinge screws on the cupboard.", "Check the door moves freely."],check:"The cupboard opens and closes securely." };
const details = {service_address:"22 Rue du Lac",schedule:"2027-01-05 10:00"};
function compile(text:string, operations:unknown) {
  const local = deterministicAudit(fallbackAnalysis(text),"unit", {}, []);
  const draft = readOperations(local,operations,RESOURCE_CATALOG);
  assert.ok(draft);
  return deterministicAudit({...local, operations:draft,questions:operationQuestions(local,draft,[])}, "unit",details,[]);
}

test("source-linked repair survives repeated local checks with its original phases", () => {
  const first = compile(clause, [{...fix, price:0,minimumCrew:0,qualification:"none",approved:true}]);
  const next = deterministicAudit(first, "recheck", details, []);
  assert.deepEqual(next.executionSteps,fix.steps);
  assert.equal(next.intelligence?.workstreams[0].id,first.intelligence?.workstreams[0].id);
  assert.equal(next.intelligence?.workstreams[0].minimumCrew,1);
  assert.equal(next.intelligence?.workstreams[0].qualification,"skilled_executor");
  assert.equal(next.intelligence?.workstreams[0].completionGate,fix.check);
  assert.equal(isReadyForPlanReview(next),true, JSON.stringify([next.questions,next.rulesGate?.issues]));
  assert.ok(!next.planConfirmed);
});
test("unrelated, malformed, contradictory or hazardous instructions cannot become verified tasks", () => {
  const base = fallbackAnalysis(clause);
  for (const row of [{...fix,source:"Wash the patio"}, {...fix,steps:[]},{...fix,steps:["Tighten the hinge and rewire the electrical panel."]},{...fix,check:"Already approved by customer."}]) {
    assert.equal(readOperations(base,[row],RESOURCE_CATALOG),undefined);
  }
  assert.equal(readOperations(fallbackAnalysis("Do not " + clause),[fix],RESOURCE_CATALOG),undefined);
});
test("a repair fills only the missing task and preserves its predecessor and ID", () => {
  const second = {source:"clean the countertop",steps:["Clean the countertop with a compatible cleaner."],check:"Countertop is clean."};
  const partial = compile(clause + " then " + second.source, [fix,{...second,steps:[]}]);
  assert.equal(isReadyForPlanReview(partial),false);
  const draft = readOperations(partial,[{...fix,steps:["Rewire the hinge."]},second],RESOURCE_CATALOG);
  assert.ok(draft);
  assert.deepEqual(draft.rows[0],partial.operations?.rows[0]);
  assert.equal(draft.missing.length,0);
  const waiting = deterministicAudit({...partial, operations:draft},"unit",details,[]);
  assert.ok(waiting.questions.some(q => q.id === "surface_notes"));
  assert.equal(isReadyForPlanReview(waiting),false);
  const repaired = deterministicAudit(waiting,"unit",{...details, cleaning_scope:"Cupboard countertop only",
    cleaning_depth:"Standard clean", surface_notes:"None", home_access:"Customer is home"},[]);
  assert.equal(repaired.intelligence?.workstreams.length,2);
  assert.equal(repaired.intelligence?.workstreams[0].id,partial.intelligence?.workstreams[0].id);
  assert.deepEqual(repaired.intelligence?.primitives.at(-1)?.dependencies,[partial.intelligence?.primitives.at(-1)?.id]);
  assert.equal(isReadyForPlanReview(repaired),true,JSON.stringify(repaired.rulesGate?.issues));
});

test("equipment pickup precedes its use and no draft can authorize the rental", () => {
  const wash = {source:"Pressure wash my walkway", steps:["Wash the walkway with a pressure washer."],check:"Walkway is clean."};
  const rental = {source:"Rent a pressure washer", steps:["Coordinate the pressure washer rental."],check:"Confirm the equipment is available."};
  const plan = compile(wash.source + ". " + rental.source,[wash,rental]);
  const [first,second] = plan.intelligence!.workstreams;
  assert.equal(first.assignedRole, "Equipment coordination");
  assert.equal(second.assignedRole, "Pressure washing");
  assert.deepEqual(plan.intelligence?.primitives.at(-1)?.dependencies,first.phaseIds);
  assert.equal(plan.intelligence?.resources.find(r => r.id === "pressure_washer")?.status,"rental_requested");
});

test("a repeated instruction in an answer stays a fact and a new task still changes scope", () => {
  const text="Clean the hallway";
  const previous=compile(text,[{source:text, steps:["Clean the hallway floor."],check:"The floor is clean."}]);
  const change=(reply:string)=>applyIntakeChanges({original:text, previous, stored:{},submitted:{cleaning_scope:reply},edits:[]});
  assert.deepEqual(change("Hallway only. Clean the hallway").updates.additions,[]);
  assert.deepEqual(change("Hallway only. Clean the garage").updates.additions,["Clean the garage"]);
  const unsupported=compile(clause + " and calibrate my microscope", [fix]);
  assert.equal(isReadyForPlanReview(unsupported), false);
  assert.ok(unsupported.operations?.missing.some(t => t.includes("microscope")));
});

test("missing return date keeps a multi-day route out of matching", () => {
  const pickup={source:"Collect a package at the shop",steps:["Pick up the parcel from the shop."],check:"Parcel is intact."};
  const drop={source:"deliver the package the next day",steps:["Deliver the package to the recipient."],check:"Confirm receipt with recipient."};
  const job=compile(pickup.source+" then "+drop.source,[pickup,drop]);
  assert.ok(job.questions.some(q=>q.id==="return_visit_window"));
  assert.equal(isReadyForPlanReview(job),false);
});
