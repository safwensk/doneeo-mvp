import assert from "node:assert/strict";
import test from "node:test";
import { evaluateLearningCases, LearningSimulationInputError } from "../lib/learning-evaluation";
import { readJobSheets } from "../lib/learning-job-sheets";
import { readLearningSheetCsv, sampleLearningSheetCsv } from "../customer-app/frontend/src/lib/learning-sheet-csv";
import { jobSheetBatches } from "../customer-app/frontend/src/lib/learning-sheet-batches";
import { sampleJobSheets } from "../customer-app/frontend/src/lib/learning-sheet-samples";

test("the local benchmark separates recognition, plan coverage and readiness", () => {
  const result = evaluateLearningCases();
  assert.equal(result.totals.cases, 13);
  assert.equal(result.cases.length, result.totals.cases);
  assert.ok(result.totals.exactActions >= result.baseline.exactActions);
  assert.equal(result.baseline.kind, "rules-only-action-extraction");
  assert.equal(result.cases.find(row => row.id === "equipment-location-en")?.exact, true);
  assert.ok(result.cases.every(row => Number.isFinite(row.durationMs)));
  assert.match(result.model.version, /^logreg-v1-/);
  assert.ok(result.model.trainingExamples > 0);
});

test("the benchmark checks action order and repetition without saving or echoing the submitted text", () => {
  const request = "Move the small box into the garage, then clean the floor. The box is marked PRIVATE-FIXTURE.";
  const result = evaluateLearningCases([
    { id: "actual-order", request, expected: ["move", "clean"] },
    { id: "wrong-order", request, expected: ["clean", "move"] },
    { id: "missing-occurrence", request, expected: ["move", "move", "clean"] },
    { id: "abstain", request: "The box is sitting by the window.", expected: ["none"] },
  ]);
  const [actual, reversed, repeated, abstain] = result.cases;
  assert.equal(actual.exact, true);
  assert.equal(reversed.exact, false);
  assert.deepEqual(reversed.missing, []);
  assert.deepEqual(reversed.unexpected, []);
  assert.deepEqual(repeated.missing, ["move"]);
  assert.deepEqual(abstain.actual, []);
  assert.deepEqual(abstain.expected, []);
  assert.ok(!JSON.stringify(result).includes("PRIVATE-FIXTURE"));
  assert.ok(!("ready" in result.baseline));
});

test("the benchmark rejects duplicate IDs, malformed arrays and non-action labels", () => {
  const input = { id: "safe", request: "Clean the kitchen", expected: ["clean"] };
  for (const invalid of [null, [], [input, input], [{ ...input, expected: ["none", "clean"] }],
    [{ ...input, expected: ["not-a-known-action"] }], Array(101).fill(input)]) {
    assert.throws(() => evaluateLearningCases(invalid), LearningSimulationInputError);
  }
});

test("the complete CSV and JSON examples preserve the plan and replay its recorded answers offline", t => {
  const external = t.mock.method(globalThis, "fetch", async () => { throw new Error("Simulation must stay offline"); });
  const csv = sampleLearningSheetCsv(sampleJobSheets);
  const expected = readJobSheets(sampleJobSheets);
  const sheets = readJobSheets(readLearningSheetCsv(csv));
  assert.deepEqual(sheets, expected);
  assert.throws(() => readLearningSheetCsv(csv.replace(",approval,", ",approvl,")), /Unknown CSV column/);
  const modified = structuredClone(sampleJobSheets);
  modified.jobs[0].tasks[0].equipment = ["Crate | extra tall", "Carry strap \\ short"];
  assert.deepEqual(readJobSheets(readLearningSheetCsv(sampleLearningSheetCsv(modified))), readJobSheets(modified));

  const outcomes = evaluateLearningCases(sheets.map(sheet => ({
    ...sheet, expected: sheet.tasks.map(task => task.action), expectedTasks: sheet.tasks,
  })));
  const [simple, complex] = outcomes.cases;
  assert.equal(simple.exact, true);
  assert.equal(simple.ready, true);
  assert.ok(simple.answeredQuestionIds.includes("service_address"));
  assert.equal(complex.exact, true);
  assert.ok(complex.answeredQuestionIds.length >= 10);
  assert.deepEqual(complex.invalidFollowUpKeys, []);
  assert.ok(complex.validation.checks > simple.validation.checks);
  assert.ok(complex.validation.unverified.includes("matching.availability"));
  assert.equal(external.mock.callCount(), 0);
});

test("100 complete sheets fit into valid import and replay requests in file order", () => {
  const document = { version: 2 as const, jobs: Array.from({ length: 100 }, (_, index) =>
    ({ ...sampleJobSheets.jobs[1], id: "sample-" + index })) };
  const imports = jobSheetBatches(document);
  assert.ok(imports.length > 1);
  assert.deepEqual(imports.flatMap(batch => readJobSheets(batch).map(sheet => sheet.id)), document.jobs.map(sheet => sheet.id));
  const simulations = jobSheetBatches(document, 60);
  assert.ok(simulations.every(batch => batch.jobs.reduce((turns, job) => turns + 1 + (job.followUps?.length ?? 0), 0) <= 60));
  assert.deepEqual(simulations.flatMap(batch => batch.jobs.map(sheet => sheet.id)), document.jobs.map(sheet => sheet.id));
});
