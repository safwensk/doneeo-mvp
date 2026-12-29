import { projectJobLearningCase } from "../job-learning-case";
import type { PlannerAnalysis } from "../planner";
import { taskActionLabels, type TaskActionLabel } from "../task-action-features";
import model from "../task-action-model.json";
import { isAnonymizedLearningText } from "../learning-job-sheets";
import type { D1DatabaseLike } from "./d1-requirement-contract-store";
import { sha256Stable } from "./requirement-contract-hashing";

export const reviewStatuses = ["pending", "approved", "rejected"] as const;
export type ReviewStatus = typeof reviewStatuses[number];
export type ReviewedExample = { text: string; action: TaskActionLabel };
type CompletedFrom = "sample_checkpoints" | "recorded_order_status" | null;
type LearningRow = {
  case_id: string;
  review_status: ReviewStatus;
  confirmed_at: string;
  completed_at: string | null;
  completion_source: CompletedFrom;
  features_json: string;
  review_examples_json: string;
};
type Features = ReturnType<typeof projectJobLearningCase>;

const pageSize = 20;
const batchSize = 50;

export function reviewExamples(value: unknown): ReviewedExample[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) return;
  const examples: ReviewedExample[] = [];
  const phrases = new Set<string>();
  for (const row of value) {
    if (!row || typeof row !== "object" || typeof row.text !== "string") return;
    const text = row.text.normalize("NFC").trim().replace(/\s+/g, " ");
    const action = taskActionLabels.find(label => label === row.action);
    const key = text.toLowerCase();
    if (!action || text.length < 4 || text.length > 500 || !isAnonymizedLearningText(text) || phrases.has(key)) return;
    examples.push({ text, action });
    phrases.add(key);
  }
  return examples;
}

export async function listLearningCases(db: D1DatabaseLike, status: ReviewStatus, requestedPage: number) {
  const { results: totals } = await db.prepare(
    "SELECT review_status, COUNT(*) AS count FROM job_learning_cases GROUP BY review_status",
  ).all<{ review_status: ReviewStatus; count: number }>();
  const counts = { pending: 0, approved: 0, rejected: 0 };
  for (const row of totals) if (Object.hasOwn(counts, row.review_status)) counts[row.review_status] = row.count;
  const total = counts[status];
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / pageSize)));
  const { results } = await db.prepare(
    'SELECT case_id, review_status, confirmed_at, completed_at, completion_source, features_json, review_examples_json '
      + 'FROM job_learning_cases WHERE review_status = ? ORDER BY confirmed_at DESC, case_id DESC LIMIT ? OFFSET ?',
  ).bind(status, pageSize, (page - 1) * pageSize).all<LearningRow>();
  const cases = results.map(row => {
    const features = JSON.parse(row.features_json) as Features;
    return {
      caseId: row.case_id, reviewStatus: row.review_status, confirmedAt: row.confirmed_at,
      completedAt: row.completed_at, completionSource: row.completion_source,
      features: {
        actions: features.actions,
        tasks: features.tasks,
        recurrence: features.recurrence,
        resources: features.resources,
        fulfillmentMode: features.fulfillmentMode,
        aiAssisted: features.aiAssisted,
        modelVersion: features.modelVersion,
      },
      examples: JSON.parse(row.review_examples_json) as ReviewedExample[],
    };
  });
  const sheets = await db.prepare(
    "SELECT COALESCE(sum(json_array_length(examples_json)), 0) AS examples FROM learning_job_sheets",
  ).first<{ examples: number }>();
  return { cases, counts, total, page, pageSize, approvedSheetExamples: sheets?.examples ?? 0,
    model: { version: model.version, trainingExamples: model.trainingExamples } };
}

export async function changeLearningReview(
  db: D1DatabaseLike, caseId: string, status: ReviewStatus, examples: ReviewedExample[], now: string,
) {
  const contents = JSON.stringify(examples);
  // Return the changed row from the same statement so concurrent reviewers
  // cannot both save a decision over the same pending case.
  const changed = await db.prepare(
    'UPDATE job_learning_cases SET review_status = ?, review_examples_json = ?, reviewed_at = ? '
      + 'WHERE case_id = ? AND review_status ' + (status === "pending" ? "<>" : "=") + " 'pending' RETURNING case_id",
  ).bind(status, contents, status === "pending" ? null : now, caseId).first<{ case_id: string }>();
  if (changed) return "saved";
  const old = await db.prepare(
    "SELECT review_status, review_examples_json FROM job_learning_cases WHERE case_id = ?",
  ).bind(caseId).first<Pick<LearningRow, "review_status" | "review_examples_json">>();
  if (!old) return "missing";
  return old.review_status === status && old.review_examples_json === contents ? "saved" : "conflict";
}

