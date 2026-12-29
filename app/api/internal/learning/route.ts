import { backfillLearningCases, changeLearningReview, exportLearningCases, learningDataOverview, listLearningCases, reviewExamples, reviewStatuses } from "../../../../lib/application/d1-learning-review";
import { importLearningJobSheets, listLearningJobSheets } from "../../../../lib/application/d1-learning-job-sheets";
import { learningAttemptFunnel, listLearningAttempts } from "../../../../lib/application/d1-learning-observations";
import type { D1DatabaseLike } from "../../../../lib/application/d1-requirement-contract-store";
import { evaluateLearningCases, LearningSimulationInputError } from "../../../../lib/learning-evaluation";
import { JobSheetInputError, readJobSheets } from "../../../../lib/learning-job-sheets";

export const runtime = "edge";

type Bindings = typeof globalThis & {
  __DONEEO_DB__?: D1DatabaseLike;
  __DONEEO_PLANNER_INTERNAL_TOKEN__?: string;
};

const caseIdFormat = /^[a-f0-9]{64}$/;
const secretFormat = /^[\x21-\x7e]{32,256}$/;
const encoder = new TextEncoder();

function respond(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

async function authorized(expected: string | undefined, supplied: string | null) {
  if (!expected || !supplied || !secretFormat.test(expected) || !secretFormat.test(supplied)) return false;
  const [a, b] = await Promise.all([expected, supplied].map(value => crypto.subtle.digest("SHA-256", encoder.encode(value))));
  const expectedBytes = new Uint8Array(a);
  const suppliedBytes = new Uint8Array(b);
  let difference = 0;
  for (const [index, byte] of expectedBytes.entries()) difference |= byte ^ suppliedBytes[index];
  return difference === 0;
}

export async function POST(request: Request) {
  const { __DONEEO_DB__: db, __DONEEO_PLANNER_INTERNAL_TOKEN__: token } = globalThis as Bindings;
  const expected = (token ?? process.env.DONEEO_PLANNER_INTERNAL_TOKEN)?.trim();
  if (!await authorized(expected, request.headers.get("X-Doneeo-Planner-Token"))) return respond({ error: "Planner access is required." }, 403);
  if (!db) return respond({ error: "The learning database is unavailable." }, 503);

  let body: Record<string, unknown>;
  try {
    const input: unknown = await request.json();
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid request");
    body = input as Record<string, unknown>;
  } catch {
    return respond({ error: "Enter a valid learning request." }, 400);
  }
  try {
    if (body.action === "overview") {
      const [funnel, overview] = await Promise.all([learningAttemptFunnel(db), learningDataOverview(db)]);
      return respond({ funnel, ...overview });
    }
    if (body.action === "attempts" || body.action === "listSheets") {
      const page = body.page ?? 1;
      if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1) return respond({ error: "Choose a valid page." }, 400);
      if (body.action === "listSheets") return respond(await listLearningJobSheets(db, page));
      const stage = ["needs_information", "blocked", "ready", "confirmed"].find(value => value === body.stage);
      if (body.stage !== undefined && !stage) return respond({ error: "Choose a valid planning stage." }, 400);
      return respond(await listLearningAttempts(db, page, stage as "needs_information" | "blocked" | "ready" | "confirmed" | undefined));
    }
    if (body.action === "importSheets") {
      const sheets = readJobSheets(body.document);
      return respond(await importLearningJobSheets(db, sheets, new Date().toISOString()));
    }
    if (body.action === "simulate") {
      const inputs = body.document === undefined ? undefined : readJobSheets(body.document, "simulation").map(sheet => ({
        id: sheet.id, request: sheet.request, expected: sheet.tasks.map(task => task.action), expectedTasks: sheet.tasks,
        followUps: sheet.followUps, matching: sheet.matching, equipmentPlan: sheet.equipmentPlan,
        route: sheet.route, plan: sheet.plan,
      }));
      return respond(evaluateLearningCases(inputs));
    }
    if (body.action === "list") {
      const status = reviewStatuses.find(value => value === (body.status ?? "pending"));
      const page = body.page ?? 1;
      if (!status || typeof page !== "number" || !Number.isSafeInteger(page) || page < 1) return respond({ error: "Choose a review status and page." }, 400);
      return respond(await listLearningCases(db, status, page));
    }
    if (body.action === "export") {
      const cursor = body.cursor ?? "";
      if (typeof cursor !== "string" || (cursor && !caseIdFormat.test(cursor))) return respond({ error: "Restart the training export." }, 400);
      return respond(await exportLearningCases(db, cursor));
    }
    if (body.action === "backfill") return respond(await backfillLearningCases(db));
    if (body.action === "review" || body.action === "reopen") {
      if (typeof body.caseId !== "string" || !caseIdFormat.test(body.caseId)) return respond({ error: "Choose a learning case." }, 400);
      const decision = body.action === "reopen" ? "pending" : body.decision;
      if (decision !== "approved" && decision !== "rejected" && !(decision === "pending" && body.action === "reopen")) {
        return respond({ error: "Choose whether to approve or reject this case." }, 400);
      }
      const examples = decision === "approved" ? reviewExamples(body.examples) : [];
      if (!examples) return respond({ error: "Add one to eight different anonymized phrases with valid action labels. Remove contact and address details." }, 400);
      const result = await changeLearningReview(db, body.caseId, decision, examples, new Date().toISOString());
      if (result === "missing") return respond({ error: "The learning case was not found." }, 404);
      if (result === "conflict") return respond({ error: "Another review is saved for this case. Refresh or reopen it to make changes." }, 409);
      return respond({ ok: true });
    }
    return respond({ error: "Choose a supported learning action." }, 400);
  } catch (error) {
    if (error instanceof JobSheetInputError || error instanceof LearningSimulationInputError) {
      return respond({ error: error.message }, 400);
    }
    return respond({ error: "Doneeo could not update learning cases. Check the planner database and retry." }, 503);
  }
}
