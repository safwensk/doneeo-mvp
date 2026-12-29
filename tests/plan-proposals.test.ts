import assert from "node:assert/strict";
import test from "node:test";
import { approveEquipment, assignmentCoversTask, equipmentApproved, equipmentForWorkOrder, equipmentSupplyKey, optionsFor, setCustomerEquipmentSupply } from "../app/_domain/plan-options";
import type { PlanOption } from "../app/_domain/plan-types";
import { SAMPLE_TEAM_PROFILES } from "../app/_domain/sample-team-profiles";
import { applyCustomerAnswers, buildJobIntelligence } from "../lib/job-intelligence";
import { enforceSafety, fallbackAnalysis } from "../lib/planner";
import { applyDoneeoRulesGate } from "../lib/rules-gate";
import { sampleAssignmentsFor } from "../lib/sample-assignments";
import { createWorkOrderReference, proposalForWorkOrder } from "../lib/work-orders";
import { augmentWithHouseholdKnowledge } from "../lib/work-ontology";

function proposals(request: string, answers: Record<string, string | boolean> = {}) {
  const draft = enforceSafety(augmentWithHouseholdKnowledge(fallbackAnalysis(request)));
  const analysis = buildJobIntelligence(applyDoneeoRulesGate(enforceSafety(applyCustomerAnswers(draft, answers))));
  return optionsFor(analysis, answers);
}

const couchAndTv = "help move couch form one room to another then take tv from enjou to sherbook";
const mixedAnswers = {
  onsite_address: "100 Rue Exemple, Montréal", handling_access: "Clear path on one level, no stairs", handling_size_weight: "45 kg",
  customer_help: false, pickup_address: "200 Rue Exemple, Anjou", delivery_address: "300 Rue Exemple, Sherbrooke",
  delivery_item_size: "55 inch, 20 kg", delivery_packaging: false,
  delivery_pickup_access: "Ground floor, clear level path", delivery_dropoff_access: "Ground floor, clear level path",
  schedule: "Tomorrow at 10:00 AM",
};

test("ordinary pickup and delivery phrasing keeps the couch and TV in one reviewable order", () => {
  const requests = [
    "I need help moving a couch from one room to another, then I need someone to pick up a TV in Anjou and deliver it to Sherbrooke.",
    "Help me carry a couch from one room to another and pick up a TV at 200 Rue Exemple, Anjou, then deliver it to Sherbrooke.",
  ];
  for (const request of requests) {
    const draft = fallbackAnalysis(request);
    assert.match(draft.tasks[0], /^Move the couch from one room to another$/);
    assert.match(draft.tasks[1], /^Pick up the TV in .*Anjou/);
    assert.equal(draft.tasks[2], "Deliver the TV to Sherbrooke");
    const analysis = buildJobIntelligence(applyDoneeoRulesGate(enforceSafety(applyCustomerAnswers(draft, mixedAnswers))));
    assert.equal(analysis.rulesGate?.status, "cleared");
    assert.equal(analysis.intelligence?.estimate.ready, true);
    assert.equal(analysis.taskBlocks?.length, 2);
    assert.equal(optionsFor(analysis, mixedAnswers).length, 3);
  }
});

test("an independent task after the TV delivery is not absorbed into its destination", () => {
  const draft = fallbackAnalysis("Help move a couch from one room to another, then pick up a TV in Anjou and deliver it to Sherbrooke, and then clean the garage.");
  assert.equal(draft.handlingAndDelivery, undefined);
});

test("a local couch move and TV delivery retain separate intake, work sites and crew assignments", () => {
  const draft = fallbackAnalysis(couchAndTv);
  assert.deepEqual(draft.tasks, ["Move the couch from one room to another", "Pick up the TV in Anjou", "Deliver the TV to Sherbrooke"]);
  assert.deepEqual(draft.questions.filter(question => question.id.endsWith("_address")).map(question => question.id),
    ["onsite_address", "pickup_address", "delivery_address"]);
  const analysis = buildJobIntelligence(applyDoneeoRulesGate(enforceSafety(applyCustomerAnswers(draft, mixedAnswers))));
  assert.equal(analysis.intelligence?.estimate.ready, true);
  assert.deepEqual(analysis.intelligence?.primitives.map(phase => phase.locationIndex), [-1, 0, 1]);
  assert.equal(analysis.handlingAndDelivery?.onsiteAddress, mixedAnswers.onsite_address);
  assert.deepEqual(analysis.routeNodes.map(node => node.location), [mixedAnswers.pickup_address, mixedAnswers.delivery_address]);
  const options = optionsFor(analysis, mixedAnswers);
  assert.equal(options.length, 3);
  assert.deepEqual(options.map(option => option.price), options.map(option => option.price).sort((a, b) => a - b));
  assert.equal(new Set(options.map(option => option.price)).size, 3);
  const split = options.find(option => option.serviceAssignments.length === 2)!;
  assert.deepEqual(split.serviceAssignments.map(assignment => assignment.tasks), ["Task 1", "Tasks 2–3"]);
  assert.equal(new Set(split.teamFormation.map(member => member.name)).size, 4);
  assert.ok(options.filter(option => option !== split).every(option => option.serviceAssignments[0].tasks === "Tasks 1–3"));
  const rental = options.find(option => option.equipmentRows.some(row => row.id === "screen_case" && row.source === "Rental"))!;
  assert.ok(rental.breakdown.includes("Equipment rental $28"));
  const owned = optionsFor(analysis, { ...mixedAnswers, [equipmentSupplyKey("screen_case")]: true });
  assert.equal(owned.find(option => option.key === rental.key)?.price, rental.price - 28);
});

