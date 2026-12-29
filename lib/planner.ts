import { customerParticipationFromText } from "./customer-participation";
import { enrichHandlingAndDelivery, type HandlingAndDelivery } from "./handling-delivery";
import { readRecurringVisitWindow, readServiceRecurrence, type ServiceRecurrence } from "./recurrence";
export { customerParticipationFromText, normalizeCustomerParticipationAnswer } from "./customer-participation";

export type JobCategory = "moving" | "installation" | "cleaning" | "elder_support" | "general";

export type PlannerQuestion = {
  id: string;
  label: string;
  help?: string;
  type: "text" | "choice" | "boolean";
  options?: string[];
  required?: boolean;
  taskBlockId?: string;
};

export type CustomerTaskBlock = {
  id: string;
  sequence: number;
  title: string;
  workstreamIds: string[];
};

export type CustomerTaskContribution = {
  description: string;
  paidCrew: number;
  paidMinutesSaved: number;
};

export type RulesGateDomain = "request" | "scope" | "locations" | "people" | "equipment" | "safety" | "schedule" | "routing" | "commercial" | "execution";

export type RulesGateIssue = {
  code: string;
  domain: RulesGateDomain;
  severity: "information" | "warning" | "block";
  title: string;
  detail: string;
  questionId?: string;
};

export type RulesGateResult = {
  version: string;
  status: "blocked" | "needs_information" | "cleared";
  riskLevel: "standard" | "elevated" | "high";
  providerClass: "general_helper" | "skilled_executor" | "licensed_professional" | "regulated_care_provider" | "specialist_only";
  requestedPaidCrew?: number;
  requestedTotalCrew?: number;
  requestedTrades?: string[];
  summary: string;
  issues: RulesGateIssue[];
  safeguards: string[];
  domains: Array<{ id: RulesGateDomain; label: string; status: "pass" | "attention" | "blocked"; detail: string }>;
};

export type PlannerAnalysis = {
  decisionState?: import("./planning-decisions").PlanningDecisions;
  category: JobCategory;
  title: string;
  summary: string;
  safetyNote: string;
  questions: PlannerQuestion[];
  answeredQuestions?: Pick<PlannerQuestion, "id" | "label" | "taskBlockId">[];
  extractedAnswers: Record<string, string | boolean>;
  tasks: string[];
  taskBlocks?: CustomerTaskBlock[];
  compoundTaskPlan?: true;
  twoLegRoute?: true;
  localTaskModel?: string;
  aiAssisted?: true;
  planningNotes?: Record<string, string>;
  questionGuidance?: Record<string, string>;
  /** Exact customer clauses accepted by a local operation builder. Rechecked on every revision. */
  verifiedTaskClauses?: string[];
  operations?: import("./architect-operations").OperationDraft;
  handlingAndDelivery?: HandlingAndDelivery;
  planEdits?: Array<{ stepId: string; title: string; revision: string }>;
  planConfirmed?: boolean;
  stops: string[];
  routeNodes: RouteNode[];
  scheduleWindow: ScheduleWindow | null;
  visitSchedule?: {
    visitsPerCycle: number;
    firstDate?: string;
    requestedWindows?: string;
    attendancePhaseIds: string[];
    returnCondition: string;
  };
  preparation: PreparationStep[];
  items: string[];
  customerCanHelp: boolean | null;
  equipment: EquipmentRequirement[];
  recurrence: ServiceRecurrence;
  recommendedTeamSize: number;
  skillRequirements: string[];
  executionSteps: string[];
  understoodFacts: string[];
  estimate: { serviceMinutesPerVisit: number; travelMinutes: number; people: number; recurringVisits: string; materialsSummary: string };
  sourceText: string;
  audit: { status: "verified" | "corrected" | "deterministic"; issues: string[]; checks: string[]; pipeline?: string };
  rulesGate?: RulesGateResult;
  intelligence?: JobIntelligence;
};

export type JobFact = {
  key: string;
  label: string;
  value: string;
  source: "customer_request" | "customer_answer" | "derived";
  confidence: "confirmed" | "inferred";
};

export type TaskPrimitive = {
  id: string;
  label: string;
  quantity: number;
  unitMinutes: number;
  personMinutes: number;
  parallelizable: boolean;
  dependencies: string[];
  domain?: string;
  stage?: "preparation" | "verification";
  coordinatedByDoneeo?: true;
  lowMinutes?: number;
  highMinutes?: number;
  minimumCrew?: number;
  recommendedCrew?: number;
  qualification?: "general_helper" | "skilled_executor" | "licensed_professional" | "regulated_care_provider" | "specialist_only";
  locationIndex?: number;
  workAction?: "pickup" | "delivery" | "installation";
  itemId?: string;
  occurrence?: number;
  firstVisitOnly?: true;
};

export type ResourceGap = {
  id: string;
  name: string;
  kind: "tool" | "equipment" | "vehicle" | "material" | "consumable";
  status: "customer_confirmed" | "executor_to_verify" | "purchase_required" | "rental_fallback" | "rental_requested";
  resolution: string;
  estimatedCost: number;
};

export type JobIntelligence = {
  version: string;
  facts: JobFact[];
  primitives: TaskPrimitive[];
  resources: ResourceGap[];
  domains?: Array<{ id: string; label: string; qualification: string; phaseCount: number }>;
  workstreams: Array<{
    id: string;
    sequence: number;
    title: string;
    domain: string;
    qualification: string;
    requiredTrades?: string[];
    phaseIds: string[];
    resourceIds: string[];
    minimumCrew: number;
    recommendedCrew: number;
    likelyMinutes: number;
    rangeLow: number;
    rangeHigh: number;
    completionGate: string;
    serviceGroup: "transport" | "in_home" | "shared";
    assignedRole: string;
    handoffRequired: boolean;
    customerContribution?: CustomerTaskContribution;
  }>;
  fulfillment: {
    mode: "single_team" | "coordinated_specialists";
    singleCustomerOrder: true;
    rationale: string;
    groups: Array<{
      id: string;
      title: string;
      executorRole: string;
      taskSequences: number[];
      vehicleRequired: boolean;
      handoffAfterTask: number | null;
    }>;
  };
  manpower: {
    minimum: number;
    recommended: number;
    reason: string;
    alternatives: Array<{ people: number; estimatedMinutes: number; label: string }>;
  };
  estimate: {
    ready: boolean;
    personMinutes: number;
    executionMinutes: number;
    accessMinutes: number;
    routeMinutes: number;
    bufferMinutes: number;
    totalMinutes: number;
    rangeLow: number;
    rangeHigh: number;
    equation: string;
    assumptions: string[];
  };
  confidence: {
    level: "high" | "medium" | "low";
    score: number;
    reason: string;
  };
  unresolved: string[];
};

export type RouteNode = {
  location: string;
  actions: string[];
};

export type ScheduleWindow = {
  dateLabel: string;
  arrivalTime: string;
  deadlineTime?: string;
  arrivalLabel: string;
  deadlineLabel?: string;
  /** Hard on-site access bounds from the request, distinct from an arrival commitment. */
  accessWindow?: { opensAt: string; closesAt: string };
  arrivalIsFlexible?: true;
  /**
   * Derived backward from arrivalTime when the job needs preparation. This is
   * when the executor's day starts, NOT when the customer is owed anyone on
   * site. Preparation must never push arrival later.
   */
  preparationStartTime?: string;
  preparationStartLabel?: string;
};

/**
 * Work performed before arriving at the customer: collecting equipment, buying
 * materials, picking up a rental. Executor-side by default. It becomes visible
 * to the customer only when the customer asked for the purchase or rental, so
 * that what they are paying for is legible.
 */
export type PreparationStep = {
  step: string;
  kind: "equipment" | "materials" | "rental";
  durationMinutes: number;
  /** True when the customer requested this purchase or rental. Drives customer visibility. */
  billable: boolean;
};

export type EquipmentRequirement = {
  id: string;
  name: string;
  purpose: string;
  required: boolean;
  rentalEstimate: number;
  supplyType?: "reusable" | "consumable";
  suppliedOnSite?: true;
};

const clockPattern = String.raw`(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)`;

