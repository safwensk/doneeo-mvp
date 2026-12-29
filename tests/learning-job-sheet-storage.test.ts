import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { findLearningQuestionHints, importLearningJobSheets, listLearningJobSheets } from "../lib/application/d1-learning-job-sheets";
import type { D1DatabaseLike, D1PreparedStatementLike } from "../lib/application/d1-requirement-contract-store";
import { sha256Stable } from "../lib/application/requirement-contract-hashing";
import { readJobSheets } from "../lib/learning-job-sheets";
import { fallbackAnalysis } from "../lib/planner";

function isolatedDatabase(t: TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  const migrations = new URL("../drizzle/", import.meta.url);
  for (const file of readdirSync(migrations).filter(name => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  type Statement = D1PreparedStatementLike & { execute(): unknown };
  function prepare(sql: string, values: SQLInputValue[] = []): Statement {
    const query = sqlite.prepare(sql);
    return {
      bind: (...params) => prepare(sql, params as SQLInputValue[]),
      first: async <T>() => (query.get(...values) as T | undefined) ?? null,
      all: async <T>() => ({ results: query.all(...values) as T[] }),
      execute: () => query.columns().length ? { results: query.all(...values) } : query.run(...values),
    };
  }
  const db: D1DatabaseLike = {
    prepare,
    async batch<T>(statements: D1PreparedStatementLike[]) {
      sqlite.exec("BEGIN");
      try {
        const result = statements.map(statement => (statement as Statement).execute()) as T[];
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return { sqlite, db };
}

const now = "2026-12-07T10:00:00.000Z";
const legacy = {
  id: "closet-reset",
  title: "Closet reset",
  request: "Organize the small closet.",
  confirmed: true,
  tasks: [{ action: "organize", description: "Sort clothes into groups.", questionKeys: ["sorting_decisions"] }],
};

test("a legacy sheet keeps its checksum, patterns and listing after the teaching column is added", async t => {
  const { sqlite, db } = isolatedDatabase(t);
  const hash = await sha256Stable(legacy);
  const caseId = await sha256Stable(["admin-confirmed-sheet", legacy.id]);
  sqlite.prepare(`INSERT INTO learning_job_sheets
    (case_id, external_id, content_hash, title, request_text, tasks_json, examples_json, imported_at)
    VALUES (?, ?, ?, ?, ?, ?, '[]', ?)`)
    .run(caseId, legacy.id, hash, legacy.title, legacy.request, JSON.stringify(legacy.tasks), now);
  const sheets = readJobSheets({ version: 1, jobs: [legacy] });
  assert.deepEqual(await importLearningJobSheets(db, sheets, now), { imported: 0, duplicates: 1, conflicts: 0, examples: 0, patterns: 0 });
  assert.deepEqual((await listLearningJobSheets(db, 1)).cases, [{
    id: legacy.id, title: legacy.title, request: legacy.request, tasks: legacy.tasks, taskCount: 1, importedAt: now,
  }]);
  assert.deepEqual(await findLearningQuestionHints(db, fallbackAnalysis(legacy.request)), ["sorting_decisions"]);
});

test("a rich sheet round-trips teaching while indexing only supported, task-bound follow-up keys", async t => {
  const { sqlite, db } = isolatedDatabase(t);
  const job = {
    ...legacy,
    id: "closet-and-delivery",
    request: "Organize the closet, then deliver a chair.",
    tasks: [...legacy.tasks, { action: "delivery", description: "Deliver a chair to the second stop." }],
    followUps: [
      { key: "organization_size", task: 1, question: "How much floor space is available?", answer: "One closet for the entire set." },
      { key: "sorting_decisions", task: 1, question: "Are sorting labels indicated?", answer: true },
      { key: "stop_2_access", task: 2, question: "How do we access the second stop?", answer: "Use the common entrance." },
      { key: "delivery_packaging", task: 2, required: false, question: "Can we reuse protective wrapping?", answer: false },
      { key: "practice_sequence", task: 1, question: "Which cases should be done first?", answer: "The small storage case first." },
      { key: "schedule", question: "When does the observation take place?", answer: "The next appointment." },
    ],
    matching: { assignments: [{ type: "helper", tasks: [1, 2], count: 1 }] },
    equipmentPlan: [{ name: "Furniture blanket", source: "worker", task: 2 }],
    route: [{ label: "Second stop", type: "dropoff", task: 2 }],
    plan: { steps: [{ task: 1, instruction: "Group clothes by category." }, { task: 2, instruction: "Deliver the chair.", after: [1] }] },
  };
  const sheets = readJobSheets({ version: 2, jobs: [job] });
  assert.deepEqual(await importLearningJobSheets(db, sheets, now), { imported: 1, duplicates: 0, conflicts: 0, examples: 2, patterns: 3 });
  const { followUps, matching, equipmentPlan, route, plan } = sheets[0];
  const teaching = JSON.parse(String(sqlite.prepare("SELECT teaching_json FROM learning_job_sheets").get()?.teaching_json));
  const listed = (await listLearningJobSheets(db, 1)).cases[0];
  assert.deepEqual(teaching, { version: 2, followUps, matching, equipmentPlan, route, plan });
  assert.deepEqual(listed, {
    id: job.id, title: job.title, request: job.request, tasks: sheets[0].tasks, taskCount: 2, importedAt: now,
    followUps, matching, equipmentPlan, route, plan,
  });
  assert.deepEqual(await findLearningQuestionHints(db, fallbackAnalysis("Organize the clothes in the closet.")), ["organization_size", "sorting_decisions"]);
  assert.deepEqual(await findLearningQuestionHints(db, fallbackAnalysis("Deliver the chair to a new home.")), ["stop_access"]);
  assert.deepEqual(JSON.parse(String(sqlite.prepare("SELECT examples_json FROM learning_job_sheets").get()?.examples_json)),
    job.tasks.map(({ action, description }) => ({ action, text: description })));
  assert.deepEqual(await importLearningJobSheets(db, sheets, now), { imported: 0, duplicates: 1, conflicts: 0, examples: 0, patterns: 0 });
  const revised = readJobSheets({ version: 2, jobs: [{ ...job, followUps: job.followUps.slice(1) }] });
  assert.deepEqual(await importLearningJobSheets(db, revised, now), { imported: 0, duplicates: 0, conflicts: 1, examples: 0, patterns: 0 });
});
