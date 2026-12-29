import assert from "node:assert/strict";
import test from "node:test";
import { dutyCanEnd, planDuties, scheduleTasks, type DependencyNode } from "../lib/planning-decisions";
import { evaluateQuoteTiming } from "../app/_domain/quote-feasibility";
import type { PlannerAnalysis } from "../lib/planner";

test("the calendar must cover return and the handoff releases only a finished duty", () => {
  const graph = [task("a",["cart"]),task("b",["cart"],["a"])];
  const crew = {a:["Sam"],b:["Lou"]};
  const constraints = {availability:{Sam:[{start:0,end:20}],Lou:[{start:20,end:65}]},
    occupied:{Lou:[{start:45,end:55}]},inventory:{cart:{available:true,quantity:1,compatible:true}}};
  const bad = planDuties(graph, crew, constraints, 20,"Lou");
  assert.match(bad.issues.join(),/Calendar conflict/);
  const good = planDuties(graph, crew,{...constraints,occupied:{}},20,"Lou");
  assert.deepEqual(good.issues,[]);
  assert.equal(good.duties[1].end,60);
  assert.equal(dutyCanEnd(good.duties[0],new Set(["a"]),false,false),false);
  assert.equal(dutyCanEnd(good.duties[0],new Set(["a"]),true,false),true);
  assert.equal(dutyCanEnd(good.duties[1],new Set(["a","b"]),true,false),false);
  assert.equal(dutyCanEnd(good.duties[1],new Set(["a","b"]),true,true),true);
  assert.match(planDuties(graph,crew,{...constraints,inventory:{}}).issues.join(),/Verify supply/);
  assert.match(planDuties(graph,{a:["Sam"]}).issues.join(),/Insufficient/);
});

const task = (id: string, resources: string[] = [], prerequisites: string[] = []): DependencyNode => ({
  id, task: id, role: "helper", minimumCrew: 1, resources, prerequisites, minutes: 20, completion: "customer checks"
});
test("independent workers can overlap but a shared unit and handoff serialize work", () => {
  const crew = {a:["Sam"],b:["Lou"],c:["Sam"]};
  const plan = scheduleTasks([task("a"),task("b"),task("c",[],["a","b"])],crew,100);
  assert.deepEqual(plan.map(n => n.start),[0,0,20]);
  assert.deepEqual(plan.map(n => n.latestStart),[60,60,80]);
  assert.equal(scheduleTasks([task("a",["drill"]),task("b",["drill"])],crew)[1].start,20);
  assert.equal(scheduleTasks([task("a"),task("c")],crew)[1].start,20);
  assert.throws(() => scheduleTasks([task("a",[],["b"]),task("b",[],["a"])]),/circular/);
  assert.throws(() => scheduleTasks([task("a",[],["missing"])]),/missing/);
});
test("a deadline without a specified arrival works backwards including preparation", () => {
  const result = evaluateQuoteTiming({sourceText:"Complete work by noon",scheduleWindow:{deadlineTime:"12:00"}} as PlannerAnalysis,
    { serviceMinutes:90,setupMinutes:5,purchaseMinutes:10,rentalPickupMinutes:20,rentalReturnMinutes:10,equipmentNeedsConfirmation:true });
  assert.equal(result.timing.arrivalTime,"10:30 AM");
  assert.equal(result.timing.preparationStart,"9:55 AM");
  assert.equal(result.timing.deadlineMarginMinutes,0);
});
