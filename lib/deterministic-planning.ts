import { enforceSafety, isCompositeDishwasherRequest, marketplaceSofaIntake, type PlannerAnalysis } from "./planner";
import { enrichHandlingAndDelivery } from "./handling-delivery";
import { applyDoneeoRulesGate } from "./rules-gate";
import { applyCustomerAnswers, buildJobIntelligence } from "./job-intelligence";
import { retainKnownIntakeFacts, withCustomerParticipationQuestion, type rememberClarifications } from "./planning-continuity";
import { augmentWithHouseholdKnowledge } from "./work-ontology";
import { transferRequest } from "./transfer-route";

export function deterministicAudit(
  analysis: PlannerAnalysis,
  pipeline: string,
  customerAnswers: Record<string, string | boolean>,
  history: ReturnType<typeof rememberClarifications>,
) {
  const issues: string[] = [...(analysis.audit?.issues || [])];
  if (!analysis.tasks.length) issues.push("No execution tasks were produced");
  if (!analysis.equipment.length && analysis.category !== "elder_support") issues.push("No equipment or materials were identified");
  if (analysis.recommendedTeamSize < 1 || analysis.recommendedTeamSize > 4) issues.push("Team size is outside operating limits");
  // A saved draft is input to a fresh audit, never proof of current readiness.
  analysis = { ...analysis, decisionState: undefined };
  // Rebuild both transfers even when an older, partial architect draft was saved.
  if (transferRequest(analysis.sourceText)) {
    analysis = { ...analysis, twoLegRoute: true, compoundTaskPlan: true, operations: undefined,
      handlingAndDelivery: undefined, verifiedTaskClauses: undefined, questions: [], understoodFacts: [],
      stops: [], routeNodes: [], extractedAnswers: {}, scheduleWindow: null };
  }
  const intake = { ...analysis, extractedAnswers: { ...analysis.extractedAnswers, ...customerAnswers } };
  const draft = analysis.twoLegRoute ? intake : enrichHandlingAndDelivery(intake)
    ?? (isCompositeDishwasherRequest(analysis.sourceText) || marketplaceSofaIntake(intake)
      ? enforceSafety(intake) : analysis.compoundTaskPlan ? intake : analysis);
  const known = retainKnownIntakeFacts(augmentWithHouseholdKnowledge(draft, customerAnswers), customerAnswers, history);
  const answered = applyCustomerAnswers(known, customerAnswers);
  const normalized = enforceSafety({ ...answered, recommendedTeamSize: Math.max(1, Math.min(4, answered.recommendedTeamSize)) });
  const firstGate = applyDoneeoRulesGate(normalized);
  const participation = withCustomerParticipationQuestion(enforceSafety(firstGate));
  const finalAnalysis = applyDoneeoRulesGate(retainKnownIntakeFacts(participation, customerAnswers, history));
  issues.push(...finalAnalysis.rulesGate!.issues.filter(issue => issue.severity !== "information").map(issue => issue.title));
  return buildJobIntelligence({ ...finalAnalysis, audit: {
    status: analysis.audit?.status || "deterministic" as const,
    issues: Array.from(new Set(issues)),
    checks: Array.from(new Set([...(analysis.audit?.checks || []), "Facts locked", "Questions deduplicated", "Scope preserved", "Locations and access checked", "People and eligibility checked", "Equipment and materials checked", "Safety and licensing checked", "Schedule and capacity checked", "Routing and coordination checked", "Price and protection controlled", "Execution and closeout controlled"])),
    pipeline,
  } });
}