export async function exportLearningCases(db: D1DatabaseLike, cursor: string) {
  const { results } = await db.prepare(
    "SELECT case_id, review_examples_json, completion_source, 'customer_confirmed_plan' AS source "
      + "FROM job_learning_cases WHERE review_status = 'approved' AND case_id > ? "
      + "UNION ALL SELECT case_id, examples_json, NULL, 'confirmed_job_sheet' FROM learning_job_sheets WHERE case_id > ? "
      + "ORDER BY case_id LIMIT ?",
  ).bind(cursor, cursor, batchSize + 1).all<Pick<LearningRow, "case_id" | "review_examples_json" | "completion_source"> & {
    source: "customer_confirmed_plan" | "confirmed_job_sheet";
  }>();
  const rows = results.slice(0, batchSize);
  const examples = rows.flatMap(row => {
    const parsed = JSON.parse(row.review_examples_json) as ReviewedExample[];
    const approved = row.source === "confirmed_job_sheet" ? parsed : reviewExamples(parsed) ?? [];
    return approved.map(example => ({
      ...example, caseId: row.case_id, reviewStatus: "approved" as const, completionSource: row.completion_source,
      ...(row.source === "confirmed_job_sheet" ? { source: row.source } : {}),
    }));
  });
  return { examples, nextCursor: results.length > batchSize ? rows.at(-1)?.case_id : undefined };
}

export async function learningDataOverview(db: D1DatabaseLike) {
  const [reviews, sheets, templates, { results: domains }] = await Promise.all([
    db.prepare(
      "SELECT COALESCE(sum(review_status='pending'),0) AS pending, COALESCE(sum(review_status='approved'),0) AS approved, "
      + "COALESCE(sum(review_status='rejected'),0) AS rejected, "
      + "COALESCE(sum(CASE WHEN review_status='approved' THEN json_array_length(review_examples_json) ELSE 0 END),0) AS reviewExamples, "
      + "COALESCE(sum(completion_source='sample_checkpoints'),0) AS demoCompletions, "
      + "COALESCE(sum(completion_source='recorded_order_status'),0) AS recordedCompletions FROM job_learning_cases",
    ).first<{ pending: number; approved: number; rejected: number; reviewExamples: number; demoCompletions: number; recordedCompletions: number }>(),
    db.prepare(
      "SELECT count(*) AS confirmedSheets, COALESCE(sum(json_array_length(tasks_json)),0) AS sheetTasks FROM learning_job_sheets",
    ).first<{ confirmedSheets: number; sheetTasks: number }>(),
    db.prepare("SELECT count(*) AS templates FROM confirmed_plan_templates").first<{ templates: number }>(),
    db.prepare(
      "SELECT json_extract(t.value,'$.domain') AS domain, count(*) AS count FROM job_learning_cases c "
      + "JOIN json_each(c.features_json,'$.tasks') t WHERE json_extract(t.value,'$.domain') IS NOT NULL "
      + "GROUP BY domain ORDER BY count DESC, domain",
    ).all<{ domain: string; count: number }>(),
  ]);
  return {
    data: {
      pending: reviews?.pending ?? 0, approved: reviews?.approved ?? 0, rejected: reviews?.rejected ?? 0,
      confirmedSheets: sheets?.confirmedSheets ?? 0, sheetTasks: sheets?.sheetTasks ?? 0,
      approvedExamples: (reviews?.reviewExamples ?? 0) + (sheets?.sheetTasks ?? 0),
      demoCompletions: reviews?.demoCompletions ?? 0, recordedCompletions: reviews?.recordedCompletions ?? 0,
      templates: templates?.templates ?? 0, domains,
    },
    model: { version: model.version, trainingExamples: model.trainingExamples },
  };
}

export async function backfillLearningCases(db: D1DatabaseLike) {
  const { results } = await db.prepare(
    "SELECT c.work_case_id, c.current_requirement_ref, c.updated_at, i.latest_analysis_json "
      + "FROM work_cases c JOIN intelligence_requests i ON i.work_case_id = c.work_case_id "
      + "WHERE c.current_requirement_ref IS NOT NULL AND json_extract(i.latest_analysis_json, '$.planConfirmed') = 1 "
      + "AND json_type(i.latest_analysis_json, '$.recurrence') = 'object' "
      + "AND NOT EXISTS (SELECT 1 FROM job_learning_cases l WHERE l.work_case_id = c.work_case_id AND l.requirement_ref = c.current_requirement_ref) "
      + "ORDER BY c.updated_at DESC, c.work_case_id LIMIT ?",
  ).bind(batchSize + 1).all<{
    work_case_id: string; current_requirement_ref: string; updated_at: string; latest_analysis_json: string;
  }>();
  const statements = await Promise.all(results.slice(0, batchSize).map(async row => {
    const caseId = await sha256Stable(["job-learning-case", row.work_case_id, row.current_requirement_ref]);
    const features = projectJobLearningCase(JSON.parse(row.latest_analysis_json) as PlannerAnalysis);
    // The saved plan may have changed while its features were being derived.
    return db.prepare(
      "INSERT INTO job_learning_cases (case_id, work_case_id, requirement_ref, features_json, confirmed_at) "
        + "SELECT ?, c.work_case_id, c.current_requirement_ref, ?, ? FROM work_cases c "
        + "JOIN intelligence_requests i ON i.work_case_id = c.work_case_id "
        + "WHERE c.work_case_id = ? AND c.current_requirement_ref = ? AND i.latest_analysis_json = ? "
        + "ON CONFLICT(work_case_id, requirement_ref) DO NOTHING",
    ).bind(caseId, JSON.stringify(features), row.updated_at, row.work_case_id, row.current_requirement_ref, row.latest_analysis_json);
  }));
  const inserted = statements.length ? await db.batch<{ meta?: { changes?: number } }>(statements) : [];
  return { imported: inserted.reduce((sum, row) => sum + (row.meta?.changes ?? 0), 0), more: results.length > batchSize };
}