export function normalizeIntakeForInference(sourceText: string) {
  const applianceText = /\b(?:lave[ -]vaisselle|dish\s*washer)\b/i.test(sourceText) ? sourceText
    // Translate task expressions for inference only. Keep the original request
    // and the customer’s place names in the persisted plan.
    .replace(/\b(?:aller\s+)?(?:ramasser|r[ée]cup[ée]rer|chercher|pick\s*up)\s+(?:(?:le|un|mon)\s+)?(?:lave[ -]vaisselle|dish\s*washer)\s+(?:chez|du|au|de|à)\s+/gi, "pick up the dishwasher from ")
    .replace(/\blave[ -]vaisselle\b/gi, "dishwasher")
    .replace(/\b(Costco|IKEA|Walmart|Rona)\s+à\s+([\p{L}][\p{L}-]*)/giu, "$1 $2")
    .replace(/(?:\bet\s+)?\bl['’](?:apporter|amener|emmener|emm[eè]ne|livrer)\s+(?:dans|à|en)\s+(?:(?:mon|notre|l[ea])\s+)?(?:appart(?:ement)?|condo)\b/gi, "and bring it to my apartment")
    .replace(/\bd[ée]brancher\s+l['’]ancien(?:\s+dishwasher)?\b/gi, "disconnect the existing dishwasher")
    .replace(/\binstaller\s+(?:(?:et|pis)\s+)?tester\s+le\s+nouveau(?:\s+dishwasher)?\b/gi, "install and test the new dishwasher")
    : sourceText;
  return applianceText
    .replace(/\b(?:au|sur le)\s+([2-9])(?:e|è|ieme|ième)(?:\s+[ée]tage)?\b/gi, (_phrase, floor) => "on the " + floor + (floor === "2" ? "nd" : floor === "3" ? "rd" : "th") + " floor")
    .replace(/\b(?:au\s+rez[ -]de[ -]chauss[ée]e|au\s+rez[ -]chauss[ée]e)\b/gi, "on the ground floor")
    .replace(/\bsans\s+ascenseur\b/gi, "without elevator")
    .replace(/\bavec\s+(?:un\s+)?ascenseur\b/gi, "with elevator")
    .replace(/\b(?:descendre|monter|d[ée]placer|transporter|porter)\s+(?:(?:mes|les|nos)\s+)?(\d+\s+)(?:bo[îi]tes|cartons)\s+(?:au|dans le|jusqu['’]au)\s+garage\s+(?:du|au)\s+sous[ -]sol\b/gi, "carry $1boxes to the basement garage")
    .replace(/\b(?:apr[eè]s\s+(?:ça|cela)|apr[eè]s(?=\s*,)|ensuite|puis)\b,?/gi, "then")
    .replace(/\bje\s+(?:ne\s+)?peux\s+pas\s+(?:porter|soulever|aider)\b/gi, "I cannot lift")
    .replace(/\b(?:coscto|costico|costo)\b/gi, "costco")
    .replace(/\bform(?=\s+(?:costco|ikea|walmart|home depot|rona|the (?:store|warehouse|retailer))\b)/gi, "from")
    .replace(/\bstive\b/gi, "stove")
    .replace(/\b(?:kia|ika)\b(?=\s+bouchervil(?:le)?\b)/gi, "IKEA")
    .replace(/\bbouchervile\b/gi, "Boucherville")
    .replace(/\bdishwacher\b/gi, "dishwasher")
    .replace(/\b(?:frige|refridgerator|refrigerater)\b/gi, "refrigerator")
    .replace(/\b(?:appartement|apartement|appartment|appratment)\b/gi, "apartment")
    .replace(/\bmarket\s+place\b/gi, "Marketplace")
    .replace(/\bbaught\b/gi, "bought")
    .replace(/(\b(?:pick\s*up|collect)\s+(?:(?:the|my|a)\s+)?)coach(?=\s+(?:(?:(?:i|we)\s+)?bought\s+)?(?:from|on|at)\s+(?:(?:facebook|the)\s+)?(?:marketplace|seller)\b)/gi, "$1couch")
    .replace(/\b(?:bassment|baisment)\b/gi, "basement")
    .replace(/\b(?:kistchen|kitcehn|kithcen|kichen)\b/gi, "kitchen")
    .replace(/\b(?:bathrom|bathoom|batroom)(s?)\b/gi, "bathroom$1")
    .replace(/\b(?:cleen|claen|clena|clen)(ing|ed|er|s)?\b/gi, "clean$1")
    .replace(/\b(?:cleaing|cleanning)\b/gi, "cleaning")
    .replace(/\b(?:vaccuum|vacum|vacume)\b/gi, "vacuum")
    .replace(/\b(?:mvoe|moev)\b/gi, "move")
    .replace(/\b(?:furtniture|furnture|funiture)\b/gi, "furniture")
    .replace(/\b(?:asembel|assembel|asemble)\b/gi, "assemble")
    .replace(/\b(?:asembly|assemlby)\b/gi, "assembly")
    .replace(/\b(?:isntall|instal|insall|intall)\b/gi, "install")
    .replace(/\b(?:diliver|deliever)\b/gi, "deliver")
    .replace(/\b(?:elecrical|electrial|electical)\b/gi, "electrical")
    .replace(/\b(?:plumming|plmbing)\b/gi, "plumbing")
    .replace(/\b(?:elavator|elevetor|elivator)\b/gi, "elevator")
    .replace(/\b(?:allegies|alergies|allregies)\b/gi, "allergies")
    .replace(/\bleaving room\b/gi, "living room")
    .replace(/\b(?:staturday|satuday|saterday)\b/gi, "saturday")
    .replace(/\b(?:firday|fridy)\b/gi, "friday")
    .replace(/\b(?:tomorow|tommorow)\b/gi, "tomorrow")
    .replace(/\b(?:somone|someome)\b/gi, "someone")
    .replace(/\bplz\b/gi, "please")
    .replace(/\bpreferblu\b/gi, "preferably")
    .replace(/\bmu(?=\s+apartment\b)/gi, "my")
    .replace(/\bthe\s+unstall?e?\b/gi, "then install")
    .replace(/\bunstall?e?\b/gi, "install")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeClock(hourText: string, minuteText: string | undefined, meridiemText: string) {
  const hour = Math.max(1, Math.min(12, Number(hourText)));
  const minutes = Math.max(0, Math.min(59, Number(minuteText || "0")));
  return `${hour}:${String(minutes).padStart(2, "0")} ${meridiemText.replaceAll(".", "").toUpperCase()}`;
}

function titleCaseDate(value: string) {
  return value.trim().replace(/\b\w/g, letter => letter.toUpperCase());
}

const unknownScheduleDate = "Requested Date";
const accessClock = String.raw`\d{1,2}(?::[0-5]\d|\s*h(?:\s*[0-5]\d)?)?(?:\s*[ap]\.?m\.?)?`;
const accessSite = String.raw`(?:venue|site|premises|building|on[- ]site work|salle|lieu|site|local|batiment)`;
const hardAccessCue = String.raw`(?:${accessSite}\s+(?:only\s+(?:allows?|permits?)\s+access|access\s+(?:is\s+)?(?:only|restricted)|(?:is\s+)?(?:accessible\s+only|open\s+only)|must\s+(?:happen|be\s+completed)|n['’](?:est\s+accessible|ouvre)\s+que)|(?:access|acces)\s+(?:(?:to\s+the|au|a\s+la|a\s+l['’])\s+${accessSite}\s+)?(?:(?:is|est)\s+)?(?:(?:allowed|permitted|autorise|permis|restreint)\s+)?(?:only|uniquement|seulement|restricted))`;
const hardAccessRange = new RegExp(String.raw`\b${hardAccessCue}\s*(?:[:=]\s*)?(?:(?:from|between|de|entre)\s+)?(${accessClock})\s*(?:[-–—]|\b(?:to|and|a|et)\b)\s*(${accessClock})(?![\w:])`, "i");

function foldScheduleText(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function accessClockParts(token: string) {
  const match = /^(\d{1,2})(?:\s*([:h])\s*([0-5]\d)?)?(?:\s*([ap])\.?m\.?)?$/.exec(token.trim());
  if (!match) return;
  return { hour: Number(match[1]), minute: Number(match[3] ?? 0), meridiem: match[4], separator: match[2], padded: match[1].startsWith("0") };
}

function readHardAccessWindow(source: string) {
  const folded = foldScheduleText(source);
  const range = hardAccessRange.exec(folded) ?? new RegExp(
    String.raw`\b(?:we have only|we only have|i only have|nous avons seulement)\s+(${accessClock})\s*[-–—]\s*(${accessClock})(?![\w:])`, "i",
  ).exec(folded);
  if (!range) return;
  const start = accessClockParts(range[1]);
  const end = accessClockParts(range[2]);
  if (!start || !end) return;
  const ticks = (value: typeof start) => (value.hour % 12) * 60 + value.minute;
  const enteredMeridiem = start.meridiem ?? end.meridiem;
  if (enteredMeridiem) {
    if ([start, end].some(value => value.hour < 1 || value.hour > 12 || value.separator === "h")) return;
    if ((!start.meridiem || !end.meridiem) && ticks(start) > ticks(end)) return;
  } else if (![start, end].every(value => value.hour < 24 && value.separator)
    || ![start, end].some(value => value.separator === "h" || value.hour > 12 || value.padded)) return;
  const format = (value: typeof start) => {
    const meridiem = value.meridiem ?? enteredMeridiem ?? (value.hour < 12 ? "a" : "p");
    return normalizeClock(String(value.hour % 12 || 12), String(value.minute), meridiem + "m");
  };
  const opensAt = format(start);
  const closesAt = format(end);
  return { opensAt, closesAt };
}

export function accessServiceDate(value: string) {
  const source = foldScheduleText(value);
  const iso = source.match(/\b[0-9]{4}-[0-9]{2}-[0-9]{2}\b/)?.[0];
  const canonical = iso && new Date(iso + "T12:00:00Z");
  if (canonical && Number.isFinite(canonical.valueOf()) && canonical.toISOString().slice(0, 10) === iso) return iso;
  const label = source.match(/\b(?:(?:next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|today|tomorrow|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?:\s+prochain)?|demain|aujourd['’]hui)\b/)?.[0];
  return label ? titleCaseDate(label) : undefined;
}

export function extractScheduleWindow(sourceText: string): ScheduleWindow | null {
  sourceText = normalizeIntakeForInference(sourceText);
  const accessWindow = readHardAccessWindow(sourceText);
  const visitWindow = readRecurringVisitWindow(sourceText);
  const dateMatch = sourceText.match(/\b(today|tomorrow|next\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/i);
  const dateLabel = (accessWindow && accessServiceDate(sourceText)) || titleCaseDate(dateMatch?.[1] || visitWindow?.day || unknownScheduleDate);
  const deadlineRegex = new RegExp(String.raw`\b(?:finish|complete|completed|done|end)[^.;\n]{0,35}?\b(?:before|by)\s+${clockPattern}`, "i");
  const looseDeadlineRegex = new RegExp(String.raw`\b(?:before|no later than)\s+${clockPattern}`, "gi");
  const deadlineMatch = sourceText.match(deadlineRegex) || [...sourceText.matchAll(looseDeadlineRegex)].find(match => {
    const prior = sourceText.slice(Math.max(0, match.index - 48), match.index);
    return !/\b(?:rental|equipment) return\s+(?:is\s+)?(?:due\s+)?$/i.test(prior);
  });
  const deadlineTime = deadlineMatch ? normalizeClock(deadlineMatch[1], deadlineMatch[2], deadlineMatch[3]) : accessWindow?.closesAt ?? visitWindow?.deadlineTime;

  const explicitArrivalRegex = new RegExp(String.raw`\b(?:arrive|arrival|start|starting|begin|be there|show up)\s+(?:at|by)\s+${clockPattern}`, "i");
  const datedArrivalRegex = new RegExp(String.raw`\b(?:today|tomorrow|next\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b[^.;\n]{0,30}?\bat\s+${clockPattern}`, "i");
  const shortArrival = new RegExp(String.raw`^(?:today|tomorrow|(?:next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\s+${clockPattern}\s*$`, "i");
  let arrivalMatch = sourceText.match(explicitArrivalRegex) || sourceText.match(datedArrivalRegex) || sourceText.match(shortArrival);

  if (!arrivalMatch) {
    const allAtTimes = Array.from(sourceText.matchAll(new RegExp(String.raw`\bat\s+${clockPattern}`, "gi")));
    arrivalMatch = allAtTimes.find(match => {
      const prefix = sourceText.slice(Math.max(0, (match.index || 0) - 35), match.index || 0);
      return !/(?:finish|complete|completed|done|end|before|no later than|opens?|closes?|pickup|pick up|return)\s*$/i.test(prefix);
    }) || null;
  }

  const looseStartMatch = !arrivalMatch
    ? sourceText.match(/\b(?:start|starting|begin|beginning)\s+(?:at|from)\s+(\d{1,2})(?::(\d{2}))?\b/i)
    : null;
  const datedLooseStartMatch = !arrivalMatch && !looseStartMatch
    ? sourceText.match(/\b(?:today|tomorrow|next\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b[^.;\n]{0,30}?\bat\s+(\d{1,2})(?::(\d{2}))?\b/i)
    : null;
  const arrivalTime = arrivalMatch
    ? normalizeClock(arrivalMatch[1], arrivalMatch[2], arrivalMatch[3])
    : looseStartMatch
      ? normalizeClock(looseStartMatch[1], looseStartMatch[2], "AM")
      : datedLooseStartMatch
        ? normalizeClock(datedLooseStartMatch[1], datedLooseStartMatch[2], "AM")
        : accessWindow?.opensAt ?? visitWindow?.arrivalTime ?? "";
  if (!arrivalTime && !deadlineTime) return null;
  const flexible = accessWindow && !arrivalMatch && !looseStartMatch && !datedLooseStartMatch;
  return {
    dateLabel,
    arrivalTime,
    deadlineTime,
    arrivalLabel: flexible ? `${dateLabel} · access opens at ${arrivalTime}`
      : arrivalTime ? `${dateLabel} at ${arrivalTime}` : `${dateLabel} · arrival time to confirm`,
    deadlineLabel: deadlineTime ? accessWindow && deadlineTime === accessWindow.closesAt ? `${dateLabel} · access closes at ${deadlineTime}` : `${dateLabel} by ${deadlineTime}` : undefined,
    ...(accessWindow ? { accessWindow } : {}),
    ...(flexible ? { arrivalIsFlexible: true as const } : {}),
  };
}

function cleanRouteText(value: string) {
  return value
    .split(/\b(?:I|we|the customer)\s+(?:cannot|can't|can not|won't|will not|am unable|are unable)\b|\b(?:finish|complete|completed|done|deadline)\b/i)[0]
    .split(/[.!?]\s+(?=(?:The|There|This|It|Both|All|Each|I|We|Pick|Collect|Deliver|Bring|Carry|Move|Install|Mount|Remove)\b)/i)[0]
    .split(/\b(?:then|after (?:that|this|delivery)|next)\s*,?\s+(?=(?:move|carry|lift|shift|relocate|reposition|assemble|disassemble|replace|change)\b)/i)[0]
    .split(/\b(?:both|all|each)\s+(?:tables?|items?|pieces?|objects?)\s+(?:are|is|weigh|have)\b/i)[0]
    .split(/\s+(?:and\s+)?(?:then\s+)?(?:install|instal|connect|hook\s*up|set\s*up|commission)\b/i)[0]
    .replace(/\s+(?:on\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s+at\s+\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)?(?:\s+and)?$/i, "")
    .replace(/(?:,?\s+(?:on|at)?\s*(?:the\s+)?(?:ground|street[ -]?level|\d+(?:st|nd|rd|th)?)\s+(?:floor|level)\b.*)$/i, "")
    .replace(/[,.;]?\s+(?:and\s+)?(?:then|after\s+(?:this|that)|next)$/i, "")
    .replace(/,?\s+and$/i, "")
    .replace(/\bthen\s*$/i, "")
    .replace(/^[\s,:;-]+|[\s,:;.-]+$/g, "")
    .trim();
}

function cleanItem(value: string) {
  return value
    .replace(/\b(?:already\s+)?paid\s+for\b/gi, "")
    .replace(/\b(?:already\s+)?ready\b/gi, "")
    .replace(/\b(?:and|or)\s*$/i, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s,:;-]+|[\s,:;.-]+$/g, "")
    .trim();
}

function addRouteNode(nodes: RouteNode[], location: string, action: string) {
  const normalizedLocation = cleanRouteText(location);
  if (normalizedLocation.length < 2 || isTimingFragment(normalizedLocation)) return;
  // Merge consecutive actions at the same stop, but preserve a later return
  // to that address as a new route node. This keeps A → B → A continuity.
  const existing = nodes.at(-1)?.location.toLowerCase() === normalizedLocation.toLowerCase() ? nodes.at(-1) : undefined;
  if (existing) {
    if (!existing.actions.some(value => value.toLowerCase() === action.toLowerCase())) existing.actions.push(action);
    return;
  }
  nodes.push({ location: normalizedLocation, actions: [action] });
}

function installsCarriedItem(clause: string) {
  return /\b(?:install|instal|connect|hook[-\s]*up|set\s*up|commission)(?:\s+and\s+test)?\s+(?:it|them|this|that|the\s+(?:item|unit|appliance))\b/i.test(withoutNegatedApplianceActions(clause));
}

export function deriveRouteNodes(sourceText: string): RouteNode[] {
  const actionMatches = Array.from(sourceText.matchAll(/\b(?:pick\s*up|collect|deliver|drop\s*off|take|taking|bring)\b/gi));
  if (!actionMatches.length) return [];
  const nodes: RouteNode[] = [];
  let carriedItem = "item";

  actionMatches.forEach((match, index) => {
    const start = match.index || 0;
    const end = index + 1 < actionMatches.length ? actionMatches[index + 1].index || sourceText.length : sourceText.length;
    const clause = sourceText.slice(start, end).replace(/^[\s,;]+|[\s,;]+$/g, "").trim();
    const verb = match[0].toLowerCase().replace(/\s+/g, " ");

    if (/^(?:pick up|pickup|collect)$/.test(verb)) {
      const parts = clause.match(/^(?:pick\s*up|collect)\s+(.+?)\s+(?:at|from)\s+(.+)$/i);
      if (!parts) {
        const localPickup = clause.match(/^(?:pick\s*up|collect)\s+(.+)$/i);
        const localItem = cleanItem(localPickup?.[1] || "");
        if (localItem && nodes.length) {
          carriedItem = localItem;
          const previous = nodes[nodes.length - 1];
          const pickupAction = `Pick up ${localItem}`;
          if (!previous.actions.some(action => action.toLowerCase() === pickupAction.toLowerCase())) previous.actions.push(pickupAction);
        }
        return;
      }
      carriedItem = cleanItem(parts[1]) || carriedItem;
      addRouteNode(nodes, parts[2], `Pick up ${carriedItem}`);
      return;
    }

    if (/^(?:deliver|drop off|bring)$/.test(verb)) {
      const parts = clause.match(/^(?:deliver|drop\s*off|bring)\s+(.+?)\s+to\s+(.+)$/i);
      if (!parts) return;
      const rawItem = cleanItem(parts[1]);
      const item = /^(?:it|them|this|that|the item)$/i.test(rawItem) ? carriedItem : rawItem || carriedItem;
      carriedItem = item;
      addRouteNode(nodes, parts[2], `Deliver ${item}`);
      if (installsCarriedItem(clause)) addRouteNode(nodes, parts[2], `Install ${item}`);
      return;
    }

    if (/^(?:take|taking)$/.test(verb)) {
      const parts = clause.match(/^(?:take|taking)(?:\s+out)?\s+(.+?)\s+to\s+(.+)$/i);
      if (!parts) return;
      const item = cleanItem(parts[1]) || "item";
      if (nodes.length) {
        const previous = nodes[nodes.length - 1];
        const pickupAction = `Pick up ${item}`;
        if (!previous.actions.some(action => action.toLowerCase() === pickupAction.toLowerCase())) previous.actions.push(pickupAction);
      }
      carriedItem = item;
      addRouteNode(nodes, parts[2], `Deliver ${item}`);
      if (installsCarriedItem(clause)) addRouteNode(nodes, parts[2], `Install ${item}`);
    }
  });

  return nodes;
}

/**
 * Contextual-typing helper. `[...].filter(...)` types the array literal BEFORE the
 * function's return annotation applies, which widens `supplyType` from its union to
 * `string`. Passing the literal through a typed parameter restores narrowing without
 * an `as` cast.
 */
const equipmentList = (items: EquipmentRequirement[]): EquipmentRequirement[] => items;

function equipmentFor(category: JobCategory, text: string): EquipmentRequirement[] {
  if (category === "cleaning") return equipmentList([
    { id: "vacuum", name: "Vacuum cleaner", purpose: "Vacuum bedrooms and common areas before floor cleaning", required: true, rentalEstimate: 20, supplyType: "reusable" },
    { id: "mop", name: "Mop and bucket", purpose: "Wash suitable hard floors", required: true, rentalEstimate: 12, supplyType: "reusable" },
    { id: "microfiber", name: "Microfiber cloth set", purpose: "Dust and wipe surfaces without cross-contamination", required: true, rentalEstimate: 8, supplyType: "consumable" },
    { id: "bathroom_cleaner", name: "Bathroom cleaner", purpose: "Clean and disinfect the two bathrooms", required: /bathroom/i.test(text), rentalEstimate: 7, supplyType: "consumable" },
    { id: "kitchen_degreaser", name: "Kitchen degreaser", purpose: "Clean kitchen work surfaces and cooking residue", required: /kitchen/i.test(text), rentalEstimate: 7, supplyType: "consumable" },
    { id: "floor_cleaner", name: "Floor cleaner", purpose: "Clean floors using a surface-compatible product", required: /floor/i.test(text), rentalEstimate: 6, supplyType: "consumable" },
    { id: "gloves_bags", name: "Gloves and waste bags", purpose: "Safe handling and removal of routine household waste", required: true, rentalEstimate: 6, supplyType: "consumable" },
  ]).filter(item => item.required);
  if (category === "moving") return equipmentList([
    { id: "vehicle", name: /small|chair|box/i.test(text) ? "Pickup truck or cargo van" : "Cargo van or moving truck", purpose: "Transport every listed item between stops", required: true, rentalEstimate: 75 },
    { id: "straps", name: "Moving straps", purpose: "Secure furniture during transport", required: true, rentalEstimate: 10 },
    { id: "blankets", name: "Protective blankets", purpose: "Prevent surface and furniture damage", required: true, rentalEstimate: 12 },
    { id: "dolly", name: "Furniture dolly", purpose: "Move heavy items safely", required: true, rentalEstimate: 18 },
  ]);
  if (category === "installation") return equipmentList([
    { id: "drill", name: "Drill and bit set", purpose: "Assembly and secure installation", required: true, rentalEstimate: 18 },
    { id: "level", name: "Level and measuring kit", purpose: "Accurate placement and alignment", required: true, rentalEstimate: 8 },
    { id: "anchors", name: "Task-appropriate anchors", purpose: "Secure mounting for the identified surface", required: true, rentalEstimate: 12 },
    { id: "stud_finder", name: "Stud finder", purpose: "Locate safe wall fixing points", required: /wall|mount|secure|shelf|tv/i.test(text), rentalEstimate: 10 },
  ]).filter(item => item.required);
  if (category === "elder_support") return equipmentList([
    { id: "transport", name: "Suitable transportation", purpose: "Complete errands and deliveries in the work order", required: /grocer|errand|pickup|deliver/i.test(text), rentalEstimate: 35 },
  ]).filter(item => item.required);
  return equipmentList([
    { id: "toolkit", name: "General task toolkit", purpose: "Complete the requested practical work", required: true, rentalEstimate: 15 },
    { id: "ppe", name: "Task-appropriate safety equipment", purpose: "Protect the provider and work area", required: true, rentalEstimate: 10 },
  ]);
}

const commonTiming: PlannerQuestion = {
  id: "schedule",
  label: "When should this happen?",
  help: "A date, time window, or level of urgency is enough.",
  type: "text",
  required: true,
};

const questionSets: Record<JobCategory, PlannerQuestion[]> = {
  moving: [
    { id: "pickup_address", label: "Pickup address", type: "text", required: true },
    { id: "service_address", label: "Delivery address", type: "text", required: true },
    { id: "item", label: "What is being moved?", help: "Include approximate size or weight if known.", type: "text", required: true },
    { id: "floor", label: "Delivery access", type: "choice", options: ["Ground floor", "2nd floor", "3rd floor", "4th+ floor"], required: true },
    { id: "elevator", label: "Is there a usable elevator?", type: "boolean" },
    { id: "straps", label: "Do you already have moving straps?", type: "boolean" },
    commonTiming,
  ],
  installation: [
    { id: "service_address", label: "Installation address", type: "text", required: true },
    { id: "item", label: "What needs to be assembled or installed?", type: "text", required: true },
    { id: "mounting", label: "Does it attach to a wall or ceiling?", type: "boolean" },
    { id: "utilities", label: "Does it involve electricity, gas, or plumbing?", type: "boolean", help: "Regulated connections may require a licensed professional." },
    { id: "materials", label: "Are all parts and mounting materials available?", type: "boolean" },
    { id: "instructions", label: "Do you have the instructions or product model?", type: "boolean" },
    commonTiming,
  ],
  cleaning: [],
  elder_support: [
    { id: "service_address", label: "Where will support be provided?", type: "text", required: true },
    { id: "tasks", label: "What support is needed?", help: "For example: groceries, companionship, meal preparation, or a wellness visit.", type: "text", required: true },
    { id: "independent", label: "Can the person walk and manage daily activities independently?", type: "boolean" },
    { id: "personal_care", label: "Is bathing, dressing, lifting, or other personal care requested?", type: "boolean" },
    { id: "medication", label: "Is medication administration requested?", type: "boolean" },
    { id: "cognitive", label: "Is specialized dementia or cognitive support required?", type: "boolean" },
    { id: "frequency", label: "Is this one visit or recurring support?", type: "choice", options: ["One visit", "Weekly", "Twice weekly", "Other recurring"], required: true },
    commonTiming,
  ],
  general: [
    { id: "task_details", label: "What would you like Doneeo to help you get done?", type: "text", required: true },
    { id: "service_address", label: "Where is the work needed?", type: "text", required: true },
    { id: "tools", label: "Do you have the required tools or equipment?", type: "boolean" },
    { id: "regulated", label: "Could this require a licence or certified professional?", type: "boolean" },
    commonTiming,
  ],
};

export function questionsFor(category: JobCategory) {
  return questionSets[category];
}

function stopAccessQuestions(stops: string[]): PlannerQuestion[] {
  const route = stops.length ? stops : ["Pickup location", "Delivery location"];
  return route.flatMap<PlannerQuestion>((stop, index) => {
    const number = index + 1;
    const role = index === 0 ? "PICKUP" : index === route.length - 1 ? "FINAL DELIVERY" : `STOP ${number}`;
    const retailerPickup = index === 0 && /\b(?:costco|ikea|walmart|home depot|rona|store|shop|retailer|warehouse)\b/i.test(stop);
    if (retailerPickup && route.length > 2) return [];
    if (retailerPickup) return [{ id: `stop_${number}_vehicle_access`, label: `${role} · Is there a designated loading or merchandise-pickup area?`, help: `${stop} — include the bay, parking instructions or retailer collection process if known.`, type: "choice" as const, options: ["Yes — designated loading area", "Regular parking only", "Not sure"], required: true }];
    if (route.length > 2) return [{
      id: `stop_${number}_access`,
      label: `${role} · What access conditions affect carrying time?`,
      help: `${stop} — give the floor, stairs or elevator, and whether the vehicle can stop near the entrance.`,
      type: "text" as const,
      required: true,
    }];
    return [
      { id: `stop_${number}_floor`, label: `${role} · What floor is the item on?`, help: `${stop} — include basement or ground floor.`, type: "choice" as const, options: ["Basement", "Ground floor", "2nd floor", "3rd floor", "4th+ floor"], required: true },
      { id: `stop_${number}_elevator`, label: `${role} · Is there a usable elevator?`, help: "This changes handling time and team size for this location only.", type: "boolean" as const, required: true },
      { id: `stop_${number}_vehicle_access`, label: `${role} · Can the vehicle stop close to the entrance?`, help: "Consider loading zones, parking restrictions, gates and long walking distances.", type: "choice" as const, options: ["Yes — close access", "Limited access", "No — remote parking"], required: true },
    ];
  });
}

function routeStopPosition(sourceText: string, stop: string, index: number) {
  const streetNumber = stop.match(/\b\d{1,6}\b/)?.[0];
  if (streetNumber) {
    const match = new RegExp(`\\b${streetNumber}\\b`, "i").exec(sourceText);
    if (match?.index !== undefined) return match.index;
  }
  const words = stop.match(/[A-Za-zÀ-ÖØ-öø-ÿ]{4,}/g) || [];
  for (const word of words) {
    const position = sourceText.toLowerCase().indexOf(word.toLowerCase());
    if (position >= 0) return position;
  }
  return index * Math.max(1, Math.floor(sourceText.length / 3));
}

/** Returns the part of the request that belongs to one route stop. */
function stopContext(sourceText: string, stops: string[], index: number) {
  const positions = stops.map((stop, stopIndex) => routeStopPosition(sourceText, stop, stopIndex));
  const current = positions[index] ?? 0;
  const next = index < positions.length - 1 ? positions[index + 1] : sourceText.length;
  const start = Math.max(0, current);
  const end = Math.min(sourceText.length, Math.max(current + 1, next));
  return sourceText.slice(start, end);
}

function contextHasFloor(context: string) {
  return /\bground[ -]?floor\b|\b(?:floor|level)\s*(?:#\s*)?\d+\b|\b\d+(?:st|nd|rd|th)?\s*(?:floor|level)\b|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+flights?\s+of\s+stairs?\b/i.test(context);
}

function contextMakesElevatorIrrelevant(context: string) {
  return /\bground[ -]?floor\b|\bstreet[ -]?level\b/i.test(context);
}

export function deriveStopAccessNote(sourceText: string, stops: string[], index: number) {
  const context = `${stopContext(sourceText, stops, index)} ${stops[index] || ""}`;
  const details: string[] = [];
  const floor = /\bbasement\b/i.test(stops[index] || "") ? "Basement"
    : context.match(/\bground[ -]?floor\b|\bstreet[ -]?level\b|\b(?:floor|level)\s*(?:#\s*)?\d+\b|\b\d+(?:st|nd|rd|th)?\s*(?:floor|level)\b/i)?.[0];
  const stairs = context.match(/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+flights?\s+of\s+stairs?\b/i)?.[0];
  const elevator = context.match(/\b(?:no|without)\s+(?:usable\s+)?elevator\b|\b(?:has|with|there is|usable)\s+(?:an?\s+)?elevator\b/i)?.[0];
  if (floor) details.push(floor);
  if (stairs) details.push(stairs);
  if (elevator) details.push(elevator);
  if (contextMakesElevatorIrrelevant(context) && !elevator) details.push("Elevator not required");
  return details.length ? details.join(" · ") : "Access details to confirm";
}

function contextualQuestions(category: JobCategory, text: string, recurring: boolean, stops: string[]): PlannerQuestion[] {
  if (category === "elder_support") {
    return [
      { id: "service_address", label: "What is your father’s service address?", help: "Used to match a nearby provider and estimate travel.", type: "text", required: true },
      ...(!/(monday|tuesday|wednesday|thursday|friday|saturday|sunday|morning|afternoon|evening|\d{1,2}\s*(?:am|pm))/i.test(text) ? [{ id: "preferred_visits", label: recurring ? "Which days and visit windows work best?" : "What day and time works best?", type: "text" as const, required: true }] : []),
      { id: "grocery_method", label: "How should groceries be ordered and paid for?", type: "choice", options: ["Provider shops from my list", "Order prepared for pickup", "Decide with my father"], required: true },
      { id: "visit_update", label: "What should the visit update include?", type: "choice", options: ["Completion note", "Note and photos", "Phone call after each visit"], required: true },
      { id: "home_access", label: "How will the provider enter or meet your father?", help: "Doorbell, concierge, key arrangement, or your father answers.", type: "text", required: true },
      { id: "emergency_contact", label: "Who should Doneeo contact if something prevents the visit?", help: "Name and test phone number for this prototype.", type: "text", required: true },
      { id: "preferred_provider", label: "For recurring visits, do you prefer the same provider each time?", type: "choice", options: ["Yes, same provider", "Same provider plus backup", "No preference"], required: true },
    ];
  }
  if (category === "moving") return [
    { id: "pickup_address", label: "Exact pickup address", type: "text", required: true },
    { id: "service_address", label: "Exact final delivery address", type: "text", required: true },
    { id: "item", label: "What is being moved?", help: "Include approximate dimensions or weight if known.", type: "text", required: true },
    ...stopAccessQuestions(stops),
    { id: "pickup_contact_help", label: "Can the pickup contact safely help load?", help: "This is separate from whether the customer can help at delivery.", type: "boolean", required: true },
    commonTiming,
  ];
  if (category === "installation") return [
    { id: "service_address", label: "What is the office installation address?", help: "Required for provider and rental-route estimates.", type: "text", required: true },
    ...(/shel|wall|mount/i.test(text) ? [{ id: "wall_type", label: "What type of wall will the shelves be mounted on?", help: "Drywall, concrete, brick, or unknown—this determines anchors and drilling equipment.", type: "choice" as const, options: ["Drywall", "Concrete or brick", "Unknown"], required: true }] : []),
    { id: "fasteners", label: "Are shelf brackets, anchors and fasteners included?", help: "Doneeo can add missing consumable materials to the work order.", type: "choice", options: ["All included", "Some may be missing", "I don’t know"], required: true },
    { id: "instructions", label: "Are assembly instructions or product models available?", type: "boolean", required: false },
    ...(/packaging|boxes|cleanup|remove/i.test(text) ? [{ id: "packaging_destination", label: "Where should the removed packaging go?", type: "choice" as const, options: ["Building recycling area", "Provider takes it away", "Leave stacked onsite"], required: true }] : []),
    { id: "site_access", label: "Are there loading, elevator or parking restrictions for the team?", help: "Enter “none” if access is unrestricted.", type: "text", required: true },
  ];
  if (category === "cleaning") return [
    { id: "service_address", label: "What is the cleaning address?", help: "Used to match a nearby cleaner and estimate travel.", type: "text", required: true },
    commonTiming,
    { id: "cleaning_scope", label: "Which rooms or areas should be cleaned?", help: "Include any areas to skip or tasks that need special attention.", type: "text", required: true },
    { id: "cleaning_depth", label: "What level of cleaning do you need?", type: "choice", options: ["Standard clean", "Deep clean", "Move-in or move-out clean", "Other"], required: true },
    { id: "surface_notes", label: "Are there delicate surfaces, allergies or products that must be avoided?", help: "Enter “none” if there are no restrictions.", type: "text", required: true },
    { id: "home_access", label: "How will the cleaner access the house?", help: "Someone home, lockbox, concierge, or another arrangement.", type: "text", required: true },
    { id: "pets", label: "Will any pets be present during cleaning?", type: "boolean", required: false },
  ];
  return questionSets.general;
}

const streetTypePattern = /\b(?:av(?:e(?:nue)?)?|avenue|rue|street|st|road|rd|boulevard|blvd|chemin|ch|place|drive|dr|lane|ln|court|ct|route|rang|terrasse|way|crescent|cres)\b/i;
const countedObjectPattern = /^\d+(?:\.\d+)?\s*(?:boxes?|box|items?|desks?|chairs?|shelves?|rooms?|bedrooms?|bathrooms?|kitchens?|people|persons?|helpers?|workers?|executors?|flights?|steps?|doors?|appliances?|pieces?|kg|lb|lbs|pounds?|minutes?|mins?|hours?|hrs?|feet|ft|inches?|m²|sq\.?\s*(?:ft|m))\b/i;

function isTimingFragment(location: string) {
  return /^(?:\d{1,2}(?::\d{2})?\s*(?:[ap](?:\.?m\.?)?)?\.?$|(?:today|tomorrow|(?:next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))(?:\s+(?:morning|afternoon|evening))?$)/i.test(location);
}

/**
 * Extract only plausible civic addresses. The look-ahead intentionally finds
 * overlapping number-led candidates, so a quantity or time earlier in the
 * sentence cannot swallow a later real address (for example: “15 boxes … at
 * 12395 av Roland Paradis”).
 */
export function extractStreetAddresses(sourceText: string) {
  const candidatePattern = /(?=(?<![:\d])\b(\d{1,6}\s+[A-Za-zÀ-ÖØ-öø-ÿ0-9'’.-]+(?:\s+[A-Za-zÀ-ÖØ-öø-ÿ0-9'’.-]+){0,7}))/g;
  const matches = Array.from(sourceText.matchAll(candidatePattern));
  const addresses = matches.flatMap(match => {
    const raw = String(match[1] || "").trim();
    if (!raw || /^\d{1,2}\s+(?:a\.?m\.?|p\.?m\.?)(?:\s|$)/i.test(raw) || countedObjectPattern.test(normalizeIntakeForInference(raw))) return [];

    const trimmed = raw
      .split(/\s+\b(?:today|tomorrow|next|this|every|before|after|then|deliver|drop|install|instal|connect|assemble|move|carry|pick)\b/i)[0]
      .replace(/\s+and$/i, "")
      .replace(/[\s,;:.-]+$/g, "")
      .trim();
    if (!trimmed) return [];

    const index = match.index || 0;
    const prefix = sourceText.slice(Math.max(0, index - 48), index);
    const hasAddressContext = /(?:\b(?:at|address|located at|location|apartment|office|house|home)\s*)$/i.test(prefix);
    return streetTypePattern.test(trimmed) || hasAddressContext ? [trimmed] : [];
  });

  return addresses.filter((address, index, all) => all.findIndex(candidate => candidate.toLowerCase() === address.toLowerCase()) === index);
}

function providedStreetAddresses(sourceText: string) {
  return extractStreetAddresses(sourceText);
}

export const sofaStopAddressIds = ["stop_1_address", "stop_2_address"] as const;

export function confirmedSofaStopAddress(value: unknown) {
  return typeof value === "string" && extractStreetAddresses(value.trim()).length > 0 ? value.trim() : undefined;
}

export function marketplaceSofaIntake(analysis: Pick<PlannerAnalysis, "sourceText" | "extractedAnswers" | "twoLegRoute">) {
  if (analysis.twoLegRoute) return;
  const source = normalizeIntakeForInference(analysis.sourceText);
  const deliveryVerb = /\b(?:bring|deliver|drop\s*off|take|carry)\b[^.;\n]{0,100}\bto\b/i;
  const delivery = deliveryVerb.exec(source);
  if (!delivery) return;
  const pickupText = source.slice(0, delivery.index);
  if (!/\b(?:pick\s*up|collect)\b[^.;\n]{0,110}\b(?:sofa|couch|sectional|loveseat)\b/i.test(pickupText)
    || !/\b(?:marketplace|seller)\b/i.test(pickupText)) return;
  const deliveryText = source.slice(delivery.index);
  const parsedStops = deriveRouteNodes(pickupText + deliveryText.replace(/^(?:carry|take)\b/i, "bring"));
  if (parsedStops.length > 2 || parsedStops.reduce((count, node) => count + node.actions.filter(action => /^pick\s*up\b/i.test(action)).length, 0) > 1) return;

  const answers = analysis.extractedAnswers;
  const parsedPickup = parsedStops.find(node => node.actions.some(action => /^pick\s*up\b/i.test(action)));
  const parsedDelivery = parsedStops.find(node => node.actions.some(action => /^deliver\b/i.test(action)));
  const pickup = confirmedSofaStopAddress(answers.stop_1_address ?? answers.pickup_address)
    ?? confirmedSofaStopAddress(parsedPickup?.location);
  const dropoff = confirmedSofaStopAddress(answers.stop_2_address ?? answers.delivery_address ?? answers.service_address)
    ?? confirmedSofaStopAddress(parsedDelivery?.location);
  const addressKey = (address: string) => extractStreetAddresses(address)[0].toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const sameAddress = Boolean(pickup && dropoff && addressKey(pickup) === addressKey(dropoff));
  const routeNodes: RouteNode[] = pickup && dropoff && !sameAddress ? [
    { location: pickup, actions: ["Pick up the couch"] },
    { location: dropoff, actions: ["Deliver the couch"] },
  ] : [];
  const questions: PlannerQuestion[] = [];
  const ask = (id: string, label: string, help: string, deliveryStop = false) => {
    questions.push({ id, label, help, required: true, type: "text",
      taskBlockId: `task_${deliveryStop ? 2 : 1}_transport_handling` });
  };
  const answered = (id: string) => typeof answers[id] === "string" && String(answers[id]).trim().length > 2
    && !/^(?:unknown|not sure|i don['’]?t know|n\/?a|none)$/i.test(String(answers[id]).trim());
  if (!pickup) ask("stop_1_address", "Pickup · What is the seller’s exact pickup address?", "Enter the street number, street name, city, and unit if applicable.");
  if (!dropoff || sameAddress) ask("stop_2_address", "Delivery · What is your exact delivery address?", "Enter the street number, street name, city, and your apartment or unit. Pickup and delivery are separate stops.", true);
  const dimensionsAndWeight = /\b\d+(?:\.\d+)?\s*(?:kg|lb|lbs|pounds?)\b/i.test(pickupText)
    && /\b\d+(?:\.\d+)?\s*(?:x|×)\s*\d+/i.test(pickupText);
  if (!answered("sofa_details") && !dimensionsAndWeight) ask("sofa_details", "How large and heavy is the couch?", "Give its approximate length, depth, height and weight if known. Mention removable legs or sections that come apart.");
  if (!answered("pickup_contact")) ask("pickup_contact", "Pickup · Who will hand over the couch, and how should the crew coordinate with them?", "Give the seller’s name and agreed contact method, or say if you will coordinate. Include the agreed pickup window and whether the couch is ready.");
  const pathDetails = (text: string) => /\b(?:stairs?|elevator|ground floor|no steps)\b/i.test(text)
    && /\b(?:doorway|turns?|hallway|clear path|narrow)\b/i.test(text)
    && /\b(?:parking|driveway|loading|curb)\b/i.test(text);
  if (!answered("stop_1_access") && !pathDetails(pickupText)) ask("stop_1_access", "Pickup · What is the path from the couch to the vehicle?", "Include the floor, stairs or elevator, narrow doors or turns, and where a moving vehicle can park.");
  if (!answered("stop_2_access") && !pathDetails(deliveryText)) ask("stop_2_access", "Delivery · What is the path from the vehicle to the couch’s final room?", "Include your floor, stairs or elevator, narrow doors or turns, parking, and where the couch should go.", true);
  return { questions, routeNodes, sameAddress };
}

export function withoutNegatedApplianceActions(source: string) {
  return source.replace(
    /\b(?:no|without|do\s+not|don['’]t|does\s+not\s+need|doesn['’]t\s+need|skip|sans|pas de)\s+(?:(?:any|an?|the|new)\s+)*(?:install(?:ation|ing)?|hook(?:\s+(?:it|them))?[-\s]*ups?|connect(?:ion|ions|ing)?|disconnect(?:ion|ing)?|set[-\s]*up|commission(?:ing)?|replace(?:ment)?|repair)\b/gi,
    " ",
  );
}

export function isCompositeDishwasherRequest(sourceText: string) {
  const text = normalizeIntakeForInference(sourceText).toLowerCase();
  const dishwasher = /\bdish\s*washer\b/.test(text);
  const installation = /\b(?:install|connect|hook[-\s]*up|fit)\b/.test(withoutNegatedApplianceActions(text));
  const transport = /\b(?:pick\s*up|collect|deliver|bring|transport)\b|\bfrom\b.{0,180}\bto\b/.test(text);
  const pickupWithinProperty = /\b(?:pick\s*up|collect|bring|move)\b[^.;]{0,35}\bdish\s*washer\b[^.;]{0,25}\bfrom\s+(?:(?:my|our|the)\s+)?(?:garage|basement|kitchen|storage room|upstairs|downstairs)\b/.test(text)
    && !/\b(?:another|different)\s+(?:property|building|house|apartment)\b/.test(text)
    && extractStreetAddresses(sourceText).length < 2;
  return dishwasher && installation && transport && !pickupWithinProperty;
}

function dishwasherLocation(value: unknown, pickup = false) {
  if (typeof value !== "string") return "";
  const location = cleanRouteText(value);
  if (!location || isTimingFragment(location)) return "";
  if (extractStreetAddresses(location).length) return location;
  const generic = /^(?:(?:my|our|the|a|an|some)\s+)?(?:apartment|house|home|store|shop|seller|retailer|warehouse|pickup|destination|location|address)(?:\s+(?:#\s*)?\d{1,5})?$|\b(?:not sure|don.t know|unknown|to be confirmed|somewhere)\b/i;
  return pickup && !generic.test(location) && /\p{L}+\s+\p{L}+/u.test(location) ? location : "";
}

export const dishwasherAddressIds = ["pickup_address", "service_address", "delivery_address"] as const;

export function confirmedDishwasherAddress(id: typeof dishwasherAddressIds[number], value: unknown) {
  const pickup = id === "pickup_address";
  const known = dishwasherLocation(value, pickup);
  if (known || typeof value !== "string") return known;
  // A customer can give a building number and a multi-word street name
  // without spelling out Avenue, Rue, or another street type.
  const location = cleanRouteText(value).replace(/^at\s+/i, "");
  const namedStreet = /^\d{1,6}[a-z]?\s+\p{L}[\p{L}\p{M}'’.-]+\s+\p{L}[\p{L}\p{M}'’.-]+/iu;
  return namedStreet.test(location) && !countedObjectPattern.test(location) ? location : "";
}

export function confirmedNumberedStopAddress(value: unknown) {
  const address = confirmedDishwasherAddress("delivery_address", value);
  if (address || typeof value !== "string") return address;
  const location = cleanRouteText(value);
  const namedRetailer = /\b(?:costco|ikea|walmart|home depot|rona|store|shop|retailer|warehouse)\b/i.test(location)
    && !/^(?:(?:my|our|the|a|an)\s+)?(?:costco|ikea|walmart|home depot|rona|store|shop|retailer|warehouse)$/i.test(location);
  return namedRetailer ? location : "";
}

function dishwasherDeliveryIndex(nodes: RouteNode[]) {
  return nodes.map(node => node.actions.some(action => /^(?:deliver|install)\b/i.test(action))).lastIndexOf(true);
}

function compositeDishwasherRoute(sourceText: string, existing: RouteNode[], answers: Record<string, string | boolean>) {
  sourceText = normalizeIntakeForInference(sourceText);
  const external = existing.filter(node => extractStreetAddresses(node.location).length
    || /\b(?:costco|ikea|walmart|home depot|rona|store|shop|retailer|warehouse)\b/i.test(node.location));
  if (external.length > 2) return external;
  const nodes = existing.filter(node => !/^(?:(?:my|our|the)\s+)?(?:garage|basement|kitchen|bedroom|storage room)\b/i.test(node.location)
    || extractStreetAddresses(node.location).length);
  const pickupMatch = sourceText.match(/\b(?:pick\s*up|collect)\s+(?:a\s+|the\s+)?dish\s*washer\s+(?:from|at)\s+(.+?)(?=\s+(?:and\s+)?(?:bring|deliver|transport)\s+(?:it|the\s+dish\s*washer)\s+to|,\s*(?:deliver|bring|transport)|\s+to\s+(?:my\s+)?(?:apartment|home|house))/i)
    || sourceText.match(/\b(?:pick\s*up|collect)[^.;]{0,120}?\bdish\s*washer\b[^.;]{0,90}?\s+(?:from|at)\s+(.+?)(?=\s*,?\s+(?:and\s+)?(?:then\s+)?(?:install|deliver|bring|transport)\b|\s+(?:today|tomorrow)\b|[.;]|$)/i);
  const destinationMatch = sourceText.match(/\b(?:deliver|bring|transport)(?:\s+(?:the\s+)?dish\s*washer|\s+it)?\s+to\s+(?:my\s+)?(?:apartment|home|house)?\s*(?:in|at)?\s*(.+?)(?=,?\s+(?:and\s+)?(?:then\s+)?(?:install|instal|unstall|connect|hook)|[.;]|$)/i)
    || sourceText.match(/\b(?:to|in|inside|into|install\s+(?:it|the\s+dish\s*washer)\s+at)\s+(?:(?:my|our|the)\s+)?(?:(?:apartment|home|house)\s+(?:(?:at|in)\s+)?)?(\d{1,6}\s+.+?)(?=,?\s+(?:and\s+)?(?:then\s+)?(?:install|connect|hook|on the)\b|[.;]|$)/i);
  const pickupNode = nodes.find(node => node.actions.some(action => /^pick\s*up\b/i.test(action)));
  const destinationNode = nodes[dishwasherDeliveryIndex(nodes)];
  const pickup = confirmedDishwasherAddress("pickup_address", answers.pickup_address) || dishwasherLocation(pickupMatch?.[1], true)
    || dishwasherLocation(pickupNode?.location, true);
  const destination = confirmedDishwasherAddress("service_address", answers.service_address) || confirmedDishwasherAddress("delivery_address", answers.delivery_address)
    || dishwasherLocation(destinationMatch?.[1]) || dishwasherLocation(destinationNode?.location);
  return [
    ...(pickup ? [{ location: pickup, actions: ["Pick up dishwasher"] }] : []),
    ...(destination ? [{ location: destination, actions: ["Deliver dishwasher", "Install and test dishwasher"] }] : []),
  ];
}

function enrichCompositeRequest(analysis: PlannerAnalysis): PlannerAnalysis {
  if (!isCompositeDishwasherRequest(analysis.sourceText)) return analysis;
  const alreadyStructuredByOntology = analysis.tasks.some(task => /^Pick up the dishwasher\b/i.test(task))
    && analysis.tasks.some(task => /^Install, connect and test the dishwasher\b/i.test(task));
  const source = normalizeIntakeForInference(analysis.sourceText).toLowerCase();
  const extractedAnswers = { ...analysis.extractedAnswers };
  for (const id of dishwasherAddressIds) {
    if (!confirmedDishwasherAddress(id, extractedAnswers[id])) delete extractedAnswers[id];
  }
  const routeNodes = compositeDishwasherRoute(analysis.sourceText, analysis.routeNodes || [], extractedAnswers);
  const pickup = routeNodes.findIndex(node => node.actions.some(action => /^pick\s*up\b/i.test(action)));
  const delivery = dishwasherDeliveryIndex(routeNodes);
  const destination = routeNodes[delivery]?.location || "The delivery address";
  const simpleRoute = routeNodes.length <= 2;
  const equipment: EquipmentRequirement[] = equipmentList([
    ...equipmentFor("moving", analysis.sourceText),
    { id: "appliance_dolly", name: "Appliance dolly", purpose: "Move the dishwasher safely between the vehicle and apartment", required: true, rentalEstimate: 22 },
    { id: "installation_toolkit", name: "Dishwasher installation toolkit", purpose: "Level, secure and connect the appliance to existing approved services", required: true, rentalEstimate: 18 },
    { id: "connection_parts", name: "Model-compatible connection parts", purpose: "Supply line, drain connection, power component and fittings required by the model", required: true, rentalEstimate: 45, supplyType: "consumable" },
    { id: "leak_protection", name: "Leak protection and test supplies", purpose: "Protect the work area and verify the completed water connection", required: true, rentalEstimate: 8, supplyType: "consumable" },
  ]).filter((item, index, all) => all.findIndex(candidate => candidate.id === item.id) === index);
  const irrelevantTemplateQuestion = (question: PlannerQuestion) =>
    ["pickup_address", "service_address", "delivery_address", "dishwasher_details", "item", "mounting", "utilities", "materials", "instructions", "fasteners", "mounting_materials", "site_access"].includes(question.id)
    || (simpleRoute && question.id.startsWith("stop_"));
  if (/\b(?:already\s+)?paid\b[^.]{0,100}\bready\b|\bready\b[^.]{0,100}\bpaid\b/.test(source)) extractedAnswers.retailer_pickup_status ??= "Paid and ready";
  if (/\bexisting\b[^.]{0,100}\b(?:water|drain|electrical|power)\b[^.]{0,120}\b(?:connection|hookup|supply)/.test(source) || /\bexisting (?:accessible )?(?:water,?\s*drain and (?:electrical|power)|connections?)\b/.test(source)) extractedAnswers.dishwasher_connection_scope ??= "Yes — existing connections";
  if (/\b(?:new|modified|relocat(?:e|ed|ing))\b[^.]{0,100}\b(?:water|drain|electrical|connection|hookup)/.test(source)) extractedAnswers.dishwasher_connection_scope = "New or modified connections";
  if (/\b(?:no|without)\s+(?:old|existing)\s+dish\s*washer\b|\b(?:old|existing)\s+dish\s*washer\s+(?:is\s+)?not\s+installed\b/.test(source)) extractedAnswers.old_dishwasher ??= false;
  else if (/\b(?:old|existing)\s+dish\s*washer\s+(?:is\s+)?(?:installed|onsite|in place)\b|\bdisconnect\s+(?:the\s+)?(?:old|existing)\s+dish\s*washer\b/.test(source)) extractedAnswers.old_dishwasher ??= true;
  if (/\b(?:all|required|installation)\s+(?:parts|fittings|hardware|kit)\s+(?:are\s+|is\s+)?(?:included|available|ready)\b/.test(source)) extractedAnswers.dishwasher_parts ??= "Yes — all included";
  if (/\b(?:building|condo|landlord)\s+(?:permission|approval)\s+(?:is\s+)?(?:confirmed|approved|not required)\b/.test(source)) extractedAnswers.building_permission ??= "Yes — approved";
  if (/\b(?:hardwired|hard-wired|hard wired)\b/.test(source)) extractedAnswers.dishwasher_power_connection = "Hardwired";
  else if (/\b(?:regular|standard)\s+(?:wall\s+)?(?:plug|outlet)\b|\bplug(?:s)? into\b/.test(source)) extractedAnswers.dishwasher_power_connection ??= "Plug-in outlet";
  const deliveryAccess = source.match(/\b(?:deliver|bring|transport)\s+(?:it|(?:the\s+)?dish\s*washer)\s+to\s+([^.;!?]+)/)?.[1] ?? "";
  const floor = deliveryAccess.match(/\b(?:ground floor|[2-9](?:nd|rd|th) floor)\b/)?.[0];
  if (floor) extractedAnswers.stop_2_floor ??= floor === "ground floor" ? "Ground floor" : /^[4-9]/.test(floor) ? "4th+ floor" : floor;
  if (/\b(?:no|without)\s+(?:an?\s+)?elevator\b/.test(deliveryAccess)) extractedAnswers.stop_2_elevator ??= false;
  else if (/\b(?:with|has)\s+(?:an?\s+)?elevator\b/.test(deliveryAccess)) extractedAnswers.stop_2_elevator ??= true;
  if (extractedAnswers.old_dishwasher === true && /\b(?:haul|take)\b[^.;]{0,65}\b(?:old|existing) (?:dishwasher|unit)\b[^.;]{0,35}\baway\b|\b(?:recycle|dispose of)\s+(?:the\s+)?(?:old|existing) (?:dishwasher|unit)\b/.test(source)) extractedAnswers.old_dishwasher_removal ??= "Take it away for recycling";
  const accessQuestions: PlannerQuestion[] = [
    { id: "stop_1_vehicle_access", label: "Can the pickup team park or load close to the dishwasher?", help: "Include curbside pickup, a loading bay or parking restrictions.", type: "choice", options: ["Yes — close access", "Limited access", "No — remote parking", "Not sure"], required: true },
    { id: "stop_2_floor", label: "Which floor is the delivery unit on?", help: `${destination} — the apartment number does not necessarily identify the floor.`, type: "choice", options: ["Basement", "Ground floor", "2nd floor", "3rd floor", "4th+ floor"], required: true },
    { id: "stop_2_elevator", label: "Is there a usable elevator at the delivery building?", help: "If the unit is upstairs, this affects the crew, equipment and time needed.", type: "boolean", required: true },
    { id: "stop_2_vehicle_access", label: "Can the delivery vehicle stop close to the entrance?", help: "Consider loading zones, parking restrictions and carrying distance.", type: "choice", options: ["Yes — close access", "Limited access", "No — remote parking"], required: true },
  ];
  const questions: PlannerQuestion[] = [
    ...(pickup < 0 ? [{ id: "pickup_address", label: "Where should we pick up the dishwasher?", help: "Enter a street address or the store name and branch.", type: "text" as const, required: true }] : []),
    ...(delivery < 0 ? [{ id: "service_address", label: "What is the delivery and installation address?", help: "Include the apartment or unit number if applicable.", type: "text" as const, required: true }] : []),
    ...(simpleRoute ? accessQuestions.slice(1, 3) : []),
    { id: "retailer_pickup_status", label: "Is the dishwasher ready and cleared for pickup?", help: "This prevents assigning travel before it can be released.", type: "choice", options: ["Ready for pickup", "Not ready yet", "Not sure"], required: true },
    { id: "retailer_release_details", label: "What will the team need to collect the dishwasher?", help: "Include an order reference, pickup instructions or the pickup contact.", type: "text", required: true },
    { id: "dishwasher_model", label: "What is the dishwasher model?", help: "Share a model number or product link. If you do not have it, enter the dimensions and approximate weight so we can plan transport and fit.", type: "text", required: true },
    { id: "dishwasher_connection_scope", label: "Are water, drain and electrical hookups already in place for the new dishwasher?", help: "Added or changed hookups can require an appropriately licensed professional.", type: "choice", options: ["Yes — existing connections", "New or modified connections", "Not sure"], required: true },
    { id: "dishwasher_power_connection", label: "Does the dishwasher use a plug-in outlet or a hardwired connection?", help: "Choose “Not sure” if the installer needs to verify it.", type: "choice", options: ["Plug-in outlet", "Hardwired", "Not sure"], required: true },
    { id: "dishwasher_parts", label: "Is the installation kit for this dishwasher already available?", help: "This can include the supply line, drain fittings, power component and mounting hardware.", type: "choice", options: ["Yes — all included", "No — parts needed", "Not sure"], required: true },
    { id: "old_dishwasher", label: "Is there an existing dishwasher already installed?", help: "Doneeo needs to plan safe disconnection and confirm what to do with the old unit.", type: "boolean", required: true },
    ...(extractedAnswers.old_dishwasher === true ? [{
      id: "old_dishwasher_removal", label: "What should we do with the old dishwasher after disconnecting it?", type: "choice" as const,
      options: ["Leave it in the apartment", "Move it elsewhere in the building", "Take it away for recycling"], required: true,
    }] : []),
    ...(extractedAnswers.old_dishwasher === true && extractedAnswers.old_dishwasher_removal === "Move it elsewhere in the building" ? [{
      id: "old_dishwasher_destination", label: "Where in the building should we leave the old dishwasher?", type: "text" as const, required: true,
    }] : []),
    { id: "building_permission", label: "Does the building allow this appliance installation at the requested time?", help: "Include elevator reservations, working-hour rules or required proof of insurance if applicable.", type: "choice", options: ["Yes — approved", "Permission required", "Not sure"], required: true },
    ...(simpleRoute ? [accessQuestions[0], accessQuestions[3]] : []),
    ...analysis.questions.filter(question => !irrelevantTemplateQuestion(question)),
  ];
  const tasks = [
    pickup < 0 ? "Pick up dishwasher from the confirmed collection location" : `Pick up the dishwasher at ${routeNodes[pickup].location}`,
    delivery < 0 ? "Transport and deliver dishwasher to the installation address" : `Transport and deliver the dishwasher to ${routeNodes[delivery].location}`,
    "Install dishwasher using the verified connection scope",
    "Test operation and check for leaks",
  ];
  const skillRequirements = ["Safe appliance handling and load securement", "Dishwasher installation", "Water, drain and electrical connection assessment", "Leak and operation testing"]
    .filter((skill, index, all) => all.findIndex(candidate => candidate.toLowerCase() === skill.toLowerCase()) === index);
  const executionSteps = [
    "Verify pickup readiness, dishwasher model and dimensions",
    "Confirm delivery access, connection scope, included parts and building permission",
    "Match the transport team and appropriately qualified installer; combine roles only when one provider is eligible for both",
    "Collect, protect and transport the dishwasher",
    "Deliver, position, install and test the dishwasher",
    "Record installation evidence and customer completion validation",
  ];
  return {
    ...analysis,
    category: "installation",
    title: alreadyStructuredByOntology ? analysis.title : "Dishwasher pickup, delivery and installation",
    summary: alreadyStructuredByOntology ? analysis.summary : "Doneeo will coordinate dishwasher pickup, delivery, installation and testing in one work order.",
    tasks: alreadyStructuredByOntology ? analysis.tasks : tasks,
    routeNodes,
    extractedAnswers,
    stops: routeNodes.map(node => node.location),
    items: analysis.items.some(item => /dish\s*washer/i.test(item)) ? analysis.items : [...analysis.items, "dishwasher"],
    equipment: alreadyStructuredByOntology ? analysis.equipment : equipment,
    questions: questions.filter((question, index, all) => all.findIndex(candidate => candidate.id === question.id) === index),
    recommendedTeamSize: alreadyStructuredByOntology ? analysis.recommendedTeamSize : Math.max(2, analysis.recommendedTeamSize),
    skillRequirements: alreadyStructuredByOntology ? analysis.skillRequirements : skillRequirements,
    executionSteps: alreadyStructuredByOntology ? analysis.executionSteps : executionSteps,
    safetyNote: alreadyStructuredByOntology ? analysis.safetyNote : "Doneeo separates transport eligibility from installation eligibility. Any new or modified plumbing or electrical work is routed to an appropriately licensed professional.",
    estimate: alreadyStructuredByOntology ? analysis.estimate : { ...analysis.estimate, materialsSummary: equipment.map(item => item.name).join(", ") },
    understoodFacts: [...analysis.understoodFacts, "Dishwasher pickup, delivery and installation are requested"]
      .filter((fact, index, all) => all.findIndex(candidate => candidate.toLowerCase() === fact.toLowerCase()) === index),
  };
}

function requestProvidesAddressForQuestion(question: PlannerQuestion, sourceText: string, category: JobCategory) {
  const concept = `${question.id} ${question.label}`.toLowerCase();
  if (["pickup_address", "service_address", "delivery_address"].includes(question.id) && isCompositeDishwasherRequest(sourceText)) return false;
  // A street address elsewhere in the request says nothing about this particular stop.
  if (/^stop_\d+_address$/.test(question.id)) return false;
  const isAccessQuestion = /(floor|elevator|stairs|loading|parking|access|entrance|door|gate)/.test(concept);
  const isAddressQuestion = !isAccessQuestion && /(address|where (?:is|will|should)|(?:work|service|installation|cleaning|pickup|delivery) location)/.test(concept);
  if (!isAddressQuestion) return false;

  const addresses = providedStreetAddresses(sourceText);
  if (!addresses.length) return false;

  const pickupProvided = /(?:pick\s*up|collect)[^.;\n]{0,220}\b\d{1,6}\s+[A-Za-zÀ-ÖØ-öø-ÿ]/i.test(sourceText);
  const deliveryProvided = /(?:deliver|drop|take|bring)[^.;\n]{0,220}\b\d{1,6}\s+[A-Za-zÀ-ÖØ-öø-ÿ]/i.test(sourceText);
  if (/(pickup|collection|origin)/.test(concept)) return pickupProvided;
  if (/(delivery|destination|drop|final)/.test(concept)) return deliveryProvided;

  // A service/office question is answered when the request already pairs the
  // work with a street address. Access questions remain separate and are kept.
  if (/(office|service|installation|cleaning|work|location|address)/.test(concept)) return true;
  return category !== "moving" && addresses.length > 0;
}

function hasPracticalOutcome(source: string) {
  const meaningfulWords = source.replace(/\b(?:a|about|an|any|anybody|anyone|are|asap|assistance|can|could|do|done|doneeo|for|get|have|hello|help|hey|hi|i|it|job|looking|me|my|need|now|on|our|please|problem|someone|something|somebody|some|task|thank|thanks|the|this|thing|to|today|tomorrow|urgent|us|want|we|with|work|would|you)\b/gi, "");
  return /\p{L}/u.test(meaningfulWords);
}

const cleaningArea = String.raw`(?:bedrooms?|living rooms?|basements?|dining rooms?|kitchens?|bathrooms?|garages?|(?:whole|entire) (?:house|home|apartment))`;
const cleaningAreaSpecified = new RegExp(String.raw`\b(?:clean(?:ing|s)?|vacuum|mop)\b[^.!?;]{0,85}\b${cleaningArea}\b|\b${cleaningArea}\b[^.!?;]{0,65}\b(?:cleaned|need(?:s)? cleaning)\b`);
const cleaningLevel = String.raw`(?:standard|regular|routine|deep|light|move[- ](?:in|out))`;
const explicitCleaningDepth = new RegExp(String.raw`\b${cleaningLevel}\s+clean(?:ing)?\b|^${cleaningLevel}$`, "i");
const alternativeCleaningDepth = new RegExp(String.raw`\b${cleaningLevel}(?: clean(?:ing)?)?\s+or\s+(?:(?:a|an)\s+)?${cleaningLevel}\b`, "i");

export function intakeCleaningDepth(text: string) {
  const clauses = normalizeIntakeForInference(text).replace(/’/g, "'").split(/[.!?;,]+/);
  for (const clause of clauses) {
    if (alternativeCleaningDepth.test(clause) || /\b(?:whether|maybe|possibly|unsure|uncertain)\b/i.test(clause)) continue;
    const depth = explicitCleaningDepth.exec(clause.trim());
    if (!depth) continue;
    const prefix = clause.trim().slice(0, depth.index);
    if (/\b(?:no|not|without|never|don't|doesn't|won't|avoid|skip)\b/i.test(prefix)) continue;
    return depth[0];
  }
  return undefined;
}

export function schedulingQuestionTopic(question: PlannerQuestion): "arrival" | "deadline" | undefined {
  const id = question.id.toLowerCase();
  const label = question.label.toLowerCase();
  if (/^(?:deadline|completion_deadline|finish_by)$/.test(id) || /\b(?:completion deadline|what time (?:must|should) (?:it|the work|the job) (?:finish|be completed))\b/.test(label)) return "deadline";
  if (/^(?:schedule|scheduled_date|requested_time|service_(?:date|time)|arrival_(?:date|time|window)|preferred_(?:schedule|day|date|time|visits))$/.test(id)) return "arrival";
  if (/\b(?:what|which) (?:day and time|date and (?:arrival |time )?window|date and time|arrival window|(?:days|day) and time windows?)\b/.test(label)
    || /\bwhen (?:should (?:this|the (?:job|work|service|visit)) (?:happen|start|take place)|should (?:we|the (?:helper|cleaner|team|provider)) arrive|would you like (?:us|the (?:helper|cleaner|team|provider)) to (?:arrive|start))\b/.test(label)) return "arrival";
  return undefined;
}

export function requestAlreadyAnswersQuestion(question: PlannerQuestion, analysis: PlannerAnalysis) {
  if (analysis.twoLegRoute && /^(?:stop_\d+_|second_pickup_|route_review$)/.test(question.id)) return false;
  const sourceText = analysis.sourceText;
  const source = normalizeIntakeForInference(sourceText).toLowerCase();
  const concept = `${question.id} ${question.label}`.toLowerCase();
  const suppliedSchedule = extractScheduleWindow(sourceText);
  const schedulingTopic = schedulingQuestionTopic(question);

  const addressStop = question.id.match(/^stop_(\d+)_address$/);
  if (addressStop) return Boolean(confirmedNumberedStopAddress(analysis.routeNodes[Number(addressStop[1]) - 1]?.location));

  const stopQuestion = question.id.match(/^stop_(\d+)_(floor|elevator|vehicle_access|access)$/);
  if (stopQuestion) {
    const index = Math.max(0, Number(stopQuestion[1]) - 1);
    const routeStops = analysis.routeNodes.length ? analysis.routeNodes.map(node => node.location) : analysis.stops;
    const stopSource = isCompositeDishwasherRequest(source)
      ? source.split(/\b(?:after (?:this|that)|before leaving|then|next)\b(?=[^.;]{0,100}\bboxes?\b)/i)[0]
      : source;
    const context = `${stopContext(stopSource, routeStops, index)} ${routeStops[index] || ""}`;
    if (stopQuestion[2] === "floor" && (contextHasFloor(context) || /\bbasement\b/i.test(routeStops[index] || ""))) return true;
    if (stopQuestion[2] === "elevator" && (/\belevator\b/i.test(context) || contextMakesElevatorIrrelevant(context))) return true;
    if (stopQuestion[2] === "vehicle_access" && /\b(?:loading zone|parking|vehicle|truck|van|driveway|curb|entrance|remote parking)\b/i.test(context)) return true;
    if (stopQuestion[2] === "access" && contextHasFloor(context) && /\b(?:elevator|stairs?|loading zone|parking|vehicle|truck|van|driveway|curb|entrance|close access|remote parking)\b/i.test(context)) return true;
  }

  // Composite address prompts are removed when their own route node exists.
  // A number supplied for one stop must not answer the other stop.
  if (dishwasherAddressIds.some(id => id === question.id) && isCompositeDishwasherRequest(sourceText)) return false;
  if (requestProvidesAddressForQuestion(question, sourceText, analysis.category)) return true;
  if (/(order|item).*(paid|ready)|(paid|ready).*(order|item)/.test(concept) && /\border\b[^.]{0,60}\bpaid\b[^.]{0,60}\bready\b|\bpaid\b[^.]{0,60}\bready\b/i.test(sourceText)) return true;
  if (/(customer|you).*(help|carry|lift)|(help|carry|lift).*(customer|you)/.test(concept) && /(?:cannot|can't|can not|unable|won't)\s+(?:help|assist|carry|lift)/i.test(source)) return true;
  const itemScopeQuestion = /(what.*(?:move|deliver|assemble|install)|items?|quantity|how many)/.test(concept)
    && !/(where|address|location|destination|room|area|receive|place|path|access)/.test(concept);
  if (!/(floor|elevator|stairs|access|weight|size|dimension|condition|content|fragile|special handling|anchor|mount|hardware|parts?|instructions?)/.test(concept) && itemScopeQuestion && analysis.items.length > 0 && /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)\b/i.test(sourceText)) return true;
  if (schedulingTopic === "arrival" && suppliedSchedule?.arrivalTime) return true;
  if (schedulingTopic === "deadline" && suppliedSchedule?.deadlineTime) return true;
  if (/(remove|dispose).*(packaging|boxes)|(packaging|boxes).*(remove|dispose)/.test(concept) && !/(where|destination|recycl|take away|leave)/.test(concept) && /remove\s+all\s+packaging|remove\s+(?:the\s+)?(?:packaging|boxes)/i.test(sourceText)) return true;
  if (question.id === "mounted_item" && /\b\d{2,3}[ -]?(?:inch|in\b|")|\b\d+\s*(?:kg|lb)/i.test(sourceText)) return true;
  if (question.id === "wall_type" && /\b(?:drywall|concrete|brick|plaster|tile)\b/i.test(sourceText)) return true;
  if (analysis.category === "cleaning") {
    if ((question.id === "cleaning_scope" || /^(?:what|which) (?:rooms?|areas?) (?:do you (?:want|need) |should be )?(?:to be )?clean/.test(question.label.toLowerCase()))
      && cleaningAreaSpecified.test(source)) return true;
    if ((question.id === "cleaning_depth" || /\bstandard\b.*\bdeep\b|\bdeep\b.*\bstandard\b/.test(question.label.toLowerCase()))
      && intakeCleaningDepth(source)) return true;
  }
  if ((question.id === "task_details" || question.id === "tasks" || /^(?:what )?(?:tasks?|work scope|support needed)\b/.test(question.label.toLowerCase()))
    && analysis.tasks.length > 0 && (analysis.category !== "general" || hasPracticalOutcome(source))) return true;
  if ((question.id === "frequency" || /\b(?:how often|visit frequency|visits per week|one visit or recurring)\b/.test(concept)) && analysis.recurrence.cadence) return true;
  if (/(instruction|product model)/.test(concept) && /instructions? (?:are|is) (?:included|available)|product model\s+(?:is\s+)?(?:included|provided)/.test(source)) return true;
  return false;
}

export function fallbackAnalysis(request: string): PlannerAnalysis {
  const normalizedRequest = normalizeIntakeForInference(request);
  const text = normalizedRequest.toLowerCase();
  const recurrence = readServiceRecurrence(normalizedRequest);
  const { recurring, frequency } = recurrence;
  const category: JobCategory = /(father|mother|parent|elder|senior|grocer|companionship|wellness|lives alone)/.test(text)
    ? "elder_support"
    : /\b(?:clean(?:ing|s|ed)?|vacuum|mop|housekeeping)\b/.test(text)
      ? "cleaning"
      : /\b(?:assembl(?:e|y|ing)|install(?:ation|ing)?|mount(?:ing)?|wardrobe|shelf|tv|fixture)\b/.test(text)
      ? "installation"
      : /(couch|sofa|\bmove\b|moving|pick\s*up|carry|furniture|appliance|boxes)/.test(text)
        ? "moving"
        : "general";

  const titles: Record<JobCategory, string> = {
    moving: "Move and delivery",
    installation: "Assembly and installation",
    cleaning: recurring ? "Recurring home cleaning" : "Home cleaning",
    elder_support: "Practical support visit",
    general: "Custom practical task",
  };

  const customerCanHelp = customerParticipationFromText(normalizedRequest) ?? null;
  const items = Array.from(new Set((normalizedRequest.match(/\b(sofa|couch|table|chair|bed|dresser|wardrobe|cabinet|desk|furniture|appliance|box|boxes)\b/gi) || []).map(item => item.toLowerCase())));
  const rawTasks = normalizedRequest.split(/,\s*(?=(?:then\s+)?(?:pick|deliver|take|move|carry|install|remove|assemble|clean))|\b(?:then|after that|after this|next)\b|[.;]\s*/i).map(task => task.replace(/^(?:and\s+)?/i, "").trim()).filter(task => task.length > 5 && !/^(?:today|tomorrow|this\s+(?:morning|afternoon|evening)|(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))(?:\s+at\s+\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?)?$/i.test(task));
  // Route identity is independent of the primary category. A composite order
  // can be primarily "installation" and still contain several ordered driving
  // legs. Derive those legs from the customer's words before any model output
  // can collapse them.
  const routeNodes = deriveRouteNodes(normalizedRequest);
  const tasks = category === "moving" && routeNodes.length ? routeNodes.flatMap(node => node.actions) : rawTasks;
  const movingStops = category === "moving" ? [
    normalizedRequest.match(/pick\s*up.+?\s(?:at|in|from)\s+([^,.;]+)/i)?.[1],
    normalizedRequest.match(/deliver(?:\s+it)?\s+to\s+([^,.;]+)/i)?.[1],
    normalizedRequest.match(/(?:then\s+)?take.+?\s+to\s+([^,.;]+)/i)?.[1],
  ].filter((value): value is string => Boolean(value)).map(value => value.trim()).filter(value => !isTimingFragment(value)) : [];
  const stops = routeNodes.length ? routeNodes.map(node => node.location) : movingStops.length >= 2 ? movingStops : providedStreetAddresses(request);
  const scheduleWindow = extractScheduleWindow(normalizedRequest);
  const largeInstallation = category === "installation" && /(?:twelve|12).{0,35}(?:desk|chair)|(?:six|6).{0,25}(?:shelf|shelves)|three rooms/i.test(normalizedRequest);
  const recommendedTeamSize = category === "moving" && (customerCanHelp === false || /heavy|large|couch|sofa|appliance|stairs/i.test(normalizedRequest)) ? 2 : /(?:four|4)\s+(?:people|helpers|workers)/i.test(normalizedRequest) ? 4 : /(?:three|3)\s+(?:people|helpers|workers)/i.test(normalizedRequest) || largeInstallation ? 3 : 1;
  const skillRequirements = category === "moving" ? ["Safe lifting and carrying", "Load securement", "Route and handoff coordination"] : category === "installation" ? ["Product assembly", "Accurate measurement", "Task-specific installation"] : category === "cleaning" ? ["Residential cleaning", "Kitchen and bathroom sanitation", "Surface-safe product use"] : category === "elder_support" ? ["Reliable practical support", "Clear family communication", "Relevant screening"] : ["Relevant task experience", "Reliable completion history", "Task-specific preparation"];
  const executionSteps = ["Confirm scope, access and timing", "Verify skills, team capacity and equipment", ...(recurring ? ["Confirm recurring schedule and continuity provider"] : []), "Execute the work in planned order", "Record checkpoints and customer confirmation"];
  const extractedAnswers: Record<string, string | boolean> = customerCanHelp === null ? {} : { customer_help: customerCanHelp };
  if (category === "installation" && /assemble|install|mount/i.test(normalizedRequest)) extractedAnswers.item = normalizedRequest;
  if (category === "installation" && /wall shel|install.{0,30}shel|mount/i.test(normalizedRequest)) extractedAnswers.mounting = true;
  if (category === "installation" && !/(electric|wiring|outlet|gas|plumb|pipe|water connection)/i.test(normalizedRequest)) extractedAnswers.utilities = false;
  if (/\b(?:has|with|there is|usable)\s+(?:an?\s+)?elevator\b/i.test(normalizedRequest)) extractedAnswers.elevator = true;
  if (/\b(?:no|without)\s+elevator\b/i.test(normalizedRequest)) extractedAnswers.elevator = false;
  if (scheduleWindow?.arrivalTime) extractedAnswers.schedule = scheduleWindow.arrivalLabel;
  if (scheduleWindow?.deadlineTime && scheduleWindow.deadlineLabel) extractedAnswers.deadline = scheduleWindow.deadlineLabel;
  if (/walks? independently|independent/i.test(request)) extractedAnswers.independent = true;
  if (/does not need|no\s+(?:medication|personal care)/i.test(request) && /medication/i.test(request)) extractedAnswers.medication = false;
  if (/does not need|no\s+(?:medication|personal care)/i.test(request) && /personal care/i.test(request)) extractedAnswers.personal_care = false;
  if (recurrence.cadence) extractedAnswers.frequency = frequency;
  const understoodFacts = category === "elder_support" ? [
    ...(request.match(/\b\d{2,3}-year-old\s+(?:father|mother|parent|senior)/i)?.[0] ? [request.match(/\b\d{2,3}-year-old\s+(?:father|mother|parent|senior)/i)![0]] : []),
    ...(/lives alone/i.test(request) ? ["Lives alone"] : []),
    ...(/twice\s+(?:a|per)\s+week/i.test(request) ? ["Two visits each week"] : recurring ? [frequency] : []),
    ...(/(?:buy|shop for).{0,25}grocer/i.test(request) ? ["Buy groceries"] : []),
    ...(/deliver.{0,25}grocer|grocer.{0,35}deliver/i.test(request) ? ["Deliver groceries"] : []),
    ...(/(?:spend\s+)?(?:one|1)\s+hour/i.test(request) ? ["One hour of companionship per visit"] : /companionship|spend time/i.test(request) ? ["Companionship visit"] : []),
    ...(/send (?:me )?(?:a|an)?\s*(?:visit )?update/i.test(request) ? ["Send an update after each visit"] : []),
    ...(/walks? independently|independent/i.test(request) ? ["Walks independently"] : []),
    ...(/(?:no|does not need|doesn't need)[^.]{0,35}(?:medication|medicine)/i.test(request) ? ["No medication assistance"] : []),
    ...(/(?:no|does not need|doesn't need)[^.]{0,35}personal care/i.test(request) ? ["No personal care"] : []),
  ] : [request];
  const serviceMinutesPerVisit = category === "elder_support" ? (/one hour/i.test(request) ? 120 : 90) : category === "moving" ? 90 : category === "cleaning" ? 180 : largeInstallation ? 420 : 75;
  const travelMinutes = category === "elder_support" ? 30 : category === "moving" ? 35 : 20;
  return enforceSafety({
    category,
    title: titles[category],
    summary: `Doneeo identified this as ${titles[category].toLowerCase()} and will map the people, access, equipment, timing, safety and price before matching anyone.`,
    safetyNote: category === "elder_support"
      ? "Doneeo separates practical companionship from regulated personal or clinical care."
      : "Licensing and safety requirements are checked before a provider can be assigned.",
    questions: contextualQuestions(category, normalizedRequest, recurring, stops),
    extractedAnswers,
    tasks: tasks.length ? tasks : [request],
    stops,
    routeNodes,
    scheduleWindow,
    // The deterministic planner never invents preparation. It has no basis for
    // knowing whether a rental or purchase was requested, and inventing one
    // would put unasked-for cost in front of the customer.
    preparation: [] as PreparationStep[],
    items,
    customerCanHelp,
    equipment: equipmentFor(category, normalizedRequest),
    recurrence,
    recommendedTeamSize,
    skillRequirements,
    executionSteps,
    understoodFacts,
    estimate: { serviceMinutesPerVisit, travelMinutes, people: recommendedTeamSize, recurringVisits: recurring ? frequency : "One-time", materialsSummary: category === "elder_support" ? "Provider transportation, grocery list/payment method, phone for visit update" : equipmentFor(category, normalizedRequest).map(item => item.name).join(", ") },
    sourceText: request,
    audit: { status: "deterministic", issues: [], checks: ["Facts extracted", "Repeated questions removed", "Tasks preserved", "Team size bounded", "Equipment plan present", "Safety rules applied"] },
  });
}

export function enforceSafety(analysis: PlannerAnalysis): PlannerAnalysis {
  const recurrence = readServiceRecurrence(analysis.sourceText, analysis.extractedAnswers?.frequency);
  analysis = { ...analysis, recurrence, estimate: { ...analysis.estimate, recurringVisits: recurrence.frequency } };
  const mixed = enrichHandlingAndDelivery(analysis);
  if (mixed) return mixed;
  analysis = enrichCompositeRequest(analysis);
  const answered = analysis.extractedAnswers || {};
  const normalizedSource = normalizeIntakeForInference(analysis.sourceText);
  const sofaIntake = marketplaceSofaIntake(analysis);
  const source = normalizedSource.toLowerCase();
  const questions = analysis.questions.filter(question => {
    const concept = `${question.id} ${question.label}`.toLowerCase();
    if (requestAlreadyAnswersQuestion(question, analysis)) return false;
    if (analysis.category === "moving" && question.id === "pickup_address" && /(?:pick\s*up|collect)[^.;\n]{0,220}\b\d{1,6}\s+[A-Za-zÀ-ÖØ-öø-ÿ]/i.test(analysis.sourceText)) return false;
    if (analysis.category === "moving" && question.id === "service_address" && /(?:deliver|drop|take)[^.;\n]{0,220}\b\d{1,6}\s+[A-Za-zÀ-ÖØ-öø-ÿ]/i.test(analysis.sourceText)) return false;
    if (analysis.category === "moving" && analysis.items.length > 0 && question.id === "item") return false;
    if (analysis.customerCanHelp !== null && question.id === "customer_help") return false;
    if (!question.id.startsWith("stop_") && /(elevator)/.test(concept) && /\b(?:has|with|there is|usable)\s+(?:an?\s+)?elevator\b|\b(?:no|without)\s+elevator\b/.test(source)) return false;
    if (/(straps)/.test(concept)) return false;
    if (["item", "mounting"].includes(question.id) && /assemble|install|mount/.test(source)) return false;
    if (question.id === "mounting" && /wall shel|install.{0,30}shel|mount/.test(source)) return false;
    if (question.id === "schedule" && /\b(?:today|tomorrow|(?:next|every)\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b/.test(source)) return false;
    if (analysis.category === "cleaning" && ["tools", "equipment"].includes(question.id) && !question.required) return false;
    if (["utilities", "regulated"].includes(question.id) && !/(electric|wiring|outlet|gas|plumb|pipe|water connection)/.test(source)) return false;
    if (/(independent|walk|mobility)/.test(concept) && /walks? independently|independent/.test(source)) return false;
    if (/(medication|medicine)/.test(concept) && /(?:no|does not need|doesn't need)[^.]{0,35}(?:medication|medicine)/.test(source)) return false;
    if (/(personal care|bathing|dressing)/.test(concept) && /(?:no|does not need|doesn't need)[^.]{0,35}personal care/.test(source)) return false;
    if (/(lives alone|living arrangement)/.test(concept) && /lives alone/.test(source)) return false;
    if (/(visit length|duration|how long)/.test(concept) && /(?:spend\s+)?(?:one|1)\s+hour/.test(source)) return false;
    if (/(visit update|required update|send.*update)/.test(concept) && /send (?:me )?(?:a )?visit update|send (?:me )?(?:an )?update/.test(source) && !/(format|include|how)/.test(concept)) return false;
    const value = answered[question.id];
    return !(typeof value === "boolean" || (typeof value === "string" && value.trim().length > 1));
  });
  const dishwasherDelivery = isCompositeDishwasherRequest(normalizedSource);
  const derivedRoute = dishwasherDelivery || analysis.compoundTaskPlan ? analysis.routeNodes : deriveRouteNodes(normalizedSource);
  const requestedRoute = sofaIntake?.routeNodes ?? (dishwasherDelivery || derivedRoute.length >= 2 ? derivedRoute : (analysis.routeNodes || []));
  const useNumberedStops = !sofaIntake && !analysis.compoundTaskPlan && (!dishwasherDelivery || requestedRoute.length > 2);
  const routeNodes = useNumberedStops ? requestedRoute.map((node, index) => {
    const address = confirmedNumberedStopAddress(answered[`stop_${index + 1}_address`]);
    return address ? { ...node, location: address } : node;
  }) : requestedRoute;
  const stops = sofaIntake || routeNodes.length ? routeNodes.map(node => node.location) : analysis.stops;
  const confirmedSchedule = typeof answered.schedule === "string" ? extractScheduleWindow(answered.schedule) : null;
  const requestedSchedule = extractScheduleWindow(analysis.sourceText);
  let scheduleWindow = requestedSchedule || confirmedSchedule || analysis.scheduleWindow || null;
  if (requestedSchedule?.accessWindow) {
    const confirmedDate = (typeof answered.access_service_date === "string" ? accessServiceDate(answered.access_service_date) : undefined)
      ?? (typeof answered.schedule === "string" ? accessServiceDate(answered.schedule) : undefined);
    const dateLabel = requestedSchedule.dateLabel === unknownScheduleDate ? confirmedDate ?? requestedSchedule.dateLabel : requestedSchedule.dateLabel;
    // The extracted opening-hours label also appears in the known answers.
    // It is still site access, even when read back on the next turn.
    const selectedArrival = typeof answered.schedule === "string" && answered.schedule !== requestedSchedule.arrivalLabel
      && !/\baccess opens at\b/i.test(answered.schedule) ? confirmedSchedule?.arrivalTime : undefined;
    const arrivalTime = requestedSchedule.arrivalIsFlexible ? selectedArrival || requestedSchedule.arrivalTime : requestedSchedule.arrivalTime;
    const arrivalIsFlexible = requestedSchedule.arrivalIsFlexible && !selectedArrival ? true : undefined;
    scheduleWindow = { ...requestedSchedule, dateLabel, arrivalTime, arrivalIsFlexible,
      arrivalLabel: arrivalIsFlexible ? dateLabel + " · access opens at " + arrivalTime : dateLabel + " at " + arrivalTime,
      deadlineLabel: requestedSchedule.deadlineLabel?.replace(requestedSchedule.dateLabel, dateLabel) };
  }
  const requiredStopAccess = useNumberedStops && routeNodes.length >= 2 ? stopAccessQuestions(stops) : [];
  const requiredStopAddresses: PlannerQuestion[] = (useNumberedStops ? routeNodes : []).flatMap((node, index) => {
    if (confirmedNumberedStopAddress(node.location)) return [];
    const stopLabel = node.actions.some(action => /^deliver\b/i.test(action)) ? "Delivery"
      : node.actions.some(action => /^pick\s*up\b/i.test(action)) ? "Pickup" : `Stop ${index + 1}`;
    return [{
      id: `stop_${index + 1}_address`,
      label: `${stopLabel} · What is the exact address?`,
      help: "Enter the street number, street name, city, and apartment or unit if applicable.",
      type: "text" as const,
      required: true,
    }];
  });
  const mergedQuestions = [...requiredStopAddresses, ...requiredStopAccess, ...questions]
    .filter(question => !sofaIntake || !/^(?:stop_[12]_|sofa_details$|sofa_access_fit$|pickup_contact(?:_help)?$|pickup_address$|delivery_address$|service_address$|item$)/.test(question.id))
    .filter(question => !(routeNodes.length >= 2 && ["pickup_address", "service_address", "delivery_address"].includes(question.id)))
    .filter(question => !requestAlreadyAnswersQuestion(question, analysis))
    .filter(question => {
      const value = answered[question.id];
      if (typeof value === "boolean" || (typeof value === "string" && value.trim().length > 0)) return false;
      const elevator = question.id.match(/^(stop_\d+)_elevator$/);
      if (elevator && typeof answered[`${elevator[1]}_floor`] === "string" && /ground/i.test(String(answered[`${elevator[1]}_floor`]))) return false;
      return true;
    })
    .filter((question, index, all) => all.findIndex(candidate => candidate.id === question.id) === index);
  const addressFacts = providedStreetAddresses(analysis.sourceText).map(address => `Address supplied: ${address}`);
  const understoodFacts = [...analysis.understoodFacts, ...addressFacts]
    .filter((fact, index, all) => all.findIndex(candidate => candidate.toLowerCase() === fact.toLowerCase()) === index)
    .slice(0, 16);
  return { ...analysis, stops, routeNodes, scheduleWindow, understoodFacts, questions: [...(sofaIntake?.questions ?? []), ...mergedQuestions] };
}

/**
 * Derives when the executor must start preparing so that arrival still happens
 * at the time the customer was promised.
 *
 * The invariant this protects: preparation NEVER moves arrival later. A
 * customer who said 10:00 is owed someone on site at 10:00, not an executor
 * beginning a rental pickup at 10:00. Enforced here rather than asked of a
 * model, because "usually right" is not an acceptable standard for a
 * commitment the customer made a decision on.
 */
export function derivePreparationStart(schedule: ScheduleWindow | null, preparation: PreparationStep[]): ScheduleWindow | null {
  if (!schedule) return schedule;
  const totalMinutes = preparation.reduce((sum, step) => sum + (Number.isFinite(step.durationMinutes) ? Math.max(0, step.durationMinutes) : 0), 0);
  if (!totalMinutes || !schedule.arrivalTime) {
    const { preparationStartTime: _unusedTime, preparationStartLabel: _unusedLabel, ...rest } = schedule;
    return rest;
  }
  const parsed = parseClockTime(schedule.arrivalTime);
  if (parsed === null) return schedule;
  // Wrap within the day rather than going negative; a preparation block longer
  // than the time before arrival is a real scheduling problem, and the rules
  // gate reports it instead of this silently producing a nonsense time.
  const startMinutes = ((parsed - totalMinutes) % 1440 + 1440) % 1440;
  const preparationStartTime = formatClockTime(startMinutes);
  return {
    ...schedule,
    preparationStartTime,
    preparationStartLabel: `Executor starts preparation at ${preparationStartTime} to arrive by ${schedule.arrivalTime}`,
  };
}

/** Minutes since midnight for "9:00 AM", "09:00", "1:30 PM". Null when unparseable. */
export function parseClockTime(value: string): number | null {
  const match = /(\d{1,2})\s*[:h.]?\s*(\d{2})?\s*(a\.?m\.?|p\.?m\.?)?/i.exec(value.trim());
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = match[2] ? Number(match[2]) : 0;
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours > 23 || minutes > 59) return null;
  const meridiem = match[3]?.toLowerCase().replace(/\./g, "");
  if (meridiem === "pm" && hours < 12) hours += 12;
  if (meridiem === "am" && hours === 12) hours = 0;
  return hours * 60 + minutes;
}

function formatClockTime(totalMinutes: number) {
  const hours24 = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const meridiem = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(minutes).padStart(2, "0")} ${meridiem}`;
}
