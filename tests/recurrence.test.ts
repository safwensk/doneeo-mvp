import assert from "node:assert/strict";
import test from "node:test";
import { extractScheduleWindow, fallbackAnalysis, enforceSafety } from "../lib/planner";
import { readServiceRecurrence } from "../lib/recurrence";
import { augmentWithHouseholdKnowledge } from "../lib/work-ontology";

test("French and English service requests preserve cadence, visit count and requested weekdays", () => {
  const cases = [
    ["Ménage tous les lundis de 10 h à midi pendant six semaines", "week", 1, 6, "monday"],
    ["Aux deux mercredis pour 4 passages, nettoyer les vitres", "week", 2, 4, "wednesday"],
    ["Trois visites mensuelles, le deuxième dimanche en avant-midi", "month", 1, 3, "sunday"],
    ["Besoin d'une marche pour mon chien le mardi à 17h pour 5 semaines", "week", 1, 5, "tuesday"],
    ["Every second Sunday for five visits to vacuum", "week", 2, 5, "sunday"],
    ["Four monthly Thursday visits to sort the donations", "month", 1, 4, "thursday"],
    ["A five-week family trip. Water plants once a week. Thurs daytime only.", "week", 1, 5, "thursday"],
  ] as const;
  for (const [request, unit, interval, visitCount, weekday] of cases) {
    const analysis = enforceSafety(augmentWithHouseholdKnowledge(fallbackAnalysis(request)));
    assert.equal(analysis.recurrence.recurring, true, request);
    assert.deepEqual(analysis.recurrence.cadence, { unit, interval, visitsPerPeriod: 1, weekdays: [weekday], visitCount }, request);
    assert.equal(analysis.estimate.recurringVisits, analysis.recurrence.frequency);
  }
});

test("a recurring symptom, a one-off instruction and every room do not repeat the service", () => {
  for (const request of [
    "Repair the recurring under-sink drip.",
    "Clean every room one time, on Thursday.",
    "Ranger les boîtes une seule fois, pas de visites récurrentes.",
    "A monthly fee is shown on the invoice; this is for a single visit.",
  ]) assert.deepEqual(readServiceRecurrence(request), { recurring: false, frequency: "One-time" });
});

test("a recurring request with unknown cadence can be clarified without changing explicit cadence", () => {
  assert.equal(readServiceRecurrence("Please set up recurring cleaning").cadence, undefined);
  assert.equal(readServiceRecurrence("Please set up recurring cleaning", "weekly").cadence?.unit, "week");
  assert.equal(readServiceRecurrence("Je veux un entretien chaque mois", "weekly").cadence?.unit, "month");
});

test("recurring visits retain explicit time windows without assuming a first date", () => {
  assert.deepEqual(extractScheduleWindow("Ménage tous les lundis de 10 h à midi pendant six semaines"), {
    dateLabel: "Monday", arrivalTime: "10:00 AM", deadlineTime: "12:00 PM",
    arrivalLabel: "Monday at 10:00 AM", deadlineLabel: "Monday by 12:00 PM",
  });
  assert.equal(extractScheduleWindow("Promenade le mardi à 17h pour 5 semaines")?.arrivalTime, "5:00 PM");
  assert.equal(extractScheduleWindow("Every second Sunday for five visits. The only quiet window is 2–4 p.m.")?.deadlineTime, "4:00 PM");
  assert.equal(extractScheduleWindow("Ménage une fois par mois, le samedi matin"), null);
});