test("a continuous solo match is offered only when all phases can use one paid executor", () => {
  const feasible = proposals(couchAndTv, { ...mixedAnswers, customer_help: true, handling_size_weight: "20 kg", delivery_item_size: "40 inch, 15 kg", delivery_packaging: true });
  assert.ok(feasible.some(option => option.teamFormation.length === 1 && option.serviceAssignments[0].tasks === "Tasks 1–3"));
  const stairs = proposals(couchAndTv, { ...mixedAnswers, customer_help: true, handling_size_weight: "20 kg", delivery_item_size: "40 inch, 15 kg", delivery_packaging: true, delivery_dropoff_access: "Second floor, stairs, no elevator" });
  assert.ok(stairs.every(option => option.teamFormation.length >= 2));
  assert.ok(stairs.some(option => option.name === "One team throughout"));
  assert.ok(stairs.every(option => {
    const namesFor = (task: string) => option.serviceAssignments.find(assignment => assignment.tasks === task)?.executors.split(" + ").length;
    return namesFor("Task 1") === 1 && namesFor("Task 2") === 1 && namesFor("Task 3") === 2;
  }));
});

test("a customer's sorting contribution and licensed electrical work get separate paid assignments", () => {
  const options = proposals("Help me to organize my garage, then install the hardwired light fixture. I can help with sorting.", {
    schedule: "Tomorrow at 10:00 AM", service_address: "200 Rue Exemple, Montréal",
    organization_size: "Small single garage, lightly filled", organization_heavy_items: "None",
    sorting_decisions: "I will decide during the job", disposal_scope: "Organize only",
    fixture_parts: "Replacement fixture available", work_height: "8 feet",
  });
  assert.equal(options.length, 3);
  for (const option of options) {
    const organization = option.serviceAssignments.find(assignment => assignment.tasks === "Task 1")!;
    const electrical = option.serviceAssignments.find(assignment => assignment.tasks === "Task 2")!;
    assert.equal(organization.executors.split(" + ").length, 1);
    assert.match(organization.handoff, /sort/i);
    assert.notEqual(organization.executors, electrical.executors);
    assert.match(option.teamFormation.find(member => member.name === electrical.executors)?.role ?? "", /licensed electrical/i);
  }
});

test("split appliance transport checks the equipment of the crew assigned to each task", () => {
  const request = "Pick up a dishwasher from Costco Anjou, deliver it to my apartment and install it. After this, carry 10 boxes from my apartment to my basement garage down two flights.";
  const answers = { ...mixedAnswers, service_address: "100 Rue Exemple, Montréal" };
  const draft = enforceSafety(augmentWithHouseholdKnowledge(fallbackAnalysis(request)));
  const base = buildJobIntelligence(applyDoneeoRulesGate(enforceSafety(applyCustomerAnswers(draft, answers))));
  const intelligence = base.intelligence!;
  const analysis = {
    ...base,
    equipment: [...base.equipment, { id: "drill", name: "Drill for the pickup bracket", purpose: "Release the pickup bracket", required: true, rentalEstimate: 20 }],
    intelligence: { ...intelligence, workstreams: intelligence.workstreams.map(stream => stream.sequence === 1
      ? { ...stream, resourceIds: [...stream.resourceIds, "drill"] } : stream) },
  };

  const options = optionsFor(analysis, answers);
  assert.equal(options.length, 3);
  for (const option of options) {
    for (const stream of intelligence.workstreams) {
      assert.equal(option.serviceAssignments.filter(assignment => assignmentCoversTask(assignment, stream.sequence)).length, 1);
    }
  }
  const split = options.find(option => option.serviceAssignments.length > 1)!;
  const continuous = options.find(option => option.serviceAssignments.length === 1)!;
  const drillSource = (option: PlanOption) => option.equipmentRows.find(item => item.id === "drill")?.source;
  assert.equal(drillSource(split), "Rental");
  assert.equal(drillSource(continuous), "Provider");
});

