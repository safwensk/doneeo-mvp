import { closeSync, openSync, readFileSync, readdirSync, writeSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { POST } from "../../../app/api/plan/route";
import { POST as workOrderOperation } from "../../../app/api/operations/route";
import { assignmentCoversTask, optionsFor } from "../../frontend/src/github/app/_domain/plan-options";
import { D1PlanTemplateStore } from "../../../lib/application/d1-plan-template-store";
import { requestOllamaDraft } from "../../../lib/ollama-plan-architect";
import type { PlannerAnalysis, PlannerQuestion } from "../../../lib/planner";

type Answer = string | boolean;
type Scenario = {
  id: string; category: string; locale: "fr" | "en"; request: string; borough: string;
  tasks: { label: string; signals: string[] }[]; dateOffsetDays: number; durationMinutes: number;
  minWorkers: number; customerHelps: boolean; requiredTrade: string | null;
  equipment: { name: string; source: string }[];
  recurring: false | { frequency: string; occurrences: number };
  locationId: string; serviceAddress: string; pickupAddress: string; deliveryAddress: string;
  localDate: string; startLocalTime: string; split: string;
  scriptedClarifications?: Record<string, Answer>;
};
type PlannerResponse = {
  analysis?: PlannerAnalysis; answers?: Record<string, Answer>; mode?: string; planConfirmed?: boolean;
  requirementReady?: boolean; requirementContractRef?: string; stateVersion?: number; workCaseId?: string; error?: string;
  confirmedTemplateUsed?: boolean;
};
type OpenAIUsage = {
  totalMs: number; returned: boolean; status?: number; model?: string; reply?: string;
  error?: string; inputTokens?: number; cachedInputTokens?: number; outputTokens?: number;
};
type CustomerSimulation = {
  answers: Record<string, Answer>;
  usedQuestionIds: string[];
  attempts?: Array<OpenAIUsage & { questionIds: string[] }>;
  // Includes all customer attempts. Older reports count this field only.
  batch?: OpenAIUsage;
};
type CustomerSimulator = (scenario: Scenario, questions: PlannerQuestion[], answers: Record<string, Answer>) => Promise<OpenAIUsage>;
const maxCustomerBatches = 3;

// Execute the real route with the real migrations and stores, on a private D1-compatible connection.
function bindIsolatedDatabase() {
  const migrations = new URL("../../../drizzle/", import.meta.url);
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  for (const file of readdirSync(migrations).filter(name => name.endsWith(".sql")).sort()) {
    db.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  function statement(sql: string, args: SQLInputValue[] = []) {
    const query = db.prepare(sql);
    return {
      bind: (...bindings: SQLInputValue[]) => statement(sql, bindings),
      first: async () => query.get(...args) ?? null,
      all: async () => ({ results: query.all(...args) }),
      run: () => {
        const result = query.run(...args);
        return { success: true, results: [], meta: { changes: Number(result.changes) } };
      },
    };
  }
  const binding = {
    prepare: statement,
    batch: async (statements: ReturnType<typeof statement>[]) => {
      db.exec("BEGIN");
      try {
        const results = statements.map(item => item.run());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  Object.assign(globalThis, { __DONEEO_DB__: binding });
  return db;
}

function fold(text: string) {
  return text.normalize("NFD").replace(/\p{Mark}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function phraseIn(line: string, phrase: string) {
  return ` ${fold(line)} `.includes(` ${fold(phrase)} `);
}

function literalAnswers(scenario: Scenario): Record<string, Answer> {
  const words = fold(scenario.request);
  const hasStairs = /stairs|escalier|marche/.test(words) && !/no stairs|sans escalier|pas d escalier/.test(words);
  const access = hasStairs ? "Stairs as described in my request; please plan for that access." : "Clear path, someone onsite to open, curb access available.";
  const scheduling = `${scenario.localDate} at ${scenario.startLocalTime}${scenario.recurring ? `, then ${scenario.recurring.frequency} for ${scenario.recurring.occurrences} visits` : ""}`;
  const purchases = scenario.equipment.some(item => item.source === "purchase");
  const supplied = scenario.equipment.filter(item => item.source === "provided").map(item => item.name);
  const scope = scenario.tasks.map(task => task.label).join("; ").slice(0, 285);
  const answer: Record<string, Answer> = {
    schedule: scheduling, service_address: scenario.serviceAddress, onsite_address: scenario.serviceAddress,
    pickup_address: scenario.pickupAddress, delivery_address: scenario.deliveryAddress,
    compound_pickup_address: scenario.pickupAddress, compound_donation_address: scenario.deliveryAddress,
    customer_help: scenario.customerHelps, pickup_contact_help: false,
    site_access: access, home_access: "Someone will open the door.",
    handling_access: access, delivery_pickup_access: access, delivery_dropoff_access: access,
    condition_value: "Normal used condition; please confirm and protect the item onsite.",
    instructions: !/missing instructions|sans instructions/.test(words),
    surface_notes: /unscent|fragrance free|sans parfum/.test(words) ? "Use the fragrance-free product described." : "Avoid abrasive products unless approved.",
    pets: /chien|dog|cat|chat /.test(words),
    emergency_contact: "Contact the test customer in Doneeo.",
    retailer_pickup_status: "Ready for pickup", retailer_release_details: "Use test order reference SIM-" + scenario.id,
    dishwasher_model: "Standard 24-inch freestanding unit; verify fit before committing.",
    building_permission: "Yes — approved",
    old_dishwasher: /old dishwasher|existing dishwasher|ancien lave|vieux lave/.test(words),
    dishwasher_parts: purchases ? "No — parts needed" : "Yes — all included",
    task_details: scope, item: scope, maintenance_item: scope,
    maintenance_condition: /leak|fuite|damage|endommage|fendu|rouille/.test(words)
      ? "Please assess the condition described in my request, confirm any other damage and ask me before expanding the work."
      : "The item is accessible and has ordinary wear. No damage beyond what the request describes.",
    tools: supplied.length > 0,
    furniture_models: scenario.request.slice(0, 280),
    parts_complete: /missing|manqu|not sure|incertain/.test(words) ? "Delivered but not checked" : "Yes — checked",
    furniture_anchoring: /no anchor|pas besoin d ancrage|sans ancrage/.test(words) ? "No" : "Not sure",
    packaging_removal: /take (?:the )?(?:boxes|packaging)|emballage.*(?:recycl|debar)|remove (?:the )?packaging/.test(words) && !/no packaging removal/.test(words),
    packaging_destination: "Building recycling area", cleaning_safety_followup: /unscent|fragrance free|sans parfum/.test(words)
      ? "Please use the supplied fragrance-free product." : "No special allergies reported. Check the surface before choosing products.",
    organization_size: "Please start with the area described in my request; the path is kept clear.",
    sorting_decisions: scenario.customerHelps ? "I will decide during the job" : "Rules supplied in advance",
    organization_heavy_items: /\b(?:[5-9]\d|\d{3})\s?kg\b/.test(words),
    disposal_scope: /donat|donner|recycl/.test(words) ? "Donation/recycling only" : "No removal",
    yard_equipment: supplied.length ? supplied.join(", ") : "Please coordinate the tools; none are confirmed onsite.",
    yard_disposal: "Use municipal collection", visit_update: "Completion note", preferred_visits: scheduling,
  };
  if (scenario.recurring) answer.frequency = scenario.recurring.frequency;
  if (/drywall|gypse|placo/.test(words)) answer.wall_type = "Drywall";
  if (/concrete|brick|beton|brique/.test(words)) answer.wall_type = "Concrete or brick";
  if (/move out|demenagement|moving out/.test(words)) answer.cleaning_depth = "Move-in or move-out clean";
  else if (/deep clean|grand menage|heavy dirt/.test(words)) answer.cleaning_depth = "Deep clean";
  else if (/clean|nettoy|menage|vacuum|mop|aspir/.test(words)) answer.cleaning_depth = "Standard clean";
  if (/clean|nettoy|menage|vacuum|mop|aspir/.test(words)) answer.cleaning_scope = scope;
  if (/all parts|toutes les vis|hardware is here|have the mounting kit/.test(words)) answer.fasteners = "All included";
  if (/plug in|prise existante|sur prise/.test(words)) answer.dishwasher_power_connection = "Plug-in outlet";
  if (/hardwire|raccorde directement/.test(words)) answer.dishwasher_power_connection = "Hardwired";
  if (/existing hookups|existing connections|raccords existants|deja en place/.test(words)) answer.dishwasher_connection_scope = "Yes — existing connections";
  if (/new water line|modify.*connection|nouveau raccord/.test(words)) answer.dishwasher_connection_scope = "New or modified connections";
  if (/same provider|meme personne/.test(words)) answer.preferred_provider = "Yes, same provider";
  if (/prepaid|precommande|deja paye|pay the store/.test(words)) answer.grocery_method = "Order prepared for pickup";
  else if (/grocery|groceries|epicerie/.test(words)) answer.grocery_method = "Provider shops from my list";
  if (scenario.requiredTrade !== null) answer.regulated = true;
  if (scenario.requiredTrade === "Electrical") {
    answer.electrical_scope = /circuit|panel|new wiring|panneau|nouveau circuit/.test(words) ? "Circuit, panel or new wiring" : "Hardwired fixture, switch or outlet";
    answer.electrical_symptom = "The outcome and existing condition are as described. Please verify onsite before any work and ask me before changing scope.";
  } else if (/ampoule|bulb|plug in lamp|lampe sur prise/.test(words)) {
    answer.electrical_scope = "Bulb or plug-in lamp only";
    answer.fixture_parts = purchases ? "Needs purchase" : "Yes";
    answer.work_height = "Normal reach";
  }
  if (/regular boxes|cartons de livres|boites de livres|household/.test(words)) answer.handling_contents = "Ordinary household items";
  if (/closet|placard/.test(words)) answer.handling_destination = "Closet at the same address.";
  if (/garage/.test(words)) answer.handling_destination = "Garage as described in my request.";
  if (/next room|autre piece/.test(words)) answer.handling_destination = "The next room, at the same address.";
  if (/ground floor|rez de chaussee|niveau rue/.test(words)) {
    answer.stop_1_floor = "Ground floor";
    if (!hasStairs) answer.stop_2_floor = "Ground floor";
  }
  if (/elevator|ascenseur/.test(words)) {
    const noElevator = /no elevator|sans ascenseur|pas d ascenseur/.test(words);
    answer.stop_1_elevator = !noElevator;
    answer.stop_2_elevator = !noElevator;
  }
  if (!/no parking|stationnement.*(?:limite|interdit)|parking restrictions/.test(words)) {
    answer.stop_1_vehicle_access = "Yes — close access";
    answer.stop_2_vehicle_access = "Yes — close access";
  }
  if (/original box|emballage d origine|factory packaging/.test(words)) answer.delivery_packaging = true;
  if (/sans emballage|no packaging|unboxed/.test(words)) answer.delivery_packaging = false;
  const weight = scenario.request.match(/\b\d{1,3}\s?(?:kg|lbs?)\b/gi);
  if (weight?.length) answer.handling_size_weight = weight[0];
  return { ...answer, ...scenario.scriptedClarifications };
}

function answerFor(question: PlannerQuestion, scenario: Scenario, values: Record<string, Answer>) {
  let value = values[question.id];
  if (value === undefined && question.id.startsWith("customer_help")) value = scenario.customerHelps;
  if (value === undefined && /^stop_\d+_address$/.test(question.id)) {
    value = question.id === "stop_1_address" ? scenario.pickupAddress : scenario.deliveryAddress;
  }
  if (question.id === "wall_type" && value === "Drywall" && question.options?.includes("Drywall with studs")) value = "Drywall with studs";
  if (typeof value === "string" && question.options?.length && !question.options.includes(value)) return undefined;
  if (value === "") return undefined;
  return value;
}

function scorePlan(analysis: PlannerAnalysis | undefined, scenario: Scenario) {
  // Scope is judged against operational task evidence, excluding the raw request, summary and answers.
  const steps = [...(analysis?.tasks ?? []), ...(analysis?.executionSteps ?? []), ...(analysis?.intelligence?.primitives ?? []).map(item => item.label),
    ...(analysis?.routeNodes ?? []).flatMap(node => node.actions)];
  return scenario.tasks.map(task => ({
    target: task.label,
    evidence: steps.find(line => task.signals.some(signal => phraseIn(line, signal))) ?? null,
  }));
}

async function runScenario(scenario: Scenario, includeQuotes = true, customer?: CustomerSimulation, simulateCustomer?: CustomerSimulator) {
  const turns: Array<{ kind: string; input: Record<string, unknown>; status: number; ms: number; output: PlannerResponse }> = [];
  const tried = new Set<string>();
  const repeated = new Set<string>();
  const alreadyKnown = new Set<string>();
  const values = { ...literalAnswers(scenario), ...customer?.answers };
  async function send(kind: string, input: Record<string, unknown>): Promise<PlannerResponse> {
    const start = performance.now();
    try {
      const response = await POST(new Request("http://localhost/api/plan", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...input, operationId: `sim-${scenario.id}-${turns.length + 1}`, correlationId: `sim-${scenario.id}` }),
      }));
      const output = await response.json() as PlannerResponse;
      for (const question of output.analysis?.questions ?? []) {
        if (question.required === false) continue;
        const known = output.analysis?.extractedAnswers?.[question.id];
        if (typeof known === "boolean" || (typeof known === "string" && known.trim())) alreadyKnown.add(question.id);
      }
      turns.push({ kind, input, status: response.status, ms: Math.round(performance.now() - start), output });
      return output;
    } catch (error) {
      const output = { error: error instanceof Error ? error.message : String(error) };
      turns.push({ kind, input, status: 500, ms: Math.round(performance.now() - start), output });
      return output;
    }
  }
  let state = await send("initial_request", { request: scenario.request });
  let lastAnalysis = state.analysis;
  const firstTaskCoverage = scorePlan(lastAnalysis, scenario);
  const initialQuestionCount = lastAnalysis?.questions.filter(question => question.required !== false).length ?? 0;
  for (let iteration = 0; iteration < 8 && state.analysis && !state.error; iteration++) {
    const followup = { workCaseId: state.workCaseId, expectedStateVersion: state.stateVersion };
    if (state.requirementReady) {
      state = await send("confirm_plan", { ...followup, confirmPlan: true });
      lastAnalysis = state.analysis ?? lastAnalysis;
      break;
    }
    const needed = state.analysis.questions.filter(question => question.required !== false);
    for (const question of needed) if (tried.has(question.id) || Object.hasOwn(state.answers ?? {}, question.id)) repeated.add(question.id);
    const answers: Record<string, Answer> = {};
    const unanswered = needed.filter(question => !tried.has(question.id) && !Object.hasOwn(state.answers ?? {}, question.id));
    for (const question of unanswered) {
      const answer = answerFor(question, scenario, values);
      if (answer !== undefined) answers[question.id] = answer;
    }
    // In follow-up mode resolve missing facts alongside scripted ones, before
    // the next planning call. Never pay twice for the same question or ask
    // the fictional customer to rewrite the original scope to clear a block.
    const attempts = customer?.attempts;
    const pending = attempts ? unanswered.filter(question =>
      question.id !== "scope_details" && !Object.hasOwn(answers, question.id)
      && !attempts.some(attempt => attempt.questionIds.includes(question.id))) : unanswered;
    const withinBudget = attempts ? attempts.length < maxCustomerBatches
      && attempts.every(attempt => attempt.returned && !attempt.error)
      : !customer?.batch && !Object.keys(answers).length;
    if (pending.length && customer && simulateCustomer && withinBudget) {
      const batch = await simulateCustomer(scenario, pending, { ...state.answers, ...answers });
      try {
        const returned = JSON.parse(batch.reply ?? "null") as { answers?: Record<string, unknown> } | null;
        for (const question of pending) {
          const answer = returned?.answers?.[question.id];
          if (question.type === "boolean" && typeof answer === "boolean") {
            answers[question.id] = customer.answers[question.id] = answer;
          } else if (question.type !== "boolean" && typeof answer === "string" && answer.trim()
            && answer.length <= 300 && (!question.options?.length || question.options.includes(answer))) {
            answers[question.id] = customer.answers[question.id] = answer.trim();
          }
        }
      } catch {
        batch.error = "Invalid simulated customer JSON";
      }
      attempts?.push({ ...batch, questionIds: pending.map(question => question.id) });
      customer.batch = attempts && attempts.length > 1 ? {
        ...batch, reply: undefined,
        totalMs: attempts.reduce((sum, call) => sum + call.totalMs, 0),
        inputTokens: attempts.reduce((sum, call) => sum + (call.inputTokens ?? 0), 0),
        cachedInputTokens: attempts.reduce((sum, call) => sum + (call.cachedInputTokens ?? 0), 0),
        outputTokens: attempts.reduce((sum, call) => sum + (call.outputTokens ?? 0), 0),
      } : batch;
      if (rejectedByProvider(batch)) break;
    }
    for (const questionId of Object.keys(answers)) {
      tried.add(questionId);
      if (customer && Object.hasOwn(customer.answers, questionId)) customer.usedQuestionIds.push(questionId);
    }
    if (!Object.keys(answers).length) break;
    state = await send("customer_followup", { ...followup, answers });
    lastAnalysis = state.analysis ?? lastAnalysis;
  }
  const taskCoverage = scorePlan(lastAnalysis, scenario);
  const analysis = lastAnalysis;
  const options = state.planConfirmed && analysis ? optionsFor(analysis, state.answers ?? {}) : [];
  const optionChecks = options.map(option => ({
    key: option.key, assignedCount: option.teamFormation.length,
    coversAllEngineTasks: (analysis?.tasks ?? []).every((_, index) => option.serviceAssignments.some(assignment => assignmentCoversTask(assignment, index + 1))),
    meetsExpectedCrewFloor: option.teamFormation.length >= scenario.minWorkers,
  }));
  // Check the same quote endpoint the customer uses, on the isolated data store.
  const quoteChecks = [];
  for (const option of includeQuotes ? options : []) {
    const result = await workOrderOperation(new Request("http://localhost/api/operations", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "quote_work_order", workCaseId: state.workCaseId,
        requirementContractRef: state.requirementContractRef, expectedStateVersion: state.stateVersion, optionKey: option.key }),
    }));
    const reply = await result.json() as { total?: number; error?: string };
    quoteChecks.push({ key: option.key, status: result.status, total: reply.total ?? null, error: reply.error ?? null });
  }
  return {
    id: scenario.id, turns, modes: [...new Set(turns.map(turn => turn.output.mode).filter(Boolean))],
    firstMs: turns[0].ms, planConfirmed: state.planConfirmed === true, initialQuestionCount,
    templateUsed: turns.some(turn => turn.output.confirmedTemplateUsed === true),
    taskMlUsed: turns.some(turn => Boolean(turn.output.analysis?.localTaskModel)),
    questionIdsAlreadyKnown: [...alreadyKnown],
    incompleteConfirmed: state.planConfirmed === true && (!analysis?.intelligence?.workstreams.length
      || analysis.intelligence.workstreams.some(stream => stream.phaseIds.length === 0
        || stream.phaseIds.some(id => id === "general_assess" || !analysis.intelligence?.primitives.some(phase => phase.id === id)))),
    lastError: state.error ?? null, questionIdsRepeatedAfterAnswer: [...repeated],
    openQuestions: analysis?.questions.filter(question => question.required !== false) ?? [],
    gateStatus: analysis?.rulesGate?.status ?? null, gateIssues: analysis?.rulesGate?.issues ?? [],
    firstTaskCoverage, taskCoverage, taskCoverageCompleteBySignals: taskCoverage.every(task => task.evidence !== null),
    recurringDetected: analysis?.recurrence.recurring ?? null, recurringFrequency: analysis?.recurrence.frequency ?? null,
    recurringCadence: analysis?.recurrence.cadence ?? null,
    proposedCrew: analysis?.recommendedTeamSize ?? null, assignedQualification: analysis?.rulesGate?.providerClass ?? null,
    sampleMatcher: { available: options.length > 0, options, optionChecks, quoteChecks },
  };
}

const [input, output, ...flags] = process.argv.slice(2);
const memoryFlags = flags.filter(flag => ["natural", "--memory-off", "--memory-warm"].includes(flag));
const taskMlFlags = flags.filter(flag => ["--task-ml-off", "--task-ml-on"].includes(flag));
const ollamaFlags = flags.filter(flag => flag === "--ollama");
const openAIFlags = flags.filter(flag => flag === "--openai");
const replayFlags = flags.filter(flag => flag.startsWith("--replay=") && flag.length > "--replay=".length);
const proactiveFlags = flags.filter(flag => flag === "--proactive-plan");
const followupFlags = flags.filter(flag => flag === "--customer-followups");
const captureFlags = flags.filter(flag => flag.startsWith("--customer-ai-capture=") && flag.length > "--customer-ai-capture=".length);
const customerReplayFlags = flags.filter(flag => flag.startsWith("--customer-ai-replay=") && flag.length > "--customer-ai-replay=".length);
const intakeReplayFlags = flags.filter(flag => flag.startsWith("--intake-replay=") && flag.length > "--intake-replay=".length);
const planReplayFlags = flags.filter(flag => flag.startsWith("--plan-replay=") && flag.length > "--plan-replay=".length);
const providerFlags = ollamaFlags.length + openAIFlags.length + replayFlags.length;
const customerFlags = captureFlags.length + customerReplayFlags.length;
const useOpenAI = openAIFlags.length === 1;
if (!input || !output || memoryFlags.length > 1 || taskMlFlags.length > 1 || providerFlags > 1
  || customerFlags > 1 || proactiveFlags.length > 1 || intakeReplayFlags.length > 1
  || planReplayFlags.length > 1 || (planReplayFlags.length && !proactiveFlags.length)
  || (!useOpenAI && (proactiveFlags.length || intakeReplayFlags.length))
  || followupFlags.length > 1 || (followupFlags.length && (!useOpenAI || !captureFlags.length || intakeReplayFlags.length || planReplayFlags.length))
  || (captureFlags.length && replayFlags.length)
  || flags.length !== memoryFlags.length + taskMlFlags.length + providerFlags + customerFlags + proactiveFlags.length + intakeReplayFlags.length + planReplayFlags.length + followupFlags.length) {
  throw new Error("Usage: node --import tsx run_planner.ts cases.json planner.jsonl [--memory-off|--memory-warm] [--task-ml-off|--task-ml-on] [--ollama|--openai|--replay=prior-openai.jsonl] [--proactive-plan] [--intake-replay=planner.jsonl] [--plan-replay=planner.jsonl] [--customer-ai-capture=answers.jsonl [--customer-followups]|--customer-ai-replay=answers.jsonl]");
}
const useOllama = ollamaFlags.length === 1;
const proactive = proactiveFlags.length === 1;
const replayInput = replayFlags[0]?.slice("--replay=".length);
const captureOutput = captureFlags[0]?.slice("--customer-ai-capture=".length);
const customerReplayInput = customerReplayFlags[0]?.slice("--customer-ai-replay=".length);
const intakeReplayInput = intakeReplayFlags[0]?.slice("--intake-replay=".length);
const openAIKey = useOpenAI || captureOutput ? process.env.OPENAI_API_KEY : undefined;
if ((useOpenAI || captureOutput) && !openAIKey) throw new Error("OpenAI simulation needs a server-side OPENAI_API_KEY.");
const runtime = globalThis as typeof globalThis & {
  __DONEEO_SIMULATION_ARCHITECT__?: typeof requestOllamaDraft;
  __DONEEO_SIMULATION_ARCHITECT_LABEL__?: "openai-replay";
};
const originalFetch = globalThis.fetch;
const [memory = "natural"] = memoryFlags;
const [taskMlFlag] = taskMlFlags;
if (taskMlFlag) process.env.DONEEO_TASK_ML = taskMlFlag === "--task-ml-off" ? "off" : "on";
for (const name of ["GEMINI_API_KEY", "XAI_API_KEY", "GROK_API_KEY", "Grok", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_MAPS_API_KEY", "GOOglemap_API_KEY"]) delete process.env[name];
if (useOpenAI) {
  process.env.DONEEO_PLAN_AI = "on";
  process.env.DONEEO_PLAN_AI_VALIDATION = "off";
}
process.env.DONEEO_PLAN_AI_FINAL_DRAFT = proactive ? "on" : "off";
process.env.DONEEO_PLAN_AI_QUESTION_REVIEW ??= "off";
const scenarios: Scenario[] = JSON.parse(readFileSync(input, "utf8"));
const savedDrafts = replayInput ? readSavedDrafts(replayInput, scenarios) : undefined;
const savedIntake = intakeReplayInput ? readSavedDrafts(intakeReplayInput, scenarios, false) : undefined;
const savedPlans = planReplayFlags.length
  ? readSavedDrafts(planReplayFlags[0].slice("--plan-replay=".length), scenarios, false, "plan") : undefined;
const customerReplay = customerReplayInput ? readCustomerAnswers(customerReplayInput, scenarios) : undefined;
let blockedReplayFetches = 0;
const blockReplayFetch: typeof fetch = async () => {
  blockedReplayFetches++;
  throw new Error("Network requests are disabled during saved-draft replay.");
};
if (memory === "--memory-off") {
  D1PlanTemplateStore.prototype.find = async () => null;
  D1PlanTemplateStore.prototype.record = async () => {};
}
type TemplateRow = { source_key: string; signature: string; definition_json: string; confirmed_at: string };
let templates: TemplateRow[] = [];
if (memory === "--memory-warm") {
  const primingDb = bindIsolatedDatabase();
  try {
    if (savedDrafts) globalThis.fetch = blockReplayFetch;
    for (const scenario of scenarios) await runScenario(scenario, false);
    if (blockedReplayFetches) throw new Error("The warm-up tried to reach an external service.");
    templates = primingDb.prepare("SELECT source_key, signature, definition_json, confirmed_at FROM confirmed_plan_templates").all() as TemplateRow[];
  } finally {
    globalThis.fetch = originalFetch;
    primingDb.close();
  }
}
const db = bindIsolatedDatabase();
const file = openSync(output, "wx");
const customerFile = captureOutput ? openSync(captureOutput, "wx") : undefined;
type PlannerCall = OpenAIUsage & { phase: "intake" | "plan"; source: "openai" | "replay" };
type OpenAIReplay = OpenAIUsage & { calls: number; attempts: PlannerCall[] };

type SavedDraft = { reply: string; model?: string };

function readSavedDrafts(file: string, cases: Scenario[], requireAll = true, phase: PlannerCall["phase"] = "intake") {
  const selectedCases = new Map(cases.map(scenario => [scenario.id, scenario]));
  const drafts = new Map<string, SavedDraft>();
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const row = JSON.parse(line) as {
      id?: string;
      openai?: { reply?: string; model?: string; attempts?: PlannerCall[] };
      turns?: { input?: { request?: string } }[];
    };
    const scenario = row.id ? selectedCases.get(row.id) : undefined;
    if (!scenario) continue;
    if (drafts.has(scenario.id)) throw new Error(`Multiple saved replies for scenario ${scenario.id}.`);
    if (row.turns?.[0]?.input?.request !== scenario.request) {
      throw new Error(`The saved request does not match scenario ${scenario.id}.`);
    }
    const intake = row.openai?.attempts?.find(attempt => attempt.phase === phase && attempt.returned)
      ?? (phase === "intake" && !row.openai?.attempts ? row.openai : undefined);
    if (typeof intake?.reply !== "string" || !intake.reply.trim()) {
      if (!requireAll) continue;
      throw new Error(`No completed OpenAI reply for scenario ${scenario.id}.`);
    }
    drafts.set(scenario.id, { reply: intake.reply, model: intake.model });
  }
  for (const scenario of cases) {
    if (requireAll && !drafts.has(scenario.id)) throw new Error(`No saved result for scenario ${scenario.id}.`);
  }
  return drafts;
}

function readCustomerAnswers(file: string, cases: Scenario[]) {
  const matched = new Map<string, Record<string, Answer>>();
  const selected = new Map(cases.map(scenario => [scenario.id, scenario]));
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const packet = JSON.parse(line) as { id?: string; request?: string; answers?: Record<string, unknown> };
    const scenario = packet.id ? selected.get(packet.id) : undefined;
    if (!scenario) continue;
    if (matched.has(scenario.id) || packet.request !== scenario.request || !packet.answers || Array.isArray(packet.answers)) {
      throw new Error(`Invalid saved customer answers for scenario ${scenario.id}.`);
    }
    const answers = Object.fromEntries(Object.entries(packet.answers).map(([id, answer]) => {
      if (!/^[a-z0-9_]{1,64}$/i.test(id) || (typeof answer !== "boolean"
        && (typeof answer !== "string" || !answer.trim() || answer.length > 300))) {
        throw new Error(`Invalid saved customer answer for scenario ${scenario.id}.`);
      }
      return [id, answer];
    }));
    matched.set(scenario.id, answers);
  }
  for (const scenario of cases) {
    if (!matched.has(scenario.id)) throw new Error(`No saved customer answer record for scenario ${scenario.id}.`);
  }
  return matched;
}

const openAIResponses = "https://api.openai.com/v1/responses";

function rejectedByProvider(attempt: OpenAIUsage) {
  return attempt.status !== undefined && attempt.status >= 400 && attempt.status < 500;
}

async function requestWithUsage(attempt: OpenAIUsage, options?: RequestInit) {
  const start = performance.now();
  try {
    const response = await originalFetch(openAIResponses, options);
    attempt.status = response.status;
    const data = await response.clone().json().catch(() => null) as {
      status?: string;
      model?: string;
      output?: { type: string; content?: { type: string; text?: string }[] }[];
      usage?: { input_tokens?: number; input_tokens_details?: { cached_tokens?: number }; output_tokens?: number };
      error?: { code?: string; param?: string };
      incomplete_details?: { reason?: string };
    } | null;
    if (typeof data?.model === "string") attempt.model = data.model;
    attempt.inputTokens = data?.usage?.input_tokens;
    attempt.cachedInputTokens = data?.usage?.input_tokens_details?.cached_tokens;
    attempt.outputTokens = data?.usage?.output_tokens;
    if (data?.status === "completed" && Array.isArray(data.output)) {
      const content = data.output.flatMap(item => item.type === "message" ? item.content ?? [] : []);
      attempt.reply = content.filter(part => part.type === "output_text").map(part => part.text ?? "").join("");
      attempt.returned = Boolean(attempt.reply.trim());
    }
    if (!attempt.returned) {
      const code = data?.error?.code ?? data?.incomplete_details?.reason;
      const param = data?.error?.param;
      attempt.error = typeof code === "string" && /^[a-z0-9_]+$/i.test(code) ? code
        : typeof param === "string" && /^[a-z0-9_.]+$/i.test(param) ? `HTTP ${response.status}, field ${param}`
          : `HTTP ${response.status}, no complete reply`;
    }
    return response;
  } catch (error) {
    attempt.error = error instanceof Error ? error.name : "OpenAI request failed";
    throw error;
  } finally {
    attempt.totalMs = Math.round(performance.now() - start);
  }
}

async function simulateOpenAICustomer(scenario: Scenario, questions: PlannerQuestion[], answers: Record<string, Answer>) {
  const attempt: OpenAIUsage = { totalMs: 0, returned: false };
  await requestWithUsage(attempt, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${openAIKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || "gpt-6-luna",
      instructions: `Roleplay a fictional customer in a QA simulation. Return only JSON in the form {"answers":{"question_id":"short answer"}}. Use existing facts and previous answers where relevant. Invent realistic fictional missing details for the existing tasks only. Correct a mistaken premise rather than agreeing to new tasks that are not in the request. Use exact listed options and real JSON booleans for yes/no fields. Use YYYY-MM-DD for dates and use the test appointment date when the question asks which date a stated access window applies to. Start a civic address with its street number followed by a space and the street name, without a comma between them. Keep each answer under 300 characters. Do not invent personal contacts or access codes.`,
      input: `Return a JSON object with the fictional customer's answers.\n${JSON.stringify({
        request: scenario.request, locale: scenario.locale, appointmentDate: scenario.localDate, answered: answers,
        questions: questions.map(({ id, label, type, options }) => ({ id, label, type, options })),
      })}`,
      store: false, reasoning: { effort: "low" }, text: { format: { type: "json_object" } }, max_output_tokens: 1_024,
    }),
  }).catch(() => undefined);
  return attempt;
}

