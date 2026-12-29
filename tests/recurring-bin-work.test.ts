import assert from "node:assert/strict";
import test from "node:test";
import { fallbackAnalysis } from "../lib/planner";
import { binAnswerProblem, planRecurringBinWork } from "../lib/recurring-bin-work";

const request = "Chaque jeudi pour cinq semaines, besoin que quelqu’un mette les bacs de recyclage de mon petit plex dans Hochelaga au bord du trottoir, puis les ramène selon l’heure de collecte. J’ai déjà une petite barrière de balisage à placer si le passage est achalandé. Le jour de Noël, vérifier l’horaire de collecte avant de fixer l’heure.";
const english = "Every Thursday for five weeks, please move two recycling bins from my unlocked shed to the curb by 7 a.m. and return them after collection by 7 p.m.";
function build(source: string, answers: Record<string, string> = {}) {
  const raw = fallbackAnalysis(source);
  return planRecurringBinWork({ ...raw, extractedAnswers: { ...raw.extractedAnswers, ...answers } }, {});
}

test("holiday collection must be checked before setting attendance times; field work stays on site", () => {
  const plan = build(request)!;
  const [schedule, setOut, bringBack] = plan.taskDetails;
  assert.deepEqual(plan.taskDetails.map(task => task.primitive.id), ["bin_collection_check", "bin_set_out", "bin_return"]);
  assert.match(schedule.primitive.label, /horaire de collecte de Noël avant de fixer/);
  assert.equal(schedule.primitive.personMinutes, 0);
  assert.equal(schedule.primitive.stage, undefined);
  assert.deepEqual(setOut.primitive.dependencies, [schedule.primitive.id]);
  assert.deepEqual(bringBack.primitive.dependencies, [setOut.primitive.id]);
  assert.match(setOut.primitive.label, /au bord du trottoir avant la collecte/);
  assert.match(bringBack.primitive.label, /après la collecte.{0,40}rangement/);
  assert.deepEqual([setOut, bringBack].map(task => task.primitive.itemId), ["curbside_bins", "curbside_bins"]);
  assert.ok(plan.taskDetails.every(task => !task.requiresVehicle && task.primitive.minimumCrew === 1));
  assert.deepEqual(plan.routeNodes, []);
  assert.deepEqual(plan.equipment.map(item => [item.id, item.suppliedOnSite, item.rentalEstimate]), [["curbside_bins", true, 0], ["safety_barrier", true, 0]]);
  assert.match(setOut.primitive.label, /seulement si le passage est achalandé/);
  assert.deepEqual(new Set(plan.questions.map(q => q.id)), new Set(["service_address", "bin_count", "bin_storage_access", "bin_first_date", "bin_visit_windows"]));
  assert.deepEqual(fallbackAnalysis(request).recurrence.cadence, { unit: "week", interval: 1, weekdays: ["thursday"], visitsPerPeriod: 1, visitCount: 5 });
});

test("answers update the active plan and do not count the waiting interval as working time", () => {
  const plan = build(request, { service_address: "547 Rue Pierre-Tétreault, Montréal", bin_count: "Deux", bin_storage_access: "Remise, entrée latérale sans clé.",
    bin_first_date: "2026-12-10", bin_visit_windows: "Avant 7 h puis entre 17 h et 19 h une fois les bacs vidés." })!;
  assert.equal(plan.questions.length, 0);
  const last = plan.taskDetails.at(-1)!;
  assert.match(last.primitive.label, /Nombre de bacs : 2/);
  assert.match(last.primitive.label, /entrée latérale sans clé/);
  assert.match(last.primitive.label, /entre 17 h et 19 h/);
  assert.ok(plan.taskDetails.reduce((n, task) => n + task.primitive.personMinutes, 0) < 60);
});

test("English requests keep supplied bin count, storage, and two different attendance windows", () => {
  const plan = build(english + " Starting December 10.")!;
  assert.deepEqual(plan.taskDetails.map(task => task.primitive.id), ["bin_set_out", "bin_return"]);
  assert.deepEqual(plan.questions.map(q => q.id), ["service_address"]);
  assert.deepEqual(plan.equipment.map(item => item.id), ["curbside_bins"]);
  assert.match(plan.taskDetails[1].primitive.label, /Bin count: 2/);
  assert.match(plan.taskDetails[1].primitive.label, /unlocked shed/);
  assert.match(plan.visitSchedule.requestedWindows!, /by 7\s*am.*by 7\s*pm/i);
  assert.equal(plan.visitSchedule.visitsPerCycle, 2);
  assert.deepEqual(build(english.replace("unlocked shed", "shed"))!.questions.map(q => q.id), ["service_address", "bin_storage_access", "bin_first_date"]);
});

test("the recurring bin plan does not absorb unrelated jobs, skipped returns or distinct pickup locations", () => {
  for (const other of [
    english + " Then wash the bins.",
    english + " Also walk my dog.",
    english.replace("return them", "do not return them"),
    english.replace("return them after collection", "return them to the depot after collection"),
    english.replace("Every Thursday for five weeks", "Just once next Thursday"),
    "Every Thursday collect the recycling bins from a retailer and deliver them to the curb.",
    "Every Thursday take the herb planters to the curb and bring them back after collection.",
  ]) assert.equal(build(other), undefined, other);
});

test("a single arrival does not satisfy both recurring attendances", () => {
  assert.ok(binAnswerProblem("bin_visit_windows", "between 06:00 and 07:00"));
  assert.ok(!binAnswerProblem("bin_visit_windows", "Thursday morning before collection, then come back in the evening"));
  assert.ok(binAnswerProblem("bin_count", "I will check"));
  assert.ok(!binAnswerProblem("bin_count", "Il y a deux bacs sur place"));
});
