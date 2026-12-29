import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { requestedPlanOutcomes } from "../../../lib/plan-scope";
import { classifyTaskAction } from "../../../lib/task-action-classifier";
import { taskActionLabels, type TaskActionLabel, type TaskActionModel } from "../../../lib/task-action-features";
import { readReviewedExamples, seedExamples, trainingPhraseKey, trainTaskActionModel } from "./task-action-training";

type Language = "en" | "fr";
type Action = Exclude<TaskActionLabel, "none">;
type Fixture =
  | { id: string; language: Language; kind: "phrase"; text: string; expected: TaskActionLabel }
  | { id: string; language: Language; kind: "request"; text: string; expected: Action[] };

const [approvedPath, outputPath, holdoutPath, ...extra] = process.argv.slice(2);
if (!approvedPath || !outputPath || extra.length) {
  throw new Error("Usage: review-task-action-model.ts APPROVED.jsonl NEW-OUTPUT-DIRECTORY [HELD-OUT.json]");
}

function isLabel(value: unknown): value is TaskActionLabel {
  return taskActionLabels.some(label => label === value);
}

function isFixture(value: unknown): value is Fixture {
  if (!value || typeof value !== "object") return false;
  const fixture = value as Record<string, unknown>;
  if (typeof fixture.id !== "string" || !/^[a-z0-9-]{1,64}$/.test(fixture.id)
    || (fixture.language !== "en" && fixture.language !== "fr")
    || typeof fixture.text !== "string" || fixture.text.trim().length < 4 || fixture.text.length > 500) return false;
  if (fixture.kind === "phrase") return isLabel(fixture.expected);
  return fixture.kind === "request" && Array.isArray(fixture.expected)
    && fixture.expected.every(action => action !== "none" && isLabel(action));
}

const approved = readReviewedExamples(resolve(approvedPath), true);
if (approved.length === 0) throw new Error("The export has no approved learning examples.");
const baseline = JSON.parse(readFileSync(new URL("../../../lib/task-action-model.json", import.meta.url), "utf8")) as TaskActionModel;
const heldOut: unknown = JSON.parse(readFileSync(holdoutPath ? resolve(holdoutPath) : new URL("./task-action-held-out.json", import.meta.url), "utf8"));
if (!Array.isArray(heldOut) || !heldOut.length || !heldOut.every(isFixture)
  || new Set(heldOut.map(fixture => fixture.id)).size !== heldOut.length) {
  throw new Error("Provide held-out cases with unique IDs, language, text and expected actions.");
}
const fixtures: Fixture[] = heldOut;
for (const language of ["en", "fr"] as const) {
  const requests = fixtures.filter(fixture => fixture.kind === "request" && fixture.language === language);
  if (!requests.some(fixture => fixture.expected.length) || !requests.some(fixture => !fixture.expected.length)) {
    throw new Error("The held-out set requires both a task and an abstention case in each language.");
  }
}

// Compare the planner with local ML enabled regardless of deployment settings.
// This only changes the environment of this short-lived offline command.
process.env.DONEEO_TASK_ML = "on";
const seedPhrases = new Set(seedExamples.map(example => trainingPhraseKey(example.text)));
const allTrainingPhrases = new Set([...seedPhrases, ...approved.map(example => trainingPhraseKey(example.text))]);
const overlap = fixtures.filter(fixture => {
  const inputs = [fixture.text];
  if (fixture.kind === "request") {
    requestedPlanOutcomes(fixture.text, phrase => {
      inputs.push(phrase);
      return undefined;
    });
  }
  return inputs.some(input => allTrainingPhrases.has(trainingPhraseKey(input)));
});
if (overlap.length) throw new Error("Training and held-out input overlap on " + overlap.map(fixture => fixture.id).join(", ") + ".");
const reviewedNewPhrases = new Set(approved.map(example => trainingPhraseKey(example.text)).filter(phrase => !seedPhrases.has(phrase)));
if (reviewedNewPhrases.size === 0) throw new Error("The export adds no distinct phrases to the seed training set.");

const candidate = trainTaskActionModel(approved);
const classify = (fixture: Fixture, model: TaskActionModel): TaskActionLabel[] => fixture.kind === "request"
  ? requestedPlanOutcomes(fixture.text, phrase => classifyTaskAction(phrase, model)).map(outcome => outcome.action)
  : [classifyTaskAction(fixture.text, model)?.action ?? "none"];
const same = (left: TaskActionLabel[], right: TaskActionLabel[]) =>
  left.length === right.length && left.every((action, index) => action === right[index]);
