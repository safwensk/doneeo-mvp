import { JobSheetInputError, type LearningJobSheet, type LearningJobSheetTeaching } from "../learning-job-sheets";
import { isPlanQuestionKey, questionKey } from "../plan-template";
import type { PlannerAnalysis } from "../planner";
import { requestedPlanOutcomes } from "../plan-scope";
import type { D1DatabaseLike } from "./d1-requirement-contract-store";
import { sha256Stable } from "./requirement-contract-hashing";

type SheetAction = LearningJobSheet["tasks"][number]["action"];

function teachingSections({ followUps, matching, equipmentPlan, route, plan }: LearningJobSheetTeaching): LearningJobSheetTeaching {
  return { followUps, matching, equipmentPlan, route, plan };
}

function questionPatterns(sheet: LearningJobSheet) {
  const patterns = new Map<string, { action: SheetAction; key: string }>();
  const add = (action: SheetAction, key: string) => patterns.set(`${action}:${key}`, { action, key });
  for (const task of sheet.tasks) for (const key of task.questionKeys.filter(isPlanQuestionKey)) add(task.action, key);
  for (const followUp of sheet.followUps ?? []) {
    if (followUp.task === undefined || !followUp.key || followUp.required === false) continue;
    const task = sheet.tasks[followUp.task - 1];
    const key = questionKey(followUp.key);
    if (task && key) add(task.action, key);
  }
  return [...patterns.values()];
}

export async function importLearningJobSheets(db: D1DatabaseLike, sheets: LearningJobSheet[], now: string) {
  if (sheets.some(sheet => !sheet.confirmed)) throw new JobSheetInputError("Only confirmed jobs can be imported.");
  const rows = await Promise.all(sheets.map(async sheet => {
    const teaching = teachingSections(sheet);
    return {
      id: sheet.id,
      caseId: await sha256Stable(["admin-confirmed-sheet", sheet.id]),
      hash: await sha256Stable(sheet),
      title: sheet.title,
      request: sheet.request,
      tasks: sheet.tasks,
      teaching: Object.values(teaching).some(section => section !== undefined) ? { version: 2, ...teaching } : null,
      examples: sheet.tasks.map(task => ({ text: task.description, action: task.action })),
      patterns: questionPatterns(sheet),
    };
  }));
  const payload = JSON.stringify(rows);
  const [created] = await db.batch<{ results: Array<{ case_id: string }> }>([
    db.prepare(
      "INSERT INTO learning_job_sheets(case_id, external_id, content_hash, title, request_text, tasks_json, examples_json, teaching_json, imported_at) "
      + "SELECT json_extract(j.value,'$.caseId'), json_extract(j.value,'$.id'), json_extract(j.value,'$.hash'), "
      + "json_extract(j.value,'$.title'), json_extract(j.value,'$.request'), json_extract(j.value,'$.tasks'), "
      + "json_extract(j.value,'$.examples'), json_extract(j.value,'$.teaching'), ? FROM json_each(?) j WHERE 1 "
      + "ON CONFLICT(case_id) DO NOTHING RETURNING case_id",
    ).bind(now, payload),
    db.prepare(
      "INSERT INTO learning_sheet_question_hints(case_id, action, question_key) "
      + "SELECT s.case_id, json_extract(p.value,'$.action'), json_extract(p.value,'$.key') FROM json_each(?) j "
      + "JOIN learning_job_sheets s ON s.case_id = json_extract(j.value,'$.caseId') AND s.content_hash = json_extract(j.value,'$.hash') "
      + "JOIN json_each(j.value,'$.patterns') p WHERE 1 "
      + "ON CONFLICT(case_id, action, question_key) DO NOTHING",
    ).bind(payload),
  ]);
  const { results: existing } = await db.prepare(
    "SELECT s.case_id, s.content_hash FROM json_each(?) j JOIN learning_job_sheets s ON s.case_id = json_extract(j.value,'$.caseId')",
  ).bind(JSON.stringify(rows.map(({ caseId }) => ({ caseId })))).all<{ case_id: string; content_hash: string }>();
  const hashes = new Map(existing.map(row => [row.case_id, row.content_hash]));
  const added = new Set(created.results.map(row => row.case_id));
  const fresh = rows.filter(row => added.has(row.caseId));
  const duplicates = rows.filter(row => !added.has(row.caseId) && hashes.get(row.caseId) === row.hash).length;
  return {
    imported: fresh.length, duplicates, conflicts: rows.length - fresh.length - duplicates,
    examples: fresh.reduce((sum, row) => sum + row.examples.length, 0),
    patterns: fresh.reduce((sum, row) => sum + row.patterns.length, 0),
  };
}

export async function listLearningJobSheets(db: D1DatabaseLike, requestedPage: number) {
  const pageSize = 20;
  const summary = await db.prepare("SELECT count(*) AS total FROM learning_job_sheets").first<{ total: number }>();
  const total = summary?.total ?? 0;
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
  const { results } = await db.prepare(
    "SELECT external_id, title, request_text, tasks_json, teaching_json, imported_at FROM learning_job_sheets "
    + "ORDER BY imported_at DESC, external_id LIMIT ? OFFSET ?",
  ).bind(pageSize, (page - 1) * pageSize).all<{
    external_id: string; title: string; request_text: string; tasks_json: string; teaching_json: string | null; imported_at: string;
  }>();
  return {
    cases: results.map(row => {
      const tasks = JSON.parse(row.tasks_json) as LearningJobSheet["tasks"];
      const teaching = row.teaching_json ? JSON.parse(row.teaching_json) as LearningJobSheetTeaching & { version: number } : null;
      return {
        id: row.external_id, title: row.title, request: row.request_text, taskCount: tasks.length, tasks, importedAt: row.imported_at,
        ...(teaching?.version === 2 ? teachingSections(teaching) : {}),
      };
    }),
    total, page, pageSize,
  };
}

export async function findLearningQuestionHints(db: D1DatabaseLike, analysis: PlannerAnalysis): Promise<string[]> {
  const actions = [...new Set(requestedPlanOutcomes(analysis.sourceText).map(item => item.action))];
  if (!actions.length) return [];
  const { results } = await db.prepare(
    "SELECT question_key FROM learning_sheet_question_hints WHERE action IN (SELECT value FROM json_each(?)) "
    + "GROUP BY question_key ORDER BY count(DISTINCT case_id) DESC, question_key LIMIT 32",
  ).bind(JSON.stringify(actions)).all<{ question_key: string }>();
  return results.map(row => row.question_key).filter(isPlanQuestionKey);
}
