import fixtures from "../customer-app/scripts/simulation/task-action-held-out.json";
import { deterministicAudit } from "./deterministic-planning";
import { groundedRouteAddressId } from "./grounded-route-work";
import { confirmedHandlingDeliveryAddress, handlingDeliveryAddressIds } from "./handling-delivery";
import { isAnonymizedLearningText, type LearningJobSheet, type LearningJobSheetTask } from "./learning-job-sheets";
import { matchExpectedPlanActions, requestedPlanOutcomes, uncoveredRequestedOutcomes } from "./plan-scope";
import { accessServiceDate, confirmedDishwasherAddress, confirmedSofaStopAddress, dishwasherAddressIds, fallbackAnalysis, isCompositeDishwasherRequest, marketplaceSofaIntake, normalizeCustomerParticipationAnswer, sofaStopAddressIds, type PlannerAnalysis, type PlannerQuestion, type ResourceGap } from "./planner";
import { isReadyForPlanReview, rememberClarifications, savedPlanningFallback } from "./planning-continuity";
import { binAnswerProblem } from "./recurring-bin-work";
import { taskActionLabels, type TaskActionLabel } from "./task-action-features";
import { isTaskHelpAnswer } from "./task-participation";
import model from "./task-action-model.json";

type Action = Exclude<TaskActionLabel, "none"> | "report";
type FollowUp = { question?: string; answer: string | boolean; key?: string; task?: number; required?: boolean };
type SimulationCase = Pick<LearningJobSheet, "matching" | "equipmentPlan" | "route" | "plan"> & {
  id: string;
  request: string;
  expected: Action[];
  followUps?: FollowUp[];
  expectedTasks?: LearningJobSheetTask[];
};
type ActionResults = { actual: Action[]; missing: Action[]; unexpected: Action[]; exact: boolean };
type Answer = FollowUp["answer"];
type ObservedQuestion = PlannerQuestion & { task?: number; uniqueKey: boolean };
const maxCases = 100;
const maxFollowUps = 40;
const simulationPipeline = "OFFLINE LEARNING SIMULATION";
const questionKeyPattern = /^[a-z][a-z0-9_]{0,79}$/;
const addressQuestion = /(?:^|_)address(?:_\d+)?$/;

export class LearningSimulationInputError extends Error {}

function parseFollowUps(input: unknown, row: number): FollowUp[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > maxFollowUps) {
    throw new LearningSimulationInputError(`Use up to ${maxFollowUps} recorded replies on row ${row}.`);
  }
  return input.map((value, index) => {
    const detail = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
    const { key, question, answer, required, task } = detail;
    const safeText = (text: unknown, maximum: number) => typeof text === "string" && text.trim().length > 0
      && text.length <= maximum && isAnonymizedLearningText(text);
    if ((!key && !question) || (key !== undefined && (typeof key !== "string" || !questionKeyPattern.test(key)))
      || (question !== undefined && !safeText(question, 300)) || (typeof answer !== "boolean" && !safeText(answer, 500))
      || (task !== undefined && (typeof task !== "number" || !Number.isInteger(task) || task < 1 || task > 12))
      || (required !== undefined && typeof required !== "boolean")) {
      throw new LearningSimulationInputError(`Check recorded reply ${index + 1} on row ${row}.`);
    }
    return { key, question, answer, required, task } as FollowUp;
  });
}

function parseSimulationCases(input: unknown): SimulationCase[] {
  if (!Array.isArray(input) || !input.length || input.length > maxCases) {
    throw new LearningSimulationInputError("Use a JSON array of 1 to " + maxCases + " simulated requests.");
  }
  const cases: SimulationCase[] = [];
  const ids = new Set<string>();
  for (const [index, entry] of input.entries()) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new LearningSimulationInputError("Each row must be an object with id, request and expected actions.");
    }
    const { id, request, expected } = entry as Record<string, unknown>;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(id) || ids.has(id)
      || typeof request !== "string" || request.trim().length < 4 || request.length > 2400
      || !Array.isArray(expected) || expected.length > 12
      || !expected.every((action: unknown) => action === "report" || taskActionLabels.some(label => label === action))
      || (expected.includes("none") && expected.length !== 1)) {
      throw new LearningSimulationInputError("Check the unique ID, request text and ordered action labels on row " + (index + 1) + ".");
    }
    ids.add(id);
    // Detailed expectations come from the validated job-sheet schema. Legacy
    // callers can keep supplying just an ID, request and expected actions.
    const { matching, equipmentPlan, route, plan, expectedTasks } = entry as Partial<SimulationCase>;
    const followUps = parseFollowUps((entry as Record<string, unknown>).followUps, index + 1);
    cases.push({ id, request: request.trim(), expected: expected[0] === "none" ? [] : expected as Action[],
      followUps, expectedTasks, matching, equipmentPlan, route, plan });
  }
  return cases;
}

