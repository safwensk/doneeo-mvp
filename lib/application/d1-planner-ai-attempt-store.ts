import type { D1DatabaseLike } from "./d1-requirement-contract-store";

export async function claimPlannerAiAttempt(
  db: D1DatabaseLike,
  input: { workCaseId: string; scopeFingerprint: string; now: string },
): Promise<boolean> {
  const [result] = await db.batch<{ meta?: { changes: number } }>([
    db.prepare(
      `INSERT INTO planner_ai_attempts (work_case_id, scope_fingerprint, claimed_at)
       VALUES (?, ?, ?)
       ON CONFLICT(work_case_id, scope_fingerprint) DO NOTHING`,
    ).bind(input.workCaseId, input.scopeFingerprint, input.now),
  ]);
  return result?.meta?.changes === 1;
}
