import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test, { type TestContext } from "node:test";
import { seedExamples, trainingPhraseKey, trainTaskActionModel } from "../customer-app/scripts/simulation/task-action-training";

const activeModel = new URL("../lib/task-action-model.json", import.meta.url);
const entry = fileURLToPath(new URL("../customer-app/scripts/simulation/review-task-action-model.ts", import.meta.url));
const approved = { caseId: "a".repeat(64), reviewStatus: "approved", action: "organize",
  text: "Group the field notebooks by binding colour", completionSource: "sample_checkpoints" };
const seedCount = new Set(seedExamples.map(example => trainingPhraseKey(example.text))).size;

function tempWorkspace(t: TestContext) {
  const root = resolve(tmpdir());
  const directory = mkdtempSync(join(root, "doneeo-model-"));
  assert.equal(dirname(directory), root);
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function evaluate(path: string, out: string) {
  return spawnSync(process.execPath, ["--import", "tsx", entry, path, out], { encoding: "utf8" });
}

test("the offline trainer still reproduces the known seed-only model", () => {
  const snapshot = JSON.parse(readFileSync(activeModel, "utf8"));
  const trained = JSON.stringify(trainTaskActionModel([]));
  assert.equal(JSON.parse(trained).trainingExamples, seedCount);
  if (snapshot.trainingExamples === seedCount) assert.equal(trained, JSON.stringify(snapshot));
  else assert.equal(trained, JSON.stringify(trainTaskActionModel([])));
});

test("reviewed examples produce a separate candidate and a held-out comparison", t => {
  const directory = tempWorkspace(t);
  const exportPath = join(directory, "examples.jsonl");
  const out = join(directory, "review");
  const original = readFileSync(activeModel, "utf8");
  const pending = { ...approved, reviewStatus: "pending", text: "Sort unreviewed records by ink colour" };
  writeFileSync(exportPath, [approved, pending].map(row => JSON.stringify(row)).join("\n") + "\n");

  const result = evaluate(exportPath, out);
  assert.equal(result.status, 0, result.stderr);
  const candidate = JSON.parse(readFileSync(join(out, "candidate.json"), "utf8"));
  assert.equal(candidate.trainingExamples, seedCount + 1);
  const report = readFileSync(join(out, "comparison.md"), "utf8");
  assert.match(report, /Exact action and order on held-out requests/);
  assert.match(report, /Sample-completion examples in this export: 1\./);
  assert.match(report, /The active model stays in place/);
  assert.ok(!report.includes(approved.text));
  const comparison = JSON.parse(readFileSync(join(out, "comparison.json"), "utf8"));
  assert.equal(comparison.active.version, JSON.parse(original).version);
  assert.equal(comparison.candidate.version, candidate.version);
  assert.equal(comparison.reviewedExamples, 1);
  assert.equal(typeof comparison.canPromote, "boolean");
  assert.equal(readFileSync(activeModel, "utf8"), original);
  assert.notEqual(evaluate(exportPath, out).status, 0);
});

test("a reviewed phrase matching a held-out classifier example is rejected before writing a candidate", t => {
  const directory = tempWorkspace(t);
  const exportPath = join(directory, "examples.jsonl");
  const out = join(directory, "review");
  writeFileSync(exportPath, JSON.stringify({ ...approved, text: "CLASSÉS, par an dans des classeurs!" }));
  const result = evaluate(exportPath, out);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Training and held-out input overlap/);
  assert.equal(existsSync(out), false);
});
