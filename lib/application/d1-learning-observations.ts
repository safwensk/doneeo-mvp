import { projectJobLearningCase, projectLearningAction } from "../job-learning-case";
import { requestedPlanOutcomes, tasksNeedingExecutionDetail, uncoveredRequestedOutcomes } from "../plan-scope";
import { questionKey } from "../plan-template";
import type { PlannerAnalysis } from "../planner";
import { isReadyForPlanReview } from "../planning-continuity";
import { unrepresentedStaffing } from "../staffing-requirements";
import type { D1DatabaseLike } from "./d1-requirement-contract-store";
import { sha256Stable } from "./requirement-contract-hashing";

export const learningAttemptStages = ["needs_information", "blocked", "ready", "confirmed"] as const;
export type LearningAttemptStage = typeof learningAttemptStages[number];
type PlanningStep = "intake" | "local_plan" | "architect" | "plan_review" | "plan_confirmed";
export type ArchitectObservation = "waiting_for_intake" | "disabled" | "already_tried" | "unavailable"
  | "no_draft" | "draft_rejected" | "draft_accepted" | "clarification";

const pageSize = 20;
const maxEntries = 24;
const operationalQuestions = new Set([
  "task_details", "scope_details", "maintenance_item", "maintenance_condition", "access_service_date",
  "item", "floor", "elevator", "mounting", "utilities", "materials", "instructions", "tasks", "grocery_method",
  "independent", "personal_care", "medication", "cognitive", "visit_update", "emergency_contact", "tools", "regulated",
]);
const ruleCodes = new Set([
  "commercial.condition", "equipment.empty", "locations.delivery", "locations.pickup", "locations.service",
  "people.crew_size_out_of_scope", "people.lifting_team", "request.emergency", "request.prohibited",
  "routing.destination_pending", "safety.height", "safety.licensed_trade", "safety.regulated_care", "safety.specialist",
  "schedule.access_date_missing", "schedule.frequency", "schedule.missing", "scope.composite_appliance", "scope.empty",
  "scope.moving_items", "scope.unplanned_outcome",
]);

function roundedMinutes(value: number | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1440 * 30
    ? Math.round(value / 5) * 5 : null;
}

function normalizedQuestionIds(questions: readonly { id: string }[]) {
  return [...new Set(questions.map(({ id }) => operationalQuestions.has(id) ? id : questionKey(id) ?? "other_question"))]
    .slice(0, maxEntries);
}

// No clause, title, label, answer, planning note, route address or schedule value enters this projection.
export function projectLearningObservation(
  step: PlanningStep, analysis: PlannerAnalysis, options: {
    architect?: ArchitectObservation; reviewReady?: boolean;
  } = {},
) {
  const model = analysis.intelligence;
  const gate = analysis.rulesGate;
  const requested = requestedPlanOutcomes(analysis.sourceText);
  const features = projectJobLearningCase(analysis, requested);
  const missing = model ? uncoveredRequestedOutcomes(analysis, model.workstreams, model.primitives, requested) : [];
  const incompleteTaskCount = model ? tasksNeedingExecutionDetail(analysis).length : 0;
  const unrepresentedStaffingCount = model ? unrepresentedStaffing(analysis).length : 0;
  const pendingQuestions = analysis.questions.filter(question => question.required !== false);
  const outcome: LearningAttemptStage = step === "plan_confirmed" ? "confirmed"
    : (options.reviewReady ?? isReadyForPlanReview(analysis)) ? "ready"
      : gate?.status === "blocked" ? "blocked"
        : pendingQuestions.length || gate?.status === "needs_information" || !model ? "needs_information" : "blocked";
  const issues = new Set(gate?.issues.map(issue => ruleCodes.has(issue.code) ? issue.code : "other_rule"));
  if (!requested.length) issues.add("scope.no_inferred_action");
  if (missing.length && !issues.has("scope.unplanned_outcome")) issues.add("scope.inferred_action_without_phase");
  if (incompleteTaskCount) issues.add("execution.incomplete_task");
  if (unrepresentedStaffingCount) issues.add("people.staffing_unrepresented");
  const details = {
    architect: options.architect ?? null,
    modelVersion: features.modelVersion,
    aiAssisted: features.aiAssisted,
    recurrence: features.recurrence,
    fulfillmentMode: features.fulfillmentMode,
    resources: features.resources.slice(0, maxEntries),
    risk: gate?.riskLevel === "standard" || gate?.riskLevel === "elevated" || gate?.riskLevel === "high" ? gate.riskLevel : null,
    coverageAssessed: Boolean(model && requested.length),
    expectedCount: requested.length,
    missingCount: missing.length,
    incompleteTaskCount,
    unrepresentedStaffingCount,
    inferredCount: requested.filter(task => task.inference).length,
    plannedCount: features.tasks.length,
    requiredQuestionCount: pendingQuestions.length,
    answeredQuestionIds: normalizedQuestionIds(analysis.answeredQuestions ?? []),
    routeStopCount: analysis.routeNodes.length,
    scheduleProvided: Boolean(analysis.scheduleWindow),
    estimatedExecutionMinutes: roundedMinutes(model?.estimate.executionMinutes),
    estimatedRouteMinutes: roundedMinutes(model?.estimate.routeMinutes),
  };
  return {
    step, outcome,
    observation: {
      version: 1 as const,
      expected: features.actions.slice(0, maxEntries),
      missing: missing.slice(0, maxEntries).map(projectLearningAction),
      planned: features.tasks.slice(0, maxEntries).map((task, index) => ({
        ...task,
        phaseActions: task.phaseActions.slice(0, maxEntries),
        resources: task.resources.slice(0, maxEntries),
        estimatedMinutes: roundedMinutes(model?.workstreams[index]?.likelyMinutes),
      })),
      issues: [...issues],
      questionIds: normalizedQuestionIds(analysis.questions),
      details,
    },
  };
}

