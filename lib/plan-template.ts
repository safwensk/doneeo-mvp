import { HOUSEHOLD_ITEM_CATALOG } from "./household-catalog";
import type { PlannerAnalysis, PlannerQuestion } from "./planner";
import { requestedPlanOutcomes, verifyPlanCoverage } from "./plan-scope";
import { readServiceRecurrence } from "./recurrence";
import type { Qualification, WorkDomain } from "./work-ontology";

const actions = [
  "pickup", "delivery", "move", "mount", "install", "disconnect", "assemble", "clean", "organize",
  "paint", "garden", "repair", "inspect", "report", "dispose", "remove",
] as const;
const domains = [
  "transport_handling", "organization", "appliance_installation", "plumbing", "electrical", "painting",
  "yard_garden", "mounting", "furniture_assembly", "cleaning", "elder_support", "general_maintenance",
] as const satisfies readonly WorkDomain[];
const qualifications = ["general_helper", "skilled_executor", "licensed_professional"] as const satisfies readonly Qualification[];
const phaseActions = ["pickup", "delivery", "installation"] as const;
const catalogIds = new Set(HOUSEHOLD_ITEM_CATALOG.map(item => item.id));
const maxOutcomes = 12;
const maxItemsPerOutcome = 6;
const maxQuestions = 40;

// Only system-owned question identifiers may cross the template boundary.
const questionKeys: ReadonlySet<string> = new Set([
  "service_address", "onsite_address", "pickup_address", "delivery_address", "schedule", "frequency",
  "preferred_visits", "preferred_provider", "customer_help", "pickup_contact_help", "handling_access",
  "handling_contents", "handling_destination", "handling_origin", "handling_size_weight", "delivery_item_size",
  "delivery_item_weight", "delivery_screen_size",
  "delivery_packaging", "delivery_pickup_access", "delivery_dropoff_access", "site_access", "condition_value",
  "stop_address", "stop_floor", "stop_elevator", "stop_vehicle_access", "stop_access", "retailer_pickup_status",
  "retailer_release_details", "dishwasher_model", "dishwasher_details", "dishwasher_access_fit",
  "dishwasher_connection_scope", "dishwasher_power_connection", "dishwasher_parts", "old_dishwasher",
  "old_dishwasher_removal", "old_dishwasher_destination", "building_permission", "refrigerator_condition",
  "refrigerator_pickup_ready", "refrigerator_destination_scope", "refrigerator_old_unit", "refrigerator_disconnect_status",
  "range_condition", "range_pickup_ready", "range_connection_scope", "range_parts", "range_old_unit",
  "cleaning_scope", "cleaning_depth", "cleaning_safety_followup", "surface_notes", "home_access", "pets",
  "organization_size", "sorting_decisions", "disposal_scope", "organization_heavy_items", "plumbing_symptom",
  "water_shutoff", "plumbing_modification", "plumbing_parts_status", "electrical_scope", "electrical_symptom",
  "fixture_parts", "work_height", "painting_scope", "surface_condition", "paint_status", "paint_coats", "yard_size",
  "yard_condition", "yard_equipment", "yard_disposal", "mounted_item", "wall_type", "mount_hardware_status",
  "concealed_services", "furniture_models", "parts_complete", "furniture_anchoring", "packaging_removal",
  "packaging_destination", "item_details", "item_access_fit", "compound_pickup_address", "compound_donation_address",
  "compound_carpet_surface", "compound_key_handoff", "compound_washing_access", "compound_fitting",
  "compound_pickup_release", "compound_donation_acceptance", "compound_dimmer_model", "compound_anchoring",
]);

export function isPlanQuestionKey(value: unknown): value is string {
  return typeof value === "string" && questionKeys.has(value);
}

type TemplateOutcome = {
  action: (typeof actions)[number];
  itemIds: string[];
  afterPrevious: boolean;
};
type TemplateScope = { recurring: boolean; outcomes: TemplateOutcome[] };

export type PlanTemplate = TemplateScope & {
  version: 1;
  steps: Array<{
    domain: (typeof domains)[number];
    qualification: (typeof qualifications)[number];
    actions: (typeof phaseActions)[number][];
  }>;
  questionKeys: string[];
};

function knownEnum<T extends string>(value: unknown, choices: readonly T[]): value is T {
  return typeof value === "string" && choices.some(choice => choice === value);
}

function objectWithKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const ownKeys = Object.keys(value);
  return ownKeys.length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function isScope(value: Record<string, unknown>): value is Record<string, unknown> & TemplateScope {
  return typeof value.recurring === "boolean" && Array.isArray(value.outcomes)
    && value.outcomes.length > 0 && value.outcomes.length <= maxOutcomes
    && value.outcomes.every(outcome => objectWithKeys(outcome, ["action", "itemIds", "afterPrevious"])
      && knownEnum(outcome.action, actions) && typeof outcome.afterPrevious === "boolean"
      && Array.isArray(outcome.itemIds) && outcome.itemIds.length <= maxItemsPerOutcome
      && outcome.itemIds.every(item => typeof item === "string" && catalogIds.has(item)));
}

export function isPlanTemplate(value: unknown): value is PlanTemplate {
  return objectWithKeys(value, ["version", "recurring", "outcomes", "steps", "questionKeys"])
    && value.version === 1 && isScope(value) && Array.isArray(value.steps)
    && value.steps.length > 0 && value.steps.length <= maxOutcomes
    && value.steps.every(step => objectWithKeys(step, ["domain", "qualification", "actions"])
      && knownEnum(step.domain, domains) && knownEnum(step.qualification, qualifications)
      && Array.isArray(step.actions) && step.actions.length <= phaseActions.length
      && step.actions.every(action => knownEnum(action, phaseActions)))
    && Array.isArray(value.questionKeys) && value.questionKeys.length <= maxQuestions
    && value.questionKeys.every(key => typeof key === "string" && questionKeys.has(key));
}

function normalizedScope(scope: TemplateScope): TemplateScope {
  return { recurring: scope.recurring, outcomes: scope.outcomes.map((outcome, index) => ({
    action: outcome.action,
    itemIds: [...new Set(outcome.itemIds)].sort(),
    afterPrevious: index > 0 && outcome.afterPrevious,
  })) };
}

function scopeKey(scope: TemplateScope) {
  return `v1:${JSON.stringify(normalizedScope(scope))}`;
}

export function isPlanTemplateSignature(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 3000 || !value.startsWith("v1:")) return false;
  try {
    const scope: unknown = JSON.parse(value.slice(3));
    return objectWithKeys(scope, ["recurring", "outcomes"]) && isScope(scope) && scopeKey(scope) === value;
  } catch {
    return false;
  }
}

export function planTemplateKey(template: PlanTemplate): string {
  return scopeKey(template);
}

function requestedScope(source: string): TemplateScope | null {
  const outcomes = requestedPlanOutcomes(source);
  if (!outcomes.length || outcomes.length > maxOutcomes || outcomes.some(outcome =>
    outcome.itemIds.length > maxItemsPerOutcome || outcome.itemIds.some(item => !catalogIds.has(item)))) return null;
  const generalizedActions = new Set(["clean", "organize", "paint", "garden"]);
  if (!outcomes.some(outcome => outcome.itemIds.length) && !outcomes.every(outcome => generalizedActions.has(outcome.action))) return null;
  return normalizedScope({ recurring: readServiceRecurrence(source).recurring, outcomes });
}

export function planTemplateSignature(analysis: PlannerAnalysis): string | null {
  const scope = requestedScope(analysis.sourceText);
  return scope ? scopeKey(scope) : null;
}

export function questionKey(id: string): string | undefined {
  if (questionKeys.has(id)) return id;
  if (/^customer_help__/.test(id)) return "customer_help";
  const stop = /^stop_[1-9]\d?_(address|floor|elevator|vehicle_access|access)$/.exec(id);
  if (stop) return `stop_${stop[1]}`;
  const item = /^([a-z][a-z_]+)_(details|access_fit)(?:_[1-9]\d?)?$/.exec(id);
  if (item && catalogIds.has(item[1])) return `item_${item[2]}`;
  const compound = /^compound_[1-9]\d?_([a-z_]+)$/.exec(id);
  if (compound && questionKeys.has(`compound_${compound[1]}`)) return `compound_${compound[1]}`;
}

