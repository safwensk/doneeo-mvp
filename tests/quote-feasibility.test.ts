import assert from "node:assert/strict";
import test from "node:test";
import { equipmentSupplyKey, evaluatePlanOptions, optionsFor } from "../app/_domain/plan-options";
import { quoteScheduleLabel } from "../app/_domain/schedule-format";
import { enforceSafety, extractScheduleWindow, fallbackAnalysis, type PlannerAnalysis } from "../lib/planner";
import { applyDoneeoRulesGate } from "../lib/rules-gate";

function venue(constraints: string, minutes = 70): PlannerAnalysis {
  const source = "Assemble the display on Saturday. " + constraints;
  const draft = fallbackAnalysis(source);
  return {
    ...draft, category: "general",
    tasks: ["Assemble the display"],
    equipment: [{ id: "display_rental", name: "Display stand", purpose: "Set up the exhibition", required: true, rentalEstimate: 24 }],
    estimate: { ...draft.estimate, serviceMinutesPerVisit: minutes },
  };
}

test("a firm access window has distinct site bounds and a flexible start in English and French", () => {
  for (const source of ["Venue only allows access 7:30–9:30 a.m.", "Accès à la salle autorisé uniquement de 7 h 30 à 9 h 30."]) {
    const schedule = extractScheduleWindow(source)!;
    assert.deepEqual(schedule.accessWindow, { opensAt: "7:30 AM", closesAt: "9:30 AM" });
    assert.equal(schedule.arrivalIsFlexible, true);
  }
  assert.equal(extractScheduleWindow("Morning preferred, ideally between 7:30 and 9:30 a.m.")?.accessWindow, undefined);
  assert.equal(extractScheduleWindow("Venue only allows access 7:30–9:30 a.m. Arrive at 8:00 a.m.")?.arrivalIsFlexible, undefined);
});

test("the access date can be answered without asking again for the known opening hours", () => {
  const draft = fallbackAnalysis("Assemble the display in Montreal. Venue only allows access 7:30–9:30 a.m.");
  const first = applyDoneeoRulesGate(enforceSafety(draft));
  assert.ok(first.questions.some(question => question.id === "access_service_date"));
  const next = applyDoneeoRulesGate(enforceSafety({ ...first, extractedAnswers: { access_service_date: "2026-12-15" } }));
  assert.ok(!next.questions.some(question => question.id === "access_service_date"));
  assert.equal(next.scheduleWindow?.dateLabel, "2026-12-15");
  assert.equal(next.scheduleWindow?.arrivalIsFlexible, true);
  assert.equal(next.scheduleWindow?.deadlineTime, "9:30 AM");
});

test("preparation runs before site access and rental handling remains visible without promising availability", () => {
  const analysis = venue("Venue only allows access 7:30–9:30 a.m. Rental counter opens at 6:30 a.m.");
  const option = optionsFor(analysis, {})[0];
  assert.ok(option);
  assert.equal(option.timing?.arrivalTime, "7:30 AM");
  assert.equal(option.timing?.preparationStart, "7:10 AM");
  assert.equal(option.timing?.preparationMinutes, 20);
  assert.equal(option.timing?.rentalReturnMinutes, 20);
  assert.equal(option.timing?.equipmentNeedsConfirmation, true);
  assert.match(option.equipmentRows[0].availability, /pending/i);
  assert.match(option.comparison!.availability, /pending/i);
});

test("known pickup timing can shift a flexible start but will not move a fixed appointment", () => {
  const source = "Venue only allows access 7:30–9:30 a.m. Rental counter opens at 7:30 a.m.";
  const flexible = venue(source);
  const option = optionsFor(flexible, {})[0];
  assert.equal(option.timing?.arrivalTime, "7:50 AM");
  assert.match(quoteScheduleLabel(flexible, option.timing?.arrivalTime)!, /proposed start at 7:50 AM/);
  const fixed = venue(source + " Arrive at 7:30 a.m.");
  const rejected = evaluatePlanOptions(fixed, {});
  assert.deepEqual(rejected.options, []);
  assert.match(rejected.reason!, /rental cannot reach.*requested arrival/i);
  assert.deepEqual(rejected.blockedRentals, [{ id: "display_rental", name: "Display stand" }]);
  const customerEquipment = evaluatePlanOptions(fixed, { [equipmentSupplyKey("display_rental")]: true });
  assert.equal(customerEquipment.options.length, 3);
  assert.ok(customerEquipment.options.every(plan => plan.timing?.preparationMinutes === 0 && plan.timing?.arrivalTime === "7:30 AM"));
});

test("separate buying and rental pickup still fit before service, but a late pickup or return blocks the option", () => {
  const analysis = venue("Venue only allows access 7:30–9:30 a.m. Rental counter opens at 6:30 a.m.");
  analysis.equipment.push({ id: "display_labels", name: "Display labels", purpose: "Identify exhibits", required: true, rentalEstimate: 7, supplyType: "consumable" });
  const [option] = optionsFor(analysis, {});
  assert.equal(option.timing?.preparationMinutes, 35);
  assert.equal(option.timing?.rentalReturnMinutes, 20);
  const latePickup = evaluatePlanOptions(venue("Venue only allows access 7:30–9:30 a.m. Rental counter opens at 9:00 a.m."), {});
  assert.match(latePickup.reason!, /rental pickup leaves too little time/i);
  const returnWindow = venue("Venue only allows access 7:30–9:30 a.m. Rental return is due before 8:30 a.m.");
  const lateReturn = evaluatePlanOptions(returnWindow, {});
  assert.equal(returnWindow.scheduleWindow?.deadlineTime, "9:30 AM");
  assert.match(lateReturn.reason!, /after its stated return deadline/i);
  assert.equal(optionsFor(returnWindow, { [equipmentSupplyKey("display_rental")]: true }).length, 3);
});

test("a reversed same-day deadline is not interpreted as an overnight shift", () => {
  const draft = venue("Arrive at 4:00 p.m. Finish by 3:00 p.m. The rental is returned the next day.");
  assert.match(evaluatePlanOptions(draft, {}).reason!, /deadline is at or before/i);
  const overnight = venue("Overnight service. Arrive at 11:00 p.m. Finish by 3:00 a.m. the next day.");
  assert.equal(optionsFor(overnight, {}).length, 3);
  const invalid = venue("Venue only allows access 7:30–7:30 a.m.");
  assert.match(evaluatePlanOptions(invalid, {}).reason!, /site access window has conflicting hours/i);
});