function recordOpenAIReplay(attempt: OpenAIReplay, saved?: SavedDraft, savedPlan?: SavedDraft): typeof fetch {
  return async (resource, options) => {
    if (String(resource) !== openAIResponses) throw new Error("The simulation only permits the OpenAI Responses endpoint.");
    const phase = String(options?.body ?? "").includes("Draft the complete execution plan") ? "plan" : "intake";
    if ((!proactive && attempt.attempts.length) || attempt.attempts.some(call => call.phase === phase)) {
      throw new Error("The simulation permits at most one OpenAI attempt per enabled planning phase.");
    }
    const replay = phase === "intake" ? saved : savedPlan;
    const call: PlannerCall = { phase, source: replay ? "replay" : "openai", returned: false, totalMs: 0 };
    attempt.attempts.push(call);
    if (!proactive || attempt.attempts.length === 2) delete process.env.OPENAI_API_KEY;
    if (replay) {
      Object.assign(call, { returned: true, reply: replay.reply, model: replay.model, status: 200 });
      if (attempt.reply === undefined) Object.assign(attempt, { returned: true, reply: replay.reply, model: replay.model, status: 200 });
      return Response.json({ status: "completed", model: replay.model, output: [{ type: "message", content: [{ type: "output_text", text: replay.reply }] }] });
    }
    attempt.calls++;
    try {
      // Batch requests can wait longer than chat. A retry requires an explicit new batch.
      return await requestWithUsage(call, { ...options, signal: AbortSignal.timeout(35_000) });
    } finally {
      if (rejectedByProvider(call)) delete process.env.OPENAI_API_KEY;
      attempt.status = call.status;
      attempt.error = call.error;
      attempt.returned ||= call.returned;
      attempt.totalMs += call.totalMs;
      if (attempt.reply === undefined) Object.assign(attempt, { reply: call.reply, model: call.model });
      attempt.inputTokens = (attempt.inputTokens ?? 0) + (call.inputTokens ?? 0);
      attempt.cachedInputTokens = (attempt.cachedInputTokens ?? 0) + (call.cachedInputTokens ?? 0);
      attempt.outputTokens = (attempt.outputTokens ?? 0) + (call.outputTokens ?? 0);
    }
  };
}

