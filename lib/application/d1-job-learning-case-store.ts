import { projectJobLearningCase } from "../job-learning-case";
import type { PlannerAnalysis } from "../planner";
import { sha256Stable } from "./requirement-contract-hashing";

type StatementFactory<T> = { prepare(sql: string): { bind(...values: unknown[]): T } };

export async function jobLearningConfirmation<T>(
  db: StatementFactory<T>,
  input: { workCaseId: string; version: number; requirementRef: string; analysis: PlannerAnalysis; now: string },
): Promise<T> {
  const caseId = await sha256Stable(["job-learning-case", input.workCaseId, input.requirementRef]);
  return db.prepare(
    `INSERT INTO job_learning_cases (case_id, work_case_id, requirement_ref, features_json, confirmed_at)
     SELECT ?, c.work_case_id, c.current_requirement_ref, ?, ?
       FROM work_cases AS c
       JOIN intelligence_requests AS r ON r.work_case_id = c.work_case_id
      WHERE c.work_case_id = ? AND c.state_version = ? AND c.current_requirement_ref = ?
        AND c.state = 'REQUIREMENT_READY' AND c.current_layer_id = 'L02'
        AND json_extract(r.latest_analysis_json, '$.planConfirmed') = 1
     ON CONFLICT(work_case_id, requirement_ref) DO NOTHING`,
  ).bind(caseId, JSON.stringify(projectJobLearningCase(input.analysis)), input.now, input.workCaseId, input.version, input.requirementRef);
}

export function jobLearningCompletion<T>(
  db: StatementFactory<T>,
  input: { workOrderId: number; sample: boolean; now: string },
): T {
  return db.prepare(
    `UPDATE job_learning_cases
        SET completed_at = ?, completion_source = ?
      WHERE completed_at IS NULL AND (work_case_id, requirement_ref) = (
        SELECT work_case_id, requirement_contract_ref FROM work_orders WHERE id = ? AND status = 'completed'
      )`,
  ).bind(input.now, input.sample ? "sample_checkpoints" : "recorded_order_status", input.workOrderId);
}
