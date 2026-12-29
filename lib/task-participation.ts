import { customerParticipationFromText, normalizeCustomerParticipationAnswer } from "./customer-participation";
import { recognizeHouseholdItems } from "./household-catalog";
import type { CustomerTaskBlock, CustomerTaskContribution, JobIntelligence, PlannerAnalysis, PlannerQuestion, TaskPrimitive } from "./planner";

type Stream = JobIntelligence["workstreams"][number];

export function taskHelpAnswerKey(blockId: string) {
  return "customer_help__" + blockId.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 45);
}

export function isTaskHelpAnswer(id: string) {
  return id === "customer_help" || /^customer_help__[a-z0-9_]{1,45}$/.test(id);
}

export function hasClearLevelCarryPath(value: unknown) {
  const route = String(value || "");
  const withoutNegatedRisks = route.replace(/\b(?:no|without|zero)\s+(?:any\s+)?(?:stairs?|steps?|tight turns?|narrow doors?)\b/gi, "");
  return /\b(?:clear|wide|unobstructed)\b/i.test(withoutNegatedRisks)
    && /\b(?:level|same floor|ground floor|no stairs)\b/i.test(route)
    && !/\b(?:stairs?|steps?|tight|narrow|limited|steep|slippery|blocked|obstructed)\b/i.test(withoutNegatedRisks)
    && !/\b(?:not|isn't|is not)\s+(?:completely\s+)?clear\b|\b(?:maybe|not sure|unknown)\b/i.test(route);
}

export function hasKnownLimitedWeight(value: unknown, limitKg: number) {
  const answer = String(value || "");
  const weights = Array.from(answer.matchAll(/\b(\d+(?:\.\d+)?)\s*(kg|lbs?|pounds?)\b/gi), m =>
    Number(m[1]) * (m[2].toLowerCase() === "kg" ? 1 : 0.454),
  );
  return weights.length > 0 && Math.min(...weights) > 0 && Math.max(...weights) <= limitKg
    && !/\b(?:not sure|unknown|at least|over|more than|or more|each part)\b/i.test(answer);
}

const keywords: Readonly<Record<string, RegExp>> = {
  organization: /\b(?:sort(?:ing)?|label(?:ing|ling)?|organiz(?:e|ing)|organi[sz]ation|declutter(?:ing)?)\b/i,
  transport_handling: /\b(?:couch|sofa|dresser|table|chair|boxes|carry(?:ing)?|mov(?:e|ing)|lift(?:ing)?)\b/i,
};

function volunteeredChoice(source: string, stream: Stream) {
  const terms = keywords[stream.domain];
  if (!terms) return;
  const relevant = source.split(/[.!?;\n]+|\b(?:then|afterwards|also|but)\b/i).filter(part =>
    terms.test(part) &&
    (!/\bboxes\b/i.test(stream.title) || /\b(?:boxes|box|boîtes)\b/i.test(part)) &&
    (!/\b(?:couch|sofa)\b/i.test(stream.title) || /\b(?:couch|sofa|divan)\b/i.test(part)) &&
    !/\b(?:pick\s*up|load|unload|deliver|transport)\b/i.test(part),
  );
  return customerParticipationFromText(relevant.join(". "));
}

function contributionFor(
  analysis: PlannerAnalysis,
  stream: Stream,
  phases: TaskPrimitive[],
  localHandlingCount: number,
): CustomerTaskContribution | undefined {
  const { extractedAnswers: answers } = analysis;
  const scopedPhases = phases.filter(phase => stream.phaseIds.includes(phase.id));
  if (!scopedPhases.length || /^(?:licensed_professional|regulated_care_provider|specialist_only)$/.test(stream.qualification)
    || scopedPhases.some(phase => /^(?:licensed_professional|regulated_care_provider|specialist_only)$/.test(phase.qualification || ""))) return;

  if (stream.domain === "organization" && stream.minimumCrew === 1) {
    const prepMinutes = scopedPhases
      .filter(phase => /^(?:organization_sort|organization_store)$/.test(phase.id))
      .reduce((total, phase) => total + Math.floor(phase.unitMinutes / 3), 0);
    if (!prepMinutes || /\b(?:hazardous|sharps|biohazard|chemical spill)\b/i.test(String(answers.organization_heavy_items || stream.title))) return;
    return {
      description: "Sort and label small, lightweight items at a table. The helper handles lifting, moving and final placement.",
      paidCrew: 1,
      paidMinutesSaved: prepMinutes,
    };
  }

  if (stream.domain !== "transport_handling" || stream.serviceGroup === "transport" || stream.minimumCrew > 2
    || !scopedPhases.some(phase => /^onsite_(?:box|handling)_/.test(phase.id))
    || scopedPhases.some(phase => phase.workAction === "pickup" || phase.workAction === "delivery")) return;
  const path = answers[`handling_access__${stream.id}`] ?? (localHandlingCount === 1 ? answers.handling_access : undefined);
  const [item] = recognizeHouseholdItems(stream.title);
  const weight = answers[`handling_size_weight__${stream.id}`]
    ?? (localHandlingCount === 1 ? answers.handling_size_weight ?? (item && answers[`${item.id}_details`]) : undefined);
  const handlingDescription = `${stream.title.replace(/sofa or sectional/gi, "sofa")} ${weight || ""} ${answers.handling_contents || ""}`;
  const explicitlyAwkward = analysis.sourceText.split(/[.!?;\n]+|\b(?:then|afterwards|also)\b/i).some(part =>
    /\b(?:sleeper sofa|sectional|oversized|awkward|fragile|valuable)\b/i.test(part)
    && item && recognizeHouseholdItems(part).some(candidate => candidate.id === item.id),
  );
  if (!hasClearLevelCarryPath(path)
    || explicitlyAwkward
    || /\b(?:sleeper|sectional|oversized|awkward|appliance|dishwasher|fragile|valuable|glass|piano|hazardous)\b/i.test(handlingDescription)) return;
  if (stream.minimumCrew === 2 && hasKnownLimitedWeight(weight, 25)) {
    const paidMinutesSaved = scopedPhases
      .filter(phase => phase.minimumCrew === 2)
      .reduce((total, phase) => total + phase.unitMinutes, 0);
    if (paidMinutesSaved) return {
      description: "Help the executor carry the agreed item on the confirmed clear, level path. The executor checks conditions and leads the move.",
      paidCrew: 1,
      paidMinutesSaved,
    };
  }
  if (stream.minimumCrew === 1 && /\bbox(?:es)?\b/i.test(handlingDescription)
    && hasKnownLimitedWeight(weight, 10)
    && /\b(?:ordinary household items|clothes|linens|lightweight contents)\b/i.test(String(answers.handling_contents || ""))) {
    const paidMinutesSaved = scopedPhases
      .filter(phase => /^onsite_(?:box|handling)_(?:assess|finish)/.test(phase.id))
      .reduce((total, phase) => total + Math.floor(phase.unitMinutes / 3), 0);
    if (paidMinutesSaved >= 5) return {
      description: "Label light boxes and clear loose items from the same-level path. The helper handles carrying and placement.",
      paidCrew: 1,
      paidMinutesSaved,
    };
  }
}

export function planTaskParticipation(
  analysis: PlannerAnalysis,
  taskBlocks: CustomerTaskBlock[],
  workstreams: Stream[],
  primitives: TaskPrimitive[],
) {
  const localHandlingCount = workstreams.filter(stream => stream.domain === "transport_handling" && stream.serviceGroup !== "transport").length;
  const candidates = analysis.rulesGate?.status === "blocked" ? [] : workstreams.flatMap(stream => {
    const block = taskBlocks.find(candidate => candidate.workstreamIds.includes(stream.id));
    const contribution = contributionFor(analysis, stream, primitives, localHandlingCount);
    return block && contribution ? [{ stream, block, contribution }] : [];
  });
  const questions: PlannerQuestion[] = [];
  const contributions = new Map<string, CustomerTaskContribution>();
  const scoped = taskBlocks.length > 1;
  const askedForHelp = /\b(?:help|assist|extra (?:pair of |set of )?hands?)\b/i.test(analysis.sourceText);
  const orderChoice = normalizeCustomerParticipationAnswer(analysis.extractedAnswers.customer_help);
  for (const { stream, block, contribution } of candidates) {
    const id = taskHelpAnswerKey(block.id);
    const explicit = normalizeCustomerParticipationAnswer(analysis.extractedAnswers[id])
      ?? (scoped ? volunteeredChoice(analysis.sourceText, stream) : orderChoice);
    if (explicit === true) {
      contributions.set(stream.id, contribution);
      continue;
    }
    if (scoped && explicit === undefined && orderChoice !== false && askedForHelp && !questions.some(question => question.id === id)) {
      questions.push({
        id,
        taskBlockId: block.id,
        label: `Would you like to take part in this step: ${block.title}?`,
        help: `${contribution.description} Choose yes if you can be there during this step.`,
        type: "boolean",
        required: true,
      });
    }
  }
  return { questions, contributions, replacesOrderQuestion: scoped && candidates.length > 0 };
}