try {
  if (savedDrafts) globalThis.fetch = blockReplayFetch;
  const insertTemplate = db.prepare("INSERT INTO confirmed_plan_templates (source_key, signature, definition_json, confirmed_at) VALUES (?, ?, ?, ?)");
  for (const template of templates) insertTemplate.run(template.source_key, template.signature, template.definition_json, template.confirmed_at);
  const taskMl = process.env.DONEEO_TASK_ML === "off" ? "off" : "on";
  const learningCaseFor = db.prepare("SELECT 1 FROM job_learning_cases WHERE work_case_id = ? AND requirement_ref = ?");
  let plannerCalls = 0;
  for (const scenario of scenarios) {
    const openai: OpenAIReplay | undefined = useOpenAI ? { calls: 0, totalMs: 0, returned: false, attempts: [] } : undefined;
    const customer: CustomerSimulation | undefined = captureOutput || customerReplay ? {
      answers: customerReplay?.get(scenario.id) ?? {}, usedQuestionIds: [],
      attempts: followupFlags.length ? [] : undefined,
    } : undefined;
    const saved = savedDrafts?.get(scenario.id);
    const replay = saved ? { source: "openai", calls: 0, used: false, ...saved } : undefined;
    if (replay) {
      runtime.__DONEEO_SIMULATION_ARCHITECT_LABEL__ = "openai-replay";
      runtime.__DONEEO_SIMULATION_ARCHITECT__ = async () => {
        delete runtime.__DONEEO_SIMULATION_ARCHITECT__;
        replay.used = true;
        return replay.reply;
      };
    }
    if (openai && openAIKey) {
      process.env.OPENAI_API_KEY = openAIKey;
      globalThis.fetch = recordOpenAIReplay(openai, savedIntake?.get(scenario.id), savedPlans?.get(scenario.id));
    }
    const ollama: { calls: number; totalMs: number; returned: boolean; reply?: string; error?: string } = {
      calls: 0, totalMs: 0, returned: false,
    };
    if (useOllama) runtime.__DONEEO_SIMULATION_ARCHITECT__ = async prompt => {
      // Subsequent follow-ups still go through the same planner, with one
      // local model request budget for this scenario.
      delete runtime.__DONEEO_SIMULATION_ARCHITECT__;
      ollama.calls++;
      const start = performance.now();
      try {
        ollama.reply = await requestOllamaDraft(prompt);
        ollama.returned = true;
        return ollama.reply;
      } catch (error) {
        ollama.error = error instanceof Error ? error.message : "Local architect failed";
        throw error;
      } finally {
        ollama.totalMs = Math.round(performance.now() - start);
      }
    };
    const result = await runScenario(scenario, true, customer, captureOutput
      ? (current, questions, answers) => openai?.attempts.some(call => rejectedByProvider(call))
        ? Promise.resolve({ totalMs: 0, returned: false, error: "Planner request was rejected" })
        : simulateOpenAICustomer(current, questions, answers)
      : undefined);
    delete runtime.__DONEEO_SIMULATION_ARCHITECT__;
    if (replay) delete runtime.__DONEEO_SIMULATION_ARCHITECT_LABEL__;
    delete process.env.OPENAI_API_KEY;
    if (useOpenAI) globalThis.fetch = originalFetch;
    if (blockedReplayFetches) throw new Error("Saved-draft replay tried to reach an external service.");
    const last = result.turns.at(-1)?.output;
    const learningCaseRecorded = Boolean(last?.workCaseId && last.requirementContractRef
      && learningCaseFor.get(last.workCaseId, last.requirementContractRef));
    writeSync(file, JSON.stringify({ ...result, taskMl, learningCaseRecorded, ollama, openai, replay, customer }) + "\n");
    if (customerFile !== undefined && customer) {
      writeSync(customerFile, JSON.stringify({ id: scenario.id, request: scenario.request, answers: customer.answers }) + "\n");
    }
    plannerCalls += result.turns.length;
    if (useOllama) process.stdout.write(`${scenario.id} · ${ollama.calls} Ollama calls · ${ollama.totalMs} ms${ollama.error ? ` · ${ollama.error}` : ""}\n`);
    if (replay) process.stdout.write(`${scenario.id} · saved reply ${replay.used ? "used" : "unused"} · 0 external calls\n`);
    if (openai) {
      process.stdout.write(`${scenario.id} · ${openai.calls} OpenAI calls · ${openai.totalMs} ms${openai.error ? ` · ${openai.error}` : ""}\n`);
    }
    if (customer?.batch) {
      process.stdout.write(`${scenario.id} · simulated customer answers ${customer.usedQuestionIds.length} in ${customer.attempts?.length ?? 1} batch(es)${customer.batch.error ? ` · ${customer.batch.error}` : ""}\n`);
    }
    if (openai?.attempts.some(rejectedByProvider) || (customer?.batch && rejectedByProvider(customer.batch))) {
      throw new Error("OpenAI rejected the request. Stopped the simulation after saving the completed cases.");
    }
  }
  process.stdout.write(`${scenarios.length} Doneeo cases, ${plannerCalls} planner calls, ${templates.length} primed templates.\n`);
} finally {
  delete runtime.__DONEEO_SIMULATION_ARCHITECT__;
  if (savedDrafts) delete runtime.__DONEEO_SIMULATION_ARCHITECT_LABEL__;
  delete process.env.OPENAI_API_KEY;
  globalThis.fetch = originalFetch;
  closeSync(file);
  if (customerFile !== undefined) closeSync(customerFile);
  db.close();
}
