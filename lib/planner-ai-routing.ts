import { extractStreetAddresses, type PlannerAnalysis } from "./planner";
import { recognizeHouseholdItems } from "./household-catalog";
import { tasksNeedingExecutionDetail, verifyPlanCoverage } from "./plan-scope";
import { unrepresentedStaffing } from "./staffing-requirements";

const broadQuestions = new Set(["task_details", "scope_details", "maintenance_item", "maintenance_condition"]);
const localOnlyFacts = /(?:address|postal_code|contact|name|phone|email|access_code|door_code|buzzer|gate_code)|^(?:schedule|arrival_window|deadline|preferred_visits)$/i;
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
  const existing = new Set(current.questions.map(question => question.id));
  const existingLabels = new Set(current.questions.map(question => question.label.trim().toLowerCase()));
  const draftIds = new Set(draft.questions.map(question => question.id));
  return proposed.questions.find(question => question.required !== false
    && question.label.trim().length >= 12 && draftIds.has(question.id) && !existing.has(question.id)
    && !existingLabels.has(question.label.trim().toLowerCase())
    && !repeatsCombinedIntake(question.label, current)
    && !privateQuestion.test(`${question.label} ${question.help ?? ""}`)
    && !Object.hasOwn(current.extractedAnswers, question.id)
    && !broadQuestions.has(question.id) && !localOnlyFacts.test(question.id));
}

export function architectRequest(analysis: PlannerAnalysis, gaps: string[], answers: Record<string, string | boolean>) {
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
  const facts = Object.entries(materialPlannerFacts({ ...analysis.extractedAnswers, ...answers })).slice(0, 14)
    .map(([id, value]) => [id, typeof value === "string" ? redact(value).slice(0, 160) : value]);
  return `Resolve only the unresolved job scope. Preserve the customer's exact action clauses in tasks when splitting work. Keep known facts and original outcomes. Ask at most two material questions. The local planner owns addresses, timing, licensing, approvals and matching.
${JSON.stringify({
    request: redact(analysis.sourceText).slice(0, 2400),
    unresolvedWork: gaps.slice(0, 8).map(gap => redact(gap).slice(0, 180)),
    knownFacts: Object.fromEntries(facts),
    localTasks: analysis.tasks.slice(0, 8).map(task => redact(task).slice(0, 140)),
  })}`;
}