function extraActions(actual: TaskActionLabel[], expected: TaskActionLabel[]) {
  const remaining = [...expected];
  return actual.filter(action => {
    const position = remaining.indexOf(action);
    if (position === -1) return true;
    remaining.splice(position, 1);
    return false;
  });
}
const results = fixtures.map(fixture => {
  const expected = fixture.kind === "request" ? fixture.expected : [fixture.expected];
  const before = classify(fixture, baseline);
  const after = classify(fixture, candidate);
  return {
    ...fixture, expected, before, after, beforeCorrect: same(before, expected), afterCorrect: same(after, expected),
    beforeExtra: extraActions(before, expected), afterExtra: extraActions(after, expected),
  };
});
const requests = results.filter(result => result.kind === "request");
const phrases = results.filter(result => result.kind === "phrase");
const regressed = results.filter(result => result.beforeCorrect && !result.afterCorrect);
const improved = requests.filter(result => !result.beforeCorrect && result.afterCorrect);
const unexpected = requests.filter(result => result.afterExtra.length);
const eligible = improved.length > 0 && !regressed.length && !unexpected.length;
const status = eligible ? "Ready for manual review" : "Keep the active model";
const outputDirectory = resolve(outputPath);
const sampleCompletions = approved.filter(example => example.completionSource === "sample_checkpoints").length;

const countCorrect = (rows: typeof results, before: boolean) =>
  rows.filter(result => before ? result.beforeCorrect : result.afterCorrect).length;
const summarize = (rows: typeof results, before: boolean) => countCorrect(rows, before) + " of " + rows.length;
const metrics = (before: boolean) => ({
  version: before ? baseline.version : candidate.version,
  trainingExamples: before ? baseline.trainingExamples : candidate.trainingExamples,
  correctRequests: countCorrect(requests, before),
  correctPhrases: countCorrect(phrases, before),
  requestsWithUnrequestedActions: requests.filter(result => (before ? result.beforeExtra : result.afterExtra).length).length,
});
const display = (actions: TaskActionLabel[]) => actions.join(" → ") || "Abstain";
const comparison = {
  canPromote: eligible,
  active: metrics(true),
  candidate: metrics(false),
  requestCount: requests.length,
  phraseCount: phrases.length,
  reviewedExamples: approved.length,
  newPhrases: reviewedNewPhrases.size,
  sampleCompletionExamples: sampleCompletions,
  improvedRequests: improved.map(result => result.id),
  regressedChecks: regressed.map(result => result.id),
  requestsWithUnrequestedActions: unexpected.map(result => result.id),
};
const report = [
  "# Doneeo learning comparison",
  "",
  "**" + status + "**",
  "",
  "The candidate uses " + candidate.trainingExamples + " training phrases. The export added "
    + reviewedNewPhrases.size + " distinct normalized phrases from " + new Set(approved.map(example => example.caseId)).size
    + " reviewed cases. Sample-completion examples in this export: " + sampleCompletions + ".",
  "",
  "| Check | Active | Candidate |",
  "| --- | ---: | ---: |",
  "| Model version | " + baseline.version + " | " + candidate.version + " |",
  "| Exact action and order on held-out requests | " + summarize(requests, true) + " | " + summarize(requests, false) + " |",
  "| Correct predictions on held-out classifier phrases | " + summarize(phrases, true) + " | " + summarize(phrases, false) + " |",
  "| Requests with unrequested actions | " + requests.filter(result => result.beforeExtra.length).length + " | " + unexpected.length + " |",
  "",
  "The candidate requires at least one improved held-out request, zero regressions on checks the active model passed, and zero unrequested executable actions on held-out requests.",
  "This comparison checks intent recognition. It does not validate job scheduling, staff qualifications, prices or dispatch.",
  "The active model stays in place. Review the evidence and run the full planner regression suite before considering a promotion.",
  "",
  "| Case | Language | Expected | Active | Candidate |",
  "| --- | --- | --- | --- | --- |",
  ...results.map(result => "| " + [result.id, result.language, display(result.expected), display(result.before), display(result.after)].join(" | ") + " |"),
  "",
].join("\n");

// New directory only, so neither this command nor a retry can replace a model
// or report from an earlier run.
mkdirSync(outputDirectory);
writeFileSync(join(outputDirectory, "candidate.json"), JSON.stringify(candidate) + "\n", { flag: "wx" });
writeFileSync(join(outputDirectory, "comparison.md"), report, { flag: "wx" });
writeFileSync(join(outputDirectory, "comparison.json"), JSON.stringify(comparison, null, 2) + "\n", { flag: "wx" });
console.log(status + ". Files saved to " + outputDirectory + ".");