test("a one-person job compares three distinct helpers at the same scope and price", () => {
  const options = proposals("Clean a small bathroom in my apartment at 100 Example Avenue.");
  assert.equal(options.length, 3);
  assert.equal(new Set(options.map(option => option.key)).size, 3);
  assert.equal(new Set(options.map(option => option.provider)).size, 3);
  assert.ok(options.every(option => option.teamFormation.length === 1));
  assert.ok(options.every(option => option.price === options[0].price && option.duration === options[0].duration));
  assert.ok(options.every(option => option.serviceAssignments[0].tasks === options[0].serviceAssignments[0].tasks));
  assert.ok(options.every(option => SAMPLE_TEAM_PROFILES[option.provider]?.reviews.length));
  for (const fact of ["availability", "experience", "reviews"] as const) {
    assert.equal(new Set(options.map(option => option.comparison?.[fact])).size, 3);
  }
  const selected = proposalForWorkOrder(options[2]);
  assert.equal(selected.sample, true);
  assert.equal(selected.members[0].name, options[2].provider);
  assert.equal(selected.assignments[0].executors, options[2].provider);
  assert.deepEqual(selected.comparison, options[2].comparison);
  const roster = sampleAssignmentsFor(selected, 1);
  assert.equal(roster?.[0].name, options[2].provider);
  assert.equal(roster?.[0].isLead, true);
  assert.equal(sampleAssignmentsFor({ ...selected, members: [...selected.members, ...selected.members] }, 2), null);
  assert.equal(sampleAssignmentsFor({ ...selected, members: [{ ...selected.members[0], name: "Unlisted executor" }] }, 1), null);
});

test("equipment approval follows the item and quoted terms, and customer supply clears the approval", () => {
  const request = "Clean a small bathroom in my apartment at 100 Example Avenue.";
  const analysis = fallbackAnalysis(request);
  const option = proposals(request)[0];
  const row: PlanOption["equipmentRows"][number] = { id: "vacuum", name: "Vacuum", cost: 24,
    source: "Rental", availability: "Estimated", customerSupplied: false };
  const approved = approveEquipment(row, {});
  assert.equal(equipmentApproved(row, approved), true);
  assert.equal(equipmentApproved({ ...row, id: "spare_vacuum" }, approved), false);
  assert.equal(equipmentApproved({ ...row, cost: 27 }, approved), false);
  assert.equal(equipmentApproved({ ...row, source: "Purchase" }, approved), false);
  assert.equal(equipmentForWorkOrder(analysis, { ...option, equipmentRows: [row] }, approved).items[0].approved, true);

  const supplied = setCustomerEquipmentSupply(row.id, true, approved);
  assert.equal(supplied[equipmentSupplyKey(row.id)], true);
  const undone = setCustomerEquipmentSupply(row.id, false, supplied);
  assert.equal(undone[equipmentSupplyKey(row.id)], undefined);
  assert.equal(equipmentApproved(row, undone), false);
});

test("checkout uses the same work-order reference when retrying a case", () => {
  const first = createWorkOrderReference("WC-test-retry");
  assert.match(first, /^DN-[A-Z0-9]{8}$/);
  assert.equal(createWorkOrderReference("WC-test-retry"), first);
});

test("matching hides all crew options whose planned work misses the customer’s deadline", () => {
  const draft = fallbackAnalysis("Assemble six desks tomorrow at 9:00 AM and finish by 9:15 AM.");
  const analysis = buildJobIntelligence(applyDoneeoRulesGate(enforceSafety(augmentWithHouseholdKnowledge(draft))));
  assert.ok(analysis.scheduleWindow?.arrivalTime && analysis.scheduleWindow.deadlineTime);
  assert.deepEqual(optionsFor(analysis, {}), []);
});

test("three proposals preserve the required crew and the lower-cost extra hand when eligible", () => {
  const heavy = proposals("Help me carry a heavy sofa from the living room to the garage.", { customer_help: true });
  assert.equal(heavy.length, 3);
  assert.ok(heavy.every(option => option.teamFormation.length >= 2 && !option.customerParticipation));
  assert.equal(new Set(heavy.map(option => option.teamFormation.length)).size, 1);

  const shared = proposals("I need an extra set of hands to sort and organize my garage.", { customer_help: true });
  assert.equal(shared.length, 3);
  const fullService = proposals("Please handle the sorting and organization of my garage.", { customer_help: false });
  assert.ok(shared.every(option => option.customerParticipation && option.teamFormation.length === 1));
  assert.ok(shared[0].price < fullService[0].price);
  assert.equal(new Set(shared.map(option => option.provider)).size, 3);
});