type Observation = ReturnType<typeof projectLearningObservation>;

/** Best-effort capture for a committed planner turn. Older writes and exact retries cannot replace it. */
export async function recordLearningObservations(
  db: D1DatabaseLike,
  input: { workCaseId: string; stateVersion: number; now: string; observations: () => Observation[] },
) {
  try {
    const caseId = await sha256Stable(["job-learning-observations", input.workCaseId]);
    const statements = input.observations().map(({ step, outcome, observation }) => db.prepare(
      `INSERT INTO job_learning_observations (work_case_id, stage, case_id, state_version, outcome, observation_json, observed_at)
       SELECT work_case_id, ?, ?, state_version, ?, ?, ? FROM work_cases WHERE work_case_id = ? AND state_version = ?
       ON CONFLICT(work_case_id, stage) DO UPDATE SET state_version = excluded.state_version, outcome = excluded.outcome,
         observation_json = excluded.observation_json, observed_at = excluded.observed_at
       WHERE excluded.state_version > job_learning_observations.state_version`,
    ).bind(step, caseId, outcome, JSON.stringify(observation), input.now, input.workCaseId, input.stateVersion));
    if (statements.length) await db.batch(statements);
  } catch {
    // Planner responses and work-case commits must remain usable if learning storage is unavailable.
  }
}

const latestPlans = `WITH ranked AS (
  SELECT case_id, outcome, observation_json, observed_at,
    ROW_NUMBER() OVER (PARTITION BY work_case_id ORDER BY state_version DESC, stage = 'plan_confirmed' DESC) AS position
  FROM job_learning_observations WHERE stage IN ('plan_review', 'plan_confirmed')
), latest AS (SELECT case_id, outcome, observation_json, observed_at FROM ranked WHERE position = 1)`;

type AttemptRow = { case_id: string; outcome: LearningAttemptStage; observation_json: string; observed_at: string };

export async function learningAttemptFunnel(db: D1DatabaseLike) {
  const { results } = await db.prepare(`${latestPlans} SELECT outcome, COUNT(*) AS count FROM latest GROUP BY outcome`)
    .all<{ outcome: LearningAttemptStage; count: number }>();
  const counts: Record<LearningAttemptStage, number> = { needs_information: 0, blocked: 0, ready: 0, confirmed: 0 };
  for (const { outcome, count } of results) if (Object.hasOwn(counts, outcome)) counts[outcome] = count;
  return {
    attempted: counts.needs_information + counts.blocked + counts.ready + counts.confirmed,
    needsInformation: counts.needs_information,
    blocked: counts.blocked,
    ready: counts.ready,
    confirmed: counts.confirmed,
  };
}

export async function listLearningAttempts(db: D1DatabaseLike, requestedPage: number, stage?: LearningAttemptStage) {
  const where = stage ? "WHERE outcome = ?" : "";
  const filter = stage ? [stage] : [];
  const summary = await db.prepare(`${latestPlans} SELECT COUNT(*) AS total FROM latest ${where}`)
    .bind(...filter).first<{ total: number }>();
  const total = summary?.total ?? 0;
  const page = Math.min(Math.max(1, Math.floor(requestedPage) || 1), Math.max(1, Math.ceil(total / pageSize)));
  const { results } = await db.prepare(
    `${latestPlans} SELECT case_id, outcome, observation_json, observed_at FROM latest ${where}
     ORDER BY observed_at DESC, case_id DESC LIMIT ? OFFSET ?`,
  ).bind(...filter, pageSize, (page - 1) * pageSize).all<AttemptRow>();
  const cases = results.map(({ case_id, observation_json, outcome, observed_at }) => ({
    caseId: case_id, updatedAt: observed_at, stage: outcome,
    ...JSON.parse(observation_json) as Observation["observation"],
  }));
  return { cases, total, page, pageSize };
}
