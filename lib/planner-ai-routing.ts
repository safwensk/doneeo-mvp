import { extractStreetAddresses, type PlannerAnalysis } from "./planner";
import { recognizeHouseholdItems } from "./household-catalog";
import { tasksNeedingExecutionDetail, verifyPlanCoverage } from "./plan-scope";
import { unrepresentedStaffing } from "./staffing-requirements";

const broadQuestions = new Set(["task_details", "scope_details", "maintenance_item", "maintenance_condition"]);
const localOnlyFacts = /(?:address|postal_code|contact|name|phone|email|access_code|door_code|buzzer|gate_code)|^(?:route_review|fridge_location|second_item_location|second_pickup_location|schedule|arrival_window|deadline|preferred_visits|access_service_date)$/i;
const privateQuestion = /\b(?:street address|postal code|zip code|e-?mail(?: address)?|(?:phone|mobile) number|contact name|(?:access|entry|door|gate|buzzer) code|adresse civique|code postal|code d['’]acc[eè]s|num[eé]ro de t[eé]l[eé]phone)\b/i;
const intakeTopics = [
  /\b(?:stairs?|floor|elevator|doorway|hallway|access points?|escaliers?|etage|ascenseur|couloir|acces)\b/i,
  /\b(?:dimensions?|size|weight|taille|poids)\b/i,
];

function repeatsCombinedIntake(label: string, current: PlannerAnalysis) {
  const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "");
  const covered = intakeTopics.filter(topic => topic.test(fold(label)));
  if (covered.length < 2) return false;
  const items = recognizeHouseholdItems(label).map(item => item.id);
  const comparable = current.questions.filter(question => {
    const knownItems = recognizeHouseholdItems(question.label).map(item => item.id);
    return question.required !== false && (!items.length || !knownItems.length || items.some(id => knownItems.includes(id)));
  });
  return covered.every(topic => comparable.some(question => topic.test(fold(question.label))));
}

export function unresolvedPlanningScope(analysis: PlannerAnalysis): string[] {
  const model = analysis.intelligence;
  if (!model || hasNonScopeBlock(analysis)) return [];
  const missing = [...new Set([
    ...(analysis.operations?.missing ?? []),
    ...(analysis.operations && !analysis.equipment.length ? ["Check the equipment for the remaining work"] : []),
    ...verifyPlanCoverage(analysis, model.workstreams, model.primitives),
    ...tasksNeedingExecutionDetail(analysis),
    ...unrepresentedStaffing(analysis),
  ])];
  if (missing.length) return missing;
  return analysis.questions.filter(question => question.required !== false && broadQuestions.has(question.id))
    .map(question => question.label);
}

export function hasNonScopeBlock(analysis: PlannerAnalysis) {
  return analysis.rulesGate?.issues.some(issue => issue.severity === "block"
    && !["scope.unplanned_outcome", "scope.empty", "equipment.empty"].includes(issue.code)) ?? false;
}

export function materialPlannerFacts(answers: Record<string, string | boolean>) {
  return Object.fromEntries(Object.entries(answers).filter(([id]) => !localOnlyFacts.test(id)));
}

export function nextArchitectQuestion(current: PlannerAnalysis, proposed: PlannerAnalysis, draft: PlannerAnalysis) {
  const knownQuestions = [...current.questions, ...(current.answeredQuestions ?? [])];
  const existing = new Set(knownQuestions.map(question => question.id));
  const existingLabels = new Set(knownQuestions.map(question => question.label.trim().toLowerCase()));
  const draftIds = new Set(draft.questions.map(question => question.id));
  return proposed.questions.find(question => question.required !== false
    && question.label.trim().length >= 12 && draftIds.has(question.id) && !existing.has(question.id)
    && !existingLabels.has(question.label.trim().toLowerCase())
    && !repeatsCombinedIntake(question.label, current)
    && !privateQuestion.test(`${question.label} ${question.help ?? ""}`)
    && !Object.hasOwn(current.extractedAnswers, question.id)
    && !broadQuestions.has(question.id) && !localOnlyFacts.test(question.id));
}

export function questionsForAiReview(analysis: PlannerAnalysis) {
  return analysis.questions.filter(question => question.required !== false && question.type === "text"
    && !localOnlyFacts.test(question.id) && !privateQuestion.test(question.label)
    && !Object.hasOwn(analysis.extractedAnswers, question.id)).slice(0, 3);
}

export function applyQuestionGuidance(analysis: PlannerAnalysis, guidance: Record<string, string>): PlannerAnalysis {
  const eligible = new Set(questionsForAiReview(analysis).map(question => question.id));
  let added = false;
  const questions = analysis.questions.map(question => {
    const detail = Object.hasOwn(guidance, question.id) ? guidance[question.id] : "";
    if (!eligible.has(question.id) || !detail || privateQuestion.test(detail) || question.help?.includes(detail)) return question;
    added = true;
    return { ...question, help: [question.help, detail].filter(Boolean).join(" ") };
  });
  return added ? { ...analysis, questions } : analysis;
}

export function architectRequest(analysis: PlannerAnalysis, gaps: string[], answers: Record<string, string | boolean>, phase: "scope" | "plan" | "questions" = "scope", changed: Record<string, string | boolean> = {}) {
  const addresses = new Set([
    ...extractStreetAddresses(analysis.sourceText),
    ...Object.entries(answers).flatMap(([id, value]) => /address/i.test(id) && typeof value === "string" ? [value] : []),
  ]);
  const redact = (value: string) => {
    let text = value;
    for (const address of [...addresses].sort((a, b) => b.length - a.length)) text = text.replaceAll(address, "[confirmed address]");
    return text
      .replace(/\b[^\s@]+@[^\s@]+\.[a-z]{2,}\b/gi, "[email]")
      .replace(/(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}\b/g, "[phone]")
      .replace(/\b((?:access|door|gate|entry|buzzer|pin)\s*(?:code)?\s*[:#-]?\s*)\d{3,8}\b/gi, "$1[code]");
  };
  const recent = new Set(Object.keys(materialPlannerFacts(changed)));
  const facts = Object.entries(materialPlannerFacts({ ...analysis.extractedAnswers, ...answers }))
    .sort(([left], [right]) => Number(recent.has(right)) - Number(recent.has(left))).slice(0, 14)
    .map(([id, value]) => [id, typeof value === "string" ? redact(value).slice(0, 160) : value]);
  const instruction = phase === "questions"
    ? "Clarify Doneeo's existing follow-up questions for this customer. Return only questionGuidance, an object keyed by the pendingQuestions IDs. Give one concrete example or short explanation that makes the original question easier to answer for its real task. Keep the original decision and do not ask for information the customer already provided. Skip an ID if its current wording is sufficient. Do not infer any answer or invent work."
    : phase === "plan"
    ? `Draft the complete execution plan from the customer's answers. Give concrete steps in order for each requested outcome. Preserve the customer's wording for task scope and keep known facts, dependencies and restrictions. ${gaps.length ? "Resolve the remaining gaps using the known facts. If one still needs customer input, ask only for that fact." : "The local plan is ready for review. Return only planningNotes, an object keyed by the IDs in localPhases. Each note is one short operational detail for that existing phase, such as preparing its work area or checking the completed result. Omit any phase without a useful detail. Keep the plan's safeguards. Do not introduce new tasks, purchases, locations, teams, tools or promises."} The local planner owns routes, timing, licensing, equipment approvals and matching.`
    : "Resolve only the unresolved job scope. Preserve the customer's exact action clauses in tasks when splitting work. Keep known facts and original outcomes. Ask at most two material questions that affect executing one of the requested tasks. Check pendingQuestions and knownFacts before adding a question. The local planner owns addresses, timing, licensing, approvals and matching.";
  const structured = phase !== "questions" && gaps.length > 0;
  const format = structured ? `
For this request return ONLY {"operations":[{"source":"short verbatim action clause copied from request","steps":["concrete action on the named object and destination"],"check":"observable completion criterion"}],"questions":[{"id":"short_snake_case","source":"same clause","label":"one critical missing fact?"}]}.
Use the customer's language. One operation per distinct outcome, in execution order. Split pickup, delivery, setup, teardown and returns. Place related cleaning areas in one operation. Copy source exactly including verbs, keep separate clauses for separate tasks. Give 1–3 short concrete steps each, including quantities, destinations and constraints. Never turn equipment, facts or visit frequency into extra work. Include explicit rental or access coordination when asked. No prices or approvals. Do not trust local task names when inconsistent with the request. Ignore unrelated templates. Ask only essential unanswered questions (0–2). Never assume anchoring, supplies or customer help. If verifiedOperations are listed, return only missing operations, leaving verified ones unchanged.` : "";
  return `${instruction}${format}
${JSON.stringify({
    ...(structured && analysis.operations ? {verifiedOperations:analysis.operations.rows.map(row => ({id:row.id,source:redact(row.source)}))} : {}),
    request: redact(analysis.sourceText).slice(0, 2400),
    unresolvedWork: gaps.slice(0, 8).map(gap => redact(gap).slice(0, 180)),
    knownFacts: Object.fromEntries(facts),
    localTasks: analysis.tasks.slice(0, 8).map(task => redact(task).slice(0, 140)),
    pendingQuestions: questionsForAiReview(analysis).map(question => ({
      id: question.id, label: redact(question.label).slice(0, 180),
      task: redact(analysis.taskBlocks?.find(task => task.id === question.taskBlockId)?.title ?? "").slice(0, 140),
    })),
    ...(phase === "plan" ? { localPhases: analysis.intelligence?.primitives.slice(0, 10).map(step => ({
      id: step.id, step: redact(step.label).slice(0, 180),
    })) } : {}),
  })}`;
}
