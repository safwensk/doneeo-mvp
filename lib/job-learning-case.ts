import { HOUSEHOLD_ITEM_CATALOG } from "./household-catalog";
import { requestedPlanOutcomes } from "./plan-scope";
import type { PlannerAnalysis } from "./planner";
import type { Qualification, WorkDomain } from "./work-ontology";

const workDomains: readonly WorkDomain[] = [
  "transport_handling", "organization", "appliance_installation", "plumbing", "electrical", "painting",
  "yard_garden", "mounting", "furniture_assembly", "cleaning", "elder_support", "general_maintenance",
];
const qualifications: readonly Qualification[] = [
  "general_helper", "skilled_executor", "licensed_professional", "regulated_care_provider", "specialist_only",
];
const phaseActions = ["pickup", "delivery", "installation"] as const;
const resourceKinds = ["tool", "equipment", "vehicle", "material", "consumable"] as const;
const resourceStatuses = ["customer_confirmed", "executor_to_verify", "purchase_required", "rental_fallback", "rental_requested"] as const;
const cadenceUnits = ["day", "week", "month"] as const;
const fulfillmentModes = ["single_team", "coordinated_specialists"] as const;
const itemIds = new Set(HOUSEHOLD_ITEM_CATALOG.map(item => item.id));

function known<T extends string>(input: unknown, choices: readonly T[]): T | null {
  return choices.find(choice => choice === input) ?? null;
}

function positiveInteger(input: number | undefined): number | null {
  return typeof input === "number" && Number.isSafeInteger(input) && input > 0 ? input : null;
}

export function projectLearningAction(outcome: ReturnType<typeof requestedPlanOutcomes>[number]) {
  return {
    action: outcome.action,
    itemIds: outcome.itemIds.filter(id => itemIds.has(id)),
    afterPrevious: outcome.afterPrevious,
  };
}

// Only enums, catalogue identifiers, counts and booleans cross this boundary.
// The job's original request, answers, phase labels, route, and notes remain in its private record.
export function projectJobLearningCase(analysis: PlannerAnalysis, outcomes = requestedPlanOutcomes(analysis.sourceText)) {
  const model = analysis.intelligence;
  const phases = new Map(model?.primitives.map(phase => [phase.id, phase]));
  const resourceShapes = model?.resources.map(resource => ({
    id: resource.id,
    shape: { kind: known(resource.kind, resourceKinds), status: known(resource.status, resourceStatuses) },
  })) ?? [];
  const resources = new Map(resourceShapes.map(resource => [resource.id, resource.shape]));
  const cadence = analysis.recurrence.cadence;
  const modelVersion = analysis.localTaskModel;
  return {
    version: 1 as const,
    aiAssisted: analysis.aiAssisted === true,
    modelVersion: typeof modelVersion === "string" && /^logreg-v1-[a-f0-9]{16}$/.test(modelVersion) ? modelVersion : null,
    actions: outcomes.map(projectLearningAction),
    tasks: model?.workstreams.map(task => ({
      sequence: positiveInteger(task.sequence),
      domain: known(task.domain, workDomains),
      qualification: known(task.qualification, qualifications),
      minimumCrew: positiveInteger(task.minimumCrew),
      recommendedCrew: positiveInteger(task.recommendedCrew),
      includesCustomerHelp: Boolean(task.customerContribution),
      handoffRequired: task.handoffRequired === true,
      phaseCount: task.phaseIds.length,
      phaseActions: task.phaseIds.flatMap(id => known(phases.get(id)?.workAction, phaseActions) ?? []),
      resources: task.resourceIds.flatMap(id => resources.get(id) ?? []),
    })) ?? [],
    resources: resourceShapes.map(resource => resource.shape),
    fulfillmentMode: known(model?.fulfillment.mode, fulfillmentModes),
    recurrence: {
      recurring: analysis.recurrence.recurring === true,
      cadence: cadence ? {
        unit: known(cadence.unit, cadenceUnits),
        interval: positiveInteger(cadence.interval),
        visitsPerPeriod: positiveInteger(cadence.visitsPerPeriod),
        visitCount: positiveInteger(cadence.visitCount),
      } : null,
    },
  };
}