export function projectPlanTemplate(analysis: PlannerAnalysis): { signature: string; template: PlanTemplate } | null {
  const state = analysis.decisionState;
  if (state && (state.next !== "review" || state.issues.length > 0 || state.amendments.additions.length ||
    Object.keys(state.amendments.corrections).length || analysis.planEdits?.length ||
    state.facts.some(f => f.status === "uncertain" || f.status === "missing"))) return null;
  const model = analysis.intelligence;
  const gate = analysis.rulesGate;
  if (!analysis.planConfirmed || gate?.status !== "cleared" || !knownEnum(gate.providerClass, qualifications)
    || gate.issues.some(issue => issue.severity === "block") || !model?.estimate.ready || model.unresolved.length
    || analysis.questions.some(question => question.required !== false)
    || !model.workstreams.length || model.workstreams.length > maxOutcomes) return null;
  const scope = requestedScope(analysis.sourceText);
  if (!scope || verifyPlanCoverage(analysis, model.workstreams, model.primitives).length) return null;

  const phases = new Map(model.primitives.map(phase => [phase.id, phase]));
  const steps: PlanTemplate["steps"] = [];
  for (const stream of [...model.workstreams].sort((left, right) => left.sequence - right.sequence)) {
    if (!knownEnum(stream.domain, domains) || !knownEnum(stream.qualification, qualifications) || !stream.phaseIds.length
      || stream.phaseIds.some(id => id === "general_assess" || !phases.has(id))) return null;
    const kinds = stream.phaseIds.map(id => phases.get(id)?.workAction).filter(
      (kind): kind is (typeof phaseActions)[number] => knownEnum(kind, phaseActions),
    );
    steps.push({ domain: stream.domain, qualification: stream.qualification, actions: [...new Set(kinds)] });
  }
  const knownQuestions = (analysis.answeredQuestions ?? []).map(question => questionKey(question.id))
    .filter((key): key is string => key !== undefined);
  const template: PlanTemplate = { version: 1, ...scope, steps, questionKeys: [...new Set(knownQuestions)].slice(0, maxQuestions) };
  return { signature: planTemplateKey(template), template };
}

export function applyPlanTemplate(analysis: PlannerAnalysis, template: PlanTemplate): PlannerAnalysis {
  const gate = analysis.rulesGate;
  if (!isPlanTemplate(template) || planTemplateSignature(analysis) !== planTemplateKey(template)
    || gate?.status === "blocked" || (gate && gate.riskLevel !== "standard")) return analysis;
  return prioritizeQuestions(analysis, template.questionKeys, "Compatible confirmed plan template consulted");
}

export function applyLearningQuestionHints(analysis: PlannerAnalysis, keys: string[]): PlannerAnalysis {
  if (!keys.length || analysis.rulesGate?.status === "blocked" || analysis.rulesGate?.riskLevel !== "standard") return analysis;
  return prioritizeQuestions(analysis, keys.filter(isPlanQuestionKey), "Confirmed job sheet question priorities applied", true);
}

function prioritizeQuestions(analysis: PlannerAnalysis, keys: string[], note: string, prioritizeNew = false): PlannerAnalysis {
  const ruleQuestions = new Set(analysis.rulesGate?.issues.map(issue => issue.questionId));
  const rank = new Map(keys.map((key, index) => [key, index]));
  const groups = new Map<string, Array<{ question: PlannerQuestion; index: number; rank: number }>>();
  analysis.questions.forEach((question, index) => {
    if (question.required === false || ruleQuestions.has(question.id)) return;
    const answer = analysis.extractedAnswers[question.id];
    if (typeof answer === "boolean" || (typeof answer === "string" && answer.trim())) return;
    const priority = rank.get(questionKey(question.id) ?? "");
    if (priority === undefined && !prioritizeNew) return;
    const group = question.taskBlockId ?? "";
    const ordered = groups.get(group) ?? [];
    ordered.push({ question, index, rank: priority ?? rank.size });
    groups.set(group, ordered);
  });
  const questions = [...analysis.questions];
  for (const ordered of groups.values()) {
    const slots = ordered.map(entry => entry.index);
    ordered.sort((left, right) => left.rank - right.rank);
    ordered.forEach((entry, index) => { questions[slots[index]] = entry.question; });
  }
  if (prioritizeNew && questions.every((question, index) => question === analysis.questions[index])) return analysis;
  return {
    ...analysis, questions,
    audit: { ...analysis.audit, checks: [...new Set([...analysis.audit.checks, note])] },
  };
}

export function planTemplatePrompt(template: PlanTemplate): string {
  if (!isPlanTemplate(template)) return "";
  const outline = { recurring: template.recurring, outcomes: template.outcomes,
    steps: template.steps.map(({ domain, actions: phaseKinds }) => ({ domain, actions: phaseKinds })) };
  return "Previous customer-confirmed workflow outline for this recognised scope. Use it as guidance. "
    + "Preserve every requested outcome. Ask only about facts still missing for the current case. "
    + "Derive its qualifications, staffing, equipment and approvals from its own specifications.\n" + JSON.stringify(outline);
}