function normalized(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? "";
}

function followUpMatches(reply: FollowUp, question: ObservedQuestion) {
  const sameTask = reply.task === undefined || reply.task === question.task;
  if (reply.key !== undefined) {
    // The planner can group transport and installation under a different task
    // block than the reference sheet. A unique exact key still identifies the question.
    return reply.key === question.id && (sameTask || question.uniqueKey);
  }
  return sameTask && reply.question !== undefined && normalized(reply.question) === normalized(question.label);
}

function simulatedAddress(value: string) {
  // Job sheets cannot hold civic addresses. Only an explicit demo alias may
  // stand in for a civic address when the offline planner actually asks for it.
  const alias = /^Demo stop ([A-Z]|[1-9]\d?)(?:,\s*([\p{L}][\p{L}\p{M} '-]{1,59}))?$/iu.exec(value);
  if (!alias) return value;
  const sequence = /\d/.test(alias[1]) ? 100 + Number(alias[1]) : alias[1].toUpperCase().charCodeAt(0) - 64;
  return `${99000 + sequence} Rue Doneeo Simulation${alias[2] ? ", " + alias[2] : ""}`;
}

function validatedAnswer(question: PlannerQuestion, raw: Answer, analysis: PlannerAnalysis): Answer | undefined {
  const { id, type, options } = question;
  if (!/^[a-z0-9_]{1,64}$/i.test(id) || (typeof raw === "string" && (raw.trim().length < 2 || raw.trim().length > 300))) return undefined;
  if (isTaskHelpAnswer(id)) return normalizeCustomerParticipationAnswer(raw);
  if (type === "boolean") {
    if (typeof raw === "boolean") return raw;
    if (/^(?:yes|oui)$/i.test(raw.trim())) return true;
    if (/^(?:no|non)$/i.test(raw.trim())) return false;
    return undefined;
  }
  if (typeof raw !== "string") return undefined;
  const answer = addressQuestion.test(id) ? simulatedAddress(raw.trim()) : raw.trim();
  if (type === "choice") return options?.find(option => normalized(option) === normalized(answer));
  if (id === "scope_details" && answer.length < 3 || id === "access_service_date" && !accessServiceDate(answer)
    || binAnswerProblem(id, answer)) return undefined;
  if (analysis.handlingAndDelivery && handlingDeliveryAddressIds.some(key => key === id)) {
    return confirmedHandlingDeliveryAddress(id as typeof handlingDeliveryAddressIds[number], answer) ? answer : undefined;
  }
  if (marketplaceSofaIntake(analysis) && sofaStopAddressIds.some(key => key === id)) {
    // The same building cannot stand for both ends of a marketplace pickup.
    const updated = { ...analysis, extractedAnswers: { ...analysis.extractedAnswers, [id]: answer } };
    return confirmedSofaStopAddress(answer) && !marketplaceSofaIntake(updated)?.sameAddress ? answer : undefined;
  }
  if (isCompositeDishwasherRequest(analysis.sourceText) && dishwasherAddressIds.some(key => key === id)) {
    return confirmedDishwasherAddress(id as typeof dishwasherAddressIds[number], answer) ? answer : undefined;
  }
  if (groundedRouteAddressId.test(id) || ["compound_pickup_address", "compound_donation_address"].includes(id)
    || analysis.compoundTaskPlan && id === "service_address") {
    return confirmedDishwasherAddress("service_address", answer) ? answer : undefined;
  }
  return answer;
}

function replayRequest(request: string, followUps: FollowUp[]) {
  const answers: Record<string, Answer> = {};
  const asked: ObservedQuestion[] = [];
  const observed: ObservedQuestion[] = [];
  const answeredQuestionIds: string[] = [];
  const used = new Set<number>();
  const invalid = new Set<number>();
  let rounds = 1;
  let analysis = deterministicAudit(fallbackAnalysis(request), simulationPipeline, answers, []);
  for (;;) {
    const taskNumbers = new Map(analysis.taskBlocks?.map(block => [block.id, block.sequence]));
    const keyCounts = new Map<string, number>();
    for (const question of analysis.questions) keyCounts.set(question.id, (keyCounts.get(question.id) ?? 0) + 1);
    const questions = analysis.questions.map(question => ({
      ...question, task: taskNumbers.get(question.taskBlockId ?? ""), uniqueKey: keyCounts.get(question.id) === 1,
    }));
    observed.push(...questions);
    const next = questions.find(question => question.required !== false);
    if (!next) break;
    asked.push(next);
    const candidates = followUps.flatMap((reply, index) => !used.has(index) && reply.required !== false && followUpMatches(reply, next)
      ? [{ index, answer: validatedAnswer(next, reply.answer, analysis) }] : []);
    if (!candidates.length) break;
    const { answer } = candidates[0];
    if (answer === undefined || candidates.some(candidate => candidate.answer !== answer)) {
      candidates.forEach(candidate => invalid.add(candidate.index));
      break;
    }
    candidates.forEach(candidate => used.add(candidate.index));
    answeredQuestionIds.push(next.id);
    answers[next.id] = answer;
    const clarification = [answers.task_details, answers.scope_details].filter((value): value is string => typeof value === "string");
    const source = [request, ...clarification].join("\n\n");
    const scopeChanged = source !== analysis.sourceText;
    const prior = savedPlanningFallback(analysis, source);
    analysis = deterministicAudit((!scopeChanged && prior) || fallbackAnalysis(source), simulationPipeline,
      answers, rememberClarifications(prior, answers));
    rounds += 1;
  }
  return { analysis, observed, asked, answeredQuestionIds, rounds,
    unusedFollowUpKeys: followUps.flatMap((reply, index) => used.has(index) || invalid.has(index) ? [] : [reply.key ?? `follow_up_${index + 1}`]),
    invalidFollowUpKeys: [...invalid].map(index => followUps[index].key ?? `follow_up_${index + 1}`),
  };
}

function subtract(actions: readonly Action[], from: readonly Action[]) {
  const available = [...from];
  return actions.filter(action => {
    const index = available.indexOf(action);
    if (index === -1) return true;
    available.splice(index, 1);
    return false;
  });
}

function checkActions(expected: Action[], actual: Action[]): ActionResults {
  return {
    actual,
    missing: subtract(expected, actual),
    unexpected: subtract(actual, expected),
    exact: actual.length === expected.length && actual.every((action, index) => action === expected[index]),
  };
}

function countActions(cases: ActionResults[]) {
  return {
    exactActions: cases.filter(item => item.exact).length,
    missingActions: cases.reduce((total, item) => total + item.missing.length, 0),
    unexpectedActions: cases.reduce((total, item) => total + item.unexpected.length, 0),
  };
}

type CheckValue = string | number | boolean | string[] | null;
type Check = { field: string; expected: CheckValue; actual: CheckValue };
type PlanMatch = ReturnType<typeof matchExpectedPlanActions>[number];
type Replay = ReturnType<typeof replayRequest>;

function resourceNamed(resources: ResourceGap[], name: string) {
  const key = normalized(name);
  return resources.find(resource => normalized(resource.id) === key || normalized(resource.name) === key);
}

const resourceProjections = {
  customer_confirmed: { source: "customer", approval: "confirmed" },
  executor_to_verify: { source: "worker", approval: "to_verify" },
  purchase_required: { source: "purchase", approval: "required" },
  rental_requested: { source: "rental", approval: "required" },
  rental_fallback: { source: "rental", approval: "to_verify" },
} as const satisfies Record<ResourceGap["status"], { source: string; approval: string }>;

function routeType(actions: string[]) {
  const value = normalized(actions.join(" "));
  if (/\b(?:rent\w*|location)\b/.test(value)) {
    if (/\b(?:return|retour|rapporte\w*)\b/.test(value)) return "rental_return";
    if (/\b(?:pick\s*up|collect|recupere\w*)\b/.test(value)) return "rental_pickup";
  }
  if (/\b(?:donation cent\w*|centre de dons|recycl\w* station|disposal site|drop\s*off for disposal)\b/.test(value)) return "disposal";
  if (/\b(?:deliver\w*|drop\s*off|unload|livr\w*|depos\w*|ramen\w*|rapport\w*)\b/.test(value)) return "dropoff";
  if (/\b(?:pick\s*up|collect|load|recupere\w*|ramass\w*)\b/.test(value)) return "pickup";
  return "service";
}

function documentChecks(sheet: SimulationCase, replay: Replay, matches: PlanMatch[]) {
  const { analysis, observed, asked } = replay;
  const model = analysis.intelligence;
  const streams = new Map(model?.workstreams.map(stream => [stream.id, stream]));
  const phases = new Map(model?.primitives.map(phase => [phase.id, phase]));
  const resources = model?.resources ?? [];
  const equipmentIds = resources.map(resource => resource.id);
  const actualStops = analysis.routeNodes.map(node => ({ type: routeType(node.actions), location: node.location }));
  const expectsExternalRoute = analysis.handlingAndDelivery || analysis.rulesGate?.issues.some(issue => issue.code.startsWith("routing."))
    || actualStops.some(stop => stop.type !== "service");
  const routeStage = actualStops.length >= 2 ? "modeled" : expectsExternalRoute ? "pending" : "not_required";
  if (!actualStops.length && routeStage === "not_required" && typeof analysis.extractedAnswers.service_address === "string") {
    actualStops.push({ type: "service", location: analysis.extractedAnswers.service_address });
  }
  const routeTypes = actualStops.map(stop => stop.type);

  const differences: Check[] = [];
  const unverified: string[] = [];
  let checks = 0;
  const compare = (field: string, expected: CheckValue, actual: CheckValue) => {
    checks += 1;
    const equal = Array.isArray(expected)
      ? Array.isArray(actual) && expected.length === actual.length && expected.every((value, index) => value === actual[index])
      : expected === actual;
    if (!equal) differences.push({ field, expected, actual });
  };
  for (const [index, reply] of (sheet.followUps ?? []).entries()) {
    const pool = reply.required === false ? observed : asked;
    compare(`followUps.${index + 1}.question`, true, pool.some(question => followUpMatches(reply, question)
      && (reply.required === undefined || reply.required === (question.required !== false))));
  }
  for (const [index, task] of (sheet.expectedTasks ?? []).entries()) {
    const base = `tasks.${index + 1}`;
    const match = matches[index];
    const stream = match ? streams.get(match.streamId) : undefined;
    compare(`${base}.execution`, true, Boolean(stream));
    if (task.qualification !== undefined) compare(`${base}.qualification`, task.qualification, stream?.qualification ?? null);
    if (task.minimumCrew !== undefined) compare(`${base}.minimumCrew`, task.minimumCrew, stream?.minimumCrew ?? null);
    const block = stream && analysis.taskBlocks?.find(block => block.workstreamIds.includes(stream.id));
    if (task.questionKeys.length) compare(`${base}.questionKeys`, task.questionKeys, task.questionKeys.filter(key =>
      observed.some(question => question.id === key && (question.task === undefined || question.task === (block?.sequence ?? index + 1)))));
    const taskResources = resources.filter(resource => stream?.resourceIds.includes(resource.id));
    if (task.equipment?.length) compare(`${base}.equipment`, task.equipment, task.equipment.filter(name => resourceNamed(taskResources, name)));
    if (task.completion !== undefined) unverified.push(`${base}.completion`);
  }

  if (sheet.matching) {
    const { assignments, customerHelps, rationale } = sheet.matching;
    if (customerHelps !== undefined) {
      compare("matching.customerHelps", customerHelps, model?.workstreams.some(stream => Boolean(stream.customerContribution)) ?? null);
    }
    for (const task of new Set(assignments.flatMap(assignment => assignment.tasks))) {
      const match = matches[task - 1];
      const stream = match ? streams.get(match.streamId) : undefined;
      const team = assignments.filter(assignment => assignment.tasks.includes(task));
      compare(`matching.tasks.${task}.minimumPaidCrew`, team.reduce((total, assignment) => total + assignment.count, 0),
        stream?.customerContribution?.paidCrew ?? stream?.minimumCrew ?? null);
      if (stream && ["licensed_professional", "regulated_care_provider", "specialist_only"].includes(stream.qualification)) {
        const includesEligibleType = team.some(assignment => stream.qualification === "licensed_professional"
          ? assignment.type === "professional" : assignment.type === "specialist");
        compare(`matching.tasks.${task}.eligibleType`, true, includesEligibleType);
      }
    }
    if (assignments.length) unverified.push("matching.availability", "matching.assignment");
    if (assignments.some(assignment => assignment.skill !== undefined)) unverified.push("matching.skills");
    if (rationale !== undefined) unverified.push("matching.rationale");
  }

  for (const [index, equipment] of (sheet.equipmentPlan ?? []).entries()) {
    const base = `equipmentPlan.${index + 1}`;
    const match = equipment.task === undefined ? undefined : matches[equipment.task - 1];
    const resourcePool = equipment.task === undefined ? resources
      : resources.filter(resource => match && streams.get(match.streamId)?.resourceIds.includes(resource.id));
    const resource = resourceNamed(resourcePool, equipment.name);
    compare(`${base}.included`, true, Boolean(resource));
    const prediction = resource && resourceProjections[resource.status];
    if (resource) compare(`${base}.plannedSource`, equipment.source, prediction?.source ?? null);
    if (equipment.approval === "approved") unverified.push(`${base}.approval`);
    else if (resource && equipment.approval !== undefined) compare(`${base}.approval`, equipment.approval, prediction?.approval ?? null);
    if (equipment.quantity !== undefined) unverified.push(`${base}.quantity`);
    if (equipment.logistics !== undefined) unverified.push(`${base}.logistics`);
  }

  if (sheet.route) {
    compare("route.stopsInOrder", sheet.route.map(stop => stop.type), routeTypes);
    for (const [index, stop] of sheet.route.entries()) {
      const location = actualStops[index]?.location;
      if (stop.area !== undefined) compare(`route.${index + 1}.area`, true, Boolean(location && normalized(location).includes(normalized(stop.area))));
      if (stop.task !== undefined) {
        const match = matches[stop.task - 1];
        const phase = match && phases.get(match.phaseId);
        if (phase && phase.locationIndex !== undefined) compare(`route.${index + 1}.task`, index + 1, phase.locationIndex + 1);
        else unverified.push(`route.${index + 1}.task`);
      }
      if (stop.access !== undefined) unverified.push(`route.${index + 1}.access`);
    }
  }

  if (sheet.plan) {
    const { steps, recurrence, summary, durationMinutes, success } = sheet.plan;
    for (const [index, step] of steps.entries()) {
      const match = matches[step.task - 1];
      const base = `plan.steps.${index + 1}`;
      compare(`${base}.execution`, true, Boolean(match));
      const previous = index > 0 ? matches[steps[index - 1].task - 1] : undefined;
      if (previous && match) compare(`${base}.taskOrder`, true, previous.position <= match.position);
      const stream = match && streams.get(match.streamId);
      const expectedActions = requestedPlanOutcomes(step.instruction);
      if (stream && model && expectedActions.length) {
        const missing = new Set(uncoveredRequestedOutcomes(analysis, [stream], model.primitives, expectedActions));
        compare(`${base}.actions`, expectedActions.map(action => action.action), expectedActions.filter(action => !missing.has(action)).map(action => action.action));
      } else if (match) unverified.push(`${base}.instruction`);
      for (const dependency of step.after ?? []) {
        const previous = matches[steps[dependency - 1]?.task - 1];
        if (previous && match && previous.streamId !== match.streamId) {
          compare(`${base}.after.${dependency}`, true, previous.position < match.position);
        } else unverified.push(`${base}.after.${dependency}`);
      }
    }
    if (recurrence) {
      const cadence = analysis.recurrence.cadence;
      compare("plan.recurrence.unit", recurrence.unit, cadence?.unit ?? null);
      compare("plan.recurrence.interval", recurrence.interval, cadence?.interval ?? null);
      if (recurrence.visits !== undefined) compare("plan.recurrence.visits", recurrence.visits, cadence?.visitCount ?? null);
    }
    if (summary !== undefined) unverified.push("plan.summary");
    if (durationMinutes !== undefined) unverified.push("plan.durationMinutes");
    if (success !== undefined) unverified.push("plan.success");
  }

  return {
    validation: { checks, passed: checks - differences.length, differences, unverified },
    plan: {
      qualification: analysis.rulesGate?.providerClass ?? null, minimumCrew: model?.manpower.minimum ?? null,
      routeStage, routeStopCount: routeTypes.length, routeTypes, equipmentIds,
      phaseIds: model?.primitives.filter(phase => !phase.stage && phase.id !== "general_assess").map(phase => phase.id) ?? [],
      fulfillment: model?.fulfillment.mode ?? null,
    },
  };
}

// This simulation only exercises deterministic planning and the bundled local
// classifier. It cannot initiate an API call, persistence, a quote or dispatch.
export function evaluateLearningCases(input?: unknown) {
  const defaultCases = fixtures.filter(fixture => fixture.kind === "request")
    .map(({ id, text, expected }) => ({ id, request: text, expected }));
  const exampleCases = parseSimulationCases(input === undefined ? defaultCases : input);
  const paired = exampleCases.map(sheet => {
    const { id, expected, request, followUps = [] } = sheet;
    const started = performance.now();
    const replay = replayRequest(request, followUps);
    const { analysis } = replay;
    const actions = requestedPlanOutcomes(analysis.sourceText);
    const recognition = checkActions(expected, actions.map(action => action.action));
    const matches = matchExpectedPlanActions(analysis, expected);
    const missingPlanSteps = expected.flatMap((action, index) => matches[index] ? [] : [`${index + 1}. ${action}`]);
    const ready = isReadyForPlanReview(analysis);
    const details = documentChecks(sheet, replay, matches);
    const durationMs = Math.round((performance.now() - started) * 10) / 10;
    const baseline = checkActions(expected, requestedPlanOutcomes(analysis.sourceText, () => undefined).map(outcome => outcome.action));
    return {
      baseline,
      result: {
        id, expected, ...recognition, ready, durationMs, missingPlanSteps,
        ...details,
        questionIds: analysis.questions.filter(question => question.required !== false).map(question => question.id),
        askedQuestionIds: replay.asked.map(question => question.id), answeredQuestionIds: replay.answeredQuestionIds,
        rounds: replay.rounds, unusedFollowUpKeys: replay.unusedFollowUpKeys, invalidFollowUpKeys: replay.invalidFollowUpKeys,
        blockers: analysis.rulesGate?.issues.filter(issue => issue.severity === "block").map(issue => issue.code) ?? [],
        phaseCount: details.plan.phaseIds.length,
        classifierUsed: actions.some(action => action.inference !== undefined),
        baselineActions: baseline.actual,
      },
    };
  });
  const cases = paired.map(item => item.result);
  return {
    model: { version: model.version, trainingExamples: model.trainingExamples, inferenceEnabled: process.env.DONEEO_TASK_ML !== "off" },
    totals: {
      cases: cases.length, ...countActions(cases), ready: cases.filter(item => item.ready).length,
      fullyModeled: cases.filter(item => item.expected.length > 0 && !item.missingPlanSteps.length).length,
      classifierUsed: cases.filter(item => item.classifierUsed).length,
      replayedAnswers: cases.reduce((sum, item) => sum + item.answeredQuestionIds.length, 0),
      validationChecks: cases.reduce((sum, item) => sum + item.validation.checks, 0),
      passedChecks: cases.reduce((sum, item) => sum + item.validation.passed, 0),
      differences: cases.reduce((sum, item) => sum + item.validation.differences.length, 0),
    },
    baseline: { kind: "rules-only-action-extraction" as const, ...countActions(paired.map(item => item.baseline)) },
    cases,
  };
}
