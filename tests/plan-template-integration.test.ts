import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { assignmentCoversTask, optionsFor } from "../app/_domain/plan-options";
import { POST } from "../app/api/plan/route";
import type { D1DatabaseLike, D1PreparedStatementLike } from "../lib/application/d1-requirement-contract-store";
import { planTemplateSignature } from "../lib/plan-template";
import type { PlannerAnalysis } from "../lib/planner";

type RouteState = {
  analysis: PlannerAnalysis;
  answers: Record<string, string | boolean>;
  mode: string;
  workCaseId: string;
  requirementContractRef?: string;
  stateVersion: number;
  correlationId: string;
  requirementReady: boolean;
  planConfirmed: boolean;
  templateRecorded?: boolean;
  confirmedTemplateUsed?: boolean;
};

type SqliteStatement = D1PreparedStatementLike & { execute(): { results: unknown[]; meta: { changes: number } } };
type TemplateRow = { source_key: string; signature: string; definition_json: string; confirmed_at: string };
type LearningRow = {
  case_id: string;
  features_json: string;
  label_source: string;
  review_status: string;
  completed_at: string | null;
  completion_source: string | null;
};

function d1Binding(database: DatabaseSync): D1DatabaseLike {
  function prepare(sql: string, values: SQLInputValue[] = []): SqliteStatement {
    const query = database.prepare(sql);
    return {
      bind: (...params) => prepare(sql, params as SQLInputValue[]),
      first: async <T>() => (query.get(...values) as T | undefined) ?? null,
      all: async <T>() => ({ results: query.all(...values) as T[] }),
      execute: () => query.columns().length
        ? { results: query.all(...values), meta: { changes: 0 } }
        : { results: [], meta: { changes: Number(query.run(...values).changes) } },
    };
  }
  return {
    prepare,
    async batch<T>(statements: D1PreparedStatementLike[]) {
      database.exec("BEGIN");
      try {
        const results = statements.map(statement => (statement as SqliteStatement).execute());
        database.exec("COMMIT");
        return results as T[];
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

async function submit(body: Record<string, unknown>): Promise<RouteState> {
  const response = await POST(new Request("http://localhost/api/plan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
  const text = await response.text();
  assert.equal(response.status, 200, text);
  return JSON.parse(text) as RouteState;
}

function continueCase(state: RouteState, operationId: string) {
  return { workCaseId: state.workCaseId, expectedStateVersion: state.stateVersion, correlationId: state.correlationId, operationId };
}

function installPlannerDatabase(t: TestContext) {
  const database = new DatabaseSync(":memory:");
  const runtime = globalThis as typeof globalThis & { __DONEEO_DB__?: D1DatabaseLike };
  const priorBinding = runtime.__DONEEO_DB__;
  t.after(() => {
    runtime.__DONEEO_DB__ = priorBinding;
    database.close();
  });

  const migrations = new URL("../drizzle/", import.meta.url);
  database.exec("PRAGMA foreign_keys=ON");
  for (const file of readdirSync(migrations).filter(name => name.endsWith(".sql")).sort()) {
    database.exec(readFileSync(new URL(file, migrations), "utf8"));
  }
  runtime.__DONEEO_DB__ = d1Binding(database);
  return database;
}

function isolateProviderEnvironment(t: TestContext, configured = false) {
  const modelKeys = ["GEMINI_API_KEY", "XAI_API_KEY", "GROK_API_KEY", "Grok", "OPENAI_API_KEY", "ANTHROPIC_API_KEY"];
  const keys = [
    ...modelKeys, "OPENAI_MODEL", "OPENAI_REASONING_EFFORT",
    "GOOGLE_MAPS_API_KEY", "GOOglemap_API_KEY", "DONEEO_PLAN_AI", "DONEEO_PLAN_AI_VALIDATION", "DONEEO_TASK_ML",
  ];
  const previous = keys.map(key => [key, process.env[key]] as const);
  for (const key of keys) {
    if (configured && modelKeys.includes(key)) process.env[key] = "test-provider-key";
    else delete process.env[key];
  }
  if (configured) {
    process.env.DONEEO_PLAN_AI = "on";
    process.env.DONEEO_TASK_ML = "on";
  }
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test("the replay architect uses the same pending-plan checks and takes precedence over OpenAI", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t, true);
  const externalFetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("Replay has no hosted provider"); });
  const runtime = globalThis as typeof globalThis & { __DONEEO_SIMULATION_ARCHITECT__?: (prompt: string) => Promise<string> };
  const prior = runtime.__DONEEO_SIMULATION_ARCHITECT__;
  t.after(() => { runtime.__DONEEO_SIMULATION_ARCHITECT__ = prior; });
  let calls = 0;
  runtime.__DONEEO_SIMULATION_ARCHITECT__ = async prompt => {
    calls++;
    assert.match(prompt, /unresolvedWork/);
    return JSON.stringify({
      tasks: ["Sort the garage clutter", "Carry the donation bags to the car", "Vacuum the garage floor"],
      questions: [{ id: "donation_bag_count", label: "How many donation bags should the helper carry?" }],
    });
  };
  const result = await submit({
    request: unresolvedGarageRequest,
    operationId: "ollama-replay",
  });
  assert.equal(calls, 1);
  assert.equal(externalFetch.mock.callCount(), 0);
  assert.match(result.mode, /^ollama-clarification\+/);
  assert.equal(result.analysis.questions[0].id, "donation_bag_count");
  assert.equal(result.requirementReady, false);
  assert.equal(result.planConfirmed, false);
});

test("a split delivery keeps both drop-offs and waits for three separately confirmed addresses", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t, true);
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("This route is planned from the request"); });
  const request = "Récupère quatre établis usagés à Saint-Michel, dépose deux à l'école puis amène les deux autres à l'atelier communautaire à Outremont. J’ai des couvertures de déménagement mais pas de camion.";
  const initial = await submit({ request, operationId: "three-stop-intake" });
  assert.equal(initial.analysis.intelligence?.manpower.minimum, 2);
  assert.equal(initial.analysis.intelligence?.resources.find(item => item.id === "blankets")?.status, "customer_confirmed");
  assert.equal(initial.analysis.intelligence?.resources.find(item => item.id === "vehicle")?.status, "executor_to_verify");
  assert.equal(initial.analysis.routeNodes.length, 0);
  assert.deepEqual(initial.analysis.questions.filter(q => q.id.startsWith("route_handoff_")).map(q => q.id),
    ["route_handoff_1_address", "route_handoff_2_address", "route_handoff_3_address"]);
  assert.equal(initial.requirementReady, false);

  const addresses = ["302 Rue Atlas", "410 Rue du Parc", "780 Rue Saint-Denis"];
  const revised = await submit({
    ...continueCase(initial, "three-stop-addresses"),
    answers: {
      route_handoff_1_address: addresses[0], route_handoff_2_address: addresses[1], route_handoff_3_address: addresses[2],
      route_load_fit: "Each bench weighs about 35 kg and all loading areas are on the ground floor.",
      schedule: "Saturday at 10:30 AM",
    },
  });
  assert.deepEqual(revised.analysis.routeNodes.map(node => node.location), addresses);
  assert.match(revised.analysis.routeNodes[1].actions[0], /deux à l'école/);
  assert.match(revised.analysis.routeNodes[2].actions[0], /deux autres à l'atelier/);
  assert.equal(revised.requirementReady, true, JSON.stringify(revised.analysis.questions));
  assert.equal(revised.planConfirmed, false);
  const confirmed = await submit({ ...continueCase(revised, "three-stop-confirmed"), confirmPlan: true });
  assert.equal(confirmed.planConfirmed, true);
  assert.equal(fetch.mock.callCount(), 0);
});

test("washer delivery without hookup keeps a separate move within the delivery property", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t, true);
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("This scope is planned locally"); });
  const initial = await submit({
    request: "Pick up a used washer from a garage in Lachine, bring it to my LaSalle duplex basement, then move both tall storage shelves from the laundry area into the alcove. No hook-up requested. I already have straps but nobody here can lift.",
    operationId: "washer-and-shelves",
  });
  assert.deepEqual(initial.analysis.routeNodes.map(stop => stop.location), ["a garage in Lachine", "my LaSalle duplex basement"]);
  assert.match(initial.analysis.tasks.at(-1) ?? "", /shelves from the laundry area into the alcove/i);
  assert.doesNotMatch(initial.analysis.executionSteps.join(" "), /install|hook.up|connect/i);
  assert.equal(initial.analysis.intelligence?.manpower.minimum, 2);
  assert.equal(initial.analysis.intelligence?.resources.find(item => item.id === "straps")?.status, "customer_confirmed");
  assert.equal(initial.requirementReady, false);
  assert.equal(fetch.mock.callCount(), 0);
});

test("a repeating laundry handoff preserves the folded return and the customer's drying restriction", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t, true);
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("This errand is planned locally"); });
  const initial = await submit({
    request: "Peux-tu me trouver qqun à Villeray pour ramasser mes sacs de lavage à l’entrée, les déposer à la buanderie puis me rapporter le linge plié, chaque lundi soir pendant deux mois, soit huit passages? Buanderie à 400 m. Pas de séchage chaud pour les 2 sacs bleus.",
    operationId: "laundry-handoff",
  });
  assert.equal(initial.analysis.recurrence.cadence?.visitCount, 8);
  assert.match(initial.analysis.tasks[1], /Pas de séchage chaud pour les 2 sacs bleus/);
  assert.match(initial.analysis.tasks[2], /^Rapporter le linge plié/);
  assert.ok(initial.analysis.questions.some(question => question.id === "laundry_service_handoff"));
  assert.equal(initial.requirementReady, false);
  assert.equal(fetch.mock.callCount(), 0);
});

test("Marketplace couch intake preserves distinct stops, seller handoff, access, and two-mover options", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t, true);
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("This intake runs locally"); });
  const request = "pick up coach baught from market place and bring it to my appartment";
  const initial = await submit({ request, operationId: "marketplace-couch" });
  assert.match(initial.analysis.tasks[0], /pick up the couch/i);
  assert.match(initial.analysis.tasks[1], /deliver the couch/i);
  const questions = new Map(initial.analysis.questions.map(question => [question.id, question]));
  assert.match(questions.get("stop_1_address")?.label ?? "", /seller.*pickup address/i);
  assert.match(questions.get("stop_2_address")?.label ?? "", /delivery address/i);
  assert.notEqual(questions.get("stop_1_access")?.taskBlockId, questions.get("stop_2_access")?.taskBlockId);
  assert.match(questions.get("stop_1_access")?.label ?? "", /pickup.*path/i);
  assert.match(questions.get("stop_2_access")?.label ?? "", /delivery.*path/i);
  assert.match(questions.get("pickup_contact")?.label ?? "", /hand over the couch/i);
  assert.match(questions.get("sofa_details")?.label ?? "", /large and heavy/i);
  assert.equal(initial.requirementReady, false);
  assert.deepEqual(initial.analysis.intelligence?.workstreams.map(stream => stream.minimumCrew), [2, 2]);

  const invalid = await POST(new Request("http://localhost/api/plan", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...continueCase(initial, "marketplace-couch-locality"), answers: { stop_1_address: "Marketplace in Montréal" } }),
  }));
  assert.equal(invalid.status, 422);

  const pickup = "110 Rue Exemple, Montréal";
  const delivery = "240 Rue Exemple, Montréal, apt 5";
  const facts = {
    stop_1_address: pickup, stop_2_address: pickup,
    sofa_details: "84 × 35 × 30 in, about 120 lb",
    pickup_contact: "I will coordinate; seller agreed to hand it over on Saturday morning.",
    stop_1_access: "Ground floor, wide doorway and driveway parking.",
    stop_2_access: "Third floor stairs, clear doorways, curb parking and placement in the living room.",
    schedule: "Saturday at 10 AM",
  };
  const duplicate = await POST(new Request("http://localhost/api/plan", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...continueCase(initial, "marketplace-couch-duplicate"), answers: facts }),
  }));
  assert.equal(duplicate.status, 422);
  const ready = await submit({ ...continueCase(initial, "marketplace-couch-delivery"), answers: { ...facts, stop_2_address: delivery } });
  assert.equal(ready.requirementReady, true, JSON.stringify(ready.analysis.questions));
  assert.deepEqual(ready.analysis.routeNodes.map(node => node.location), [pickup, delivery]);
  const confirmed = await submit({ ...continueCase(ready, "marketplace-couch-confirm"), confirmPlan: true });
  assert.equal(confirmed.planConfirmed, true);
  const options = optionsFor(confirmed.analysis, confirmed.answers);
  assert.ok(options.length > 0);
  assert.ok(options.every(option => option.teamFormation.length >= 2));
  assert.equal(fetch.mock.callCount(), 0);
});

test("confirmed templates persist once, guide similar requests and keep new facts separate", async t => {
  const database = installPlannerDatabase(t);
  isolateProviderEnvironment(t);

  const rows = () => database.prepare(
    "SELECT source_key, signature, definition_json, confirmed_at FROM confirmed_plan_templates",
  ).all() as TemplateRow[];
  const learningRows = () => database.prepare(
    "SELECT case_id, features_json, label_source, review_status, completed_at, completion_source FROM job_learning_cases",
  ).all() as LearningRow[];
  const original = "Move my sofa from the living room to the office, then pick up the TV in Anjou and deliver it to Sherbrooke.";
  const initial = await submit({ request: original, operationId: "template-first-request" });
  assert.equal(initial.planConfirmed, false);
  assert.deepEqual(rows(), []);
  assert.deepEqual(learningRows(), []);

  const facts = {
    onsite_address: "117 Rue PremierSecret, Anjou",
    pickup_address: "231 Rue DeuxiemeSecret, Anjou",
    delivery_address: "342 Rue TroisiemeSecret, Sherbrooke",
    handling_access: "Clear level path with wide doorways",
    handling_size_weight: "23 kg",
    customer_help: true,
    delivery_item_size: "55 inch screen, 20 kg",
    delivery_packaging: false,
    delivery_pickup_access: "Ground floor with level loading area",
    delivery_dropoff_access: "Ground floor and clear level path",
    schedule: "Saturday at 10:30 AM",
  };
  const draft = await submit({ ...continueCase(initial, "template-first-facts"), answers: facts });
  assert.equal(draft.requirementReady, true, JSON.stringify(draft.analysis.questions));
  assert.equal(draft.planConfirmed, false);
  assert.deepEqual(rows(), []);
  assert.deepEqual(learningRows(), []);

  const confirm = { ...continueCase(draft, "template-first-confirm"), confirmPlan: true };
  const confirmed = await submit(confirm);
  assert.equal(confirmed.planConfirmed, true);
  assert.equal(confirmed.templateRecorded, true);
  const captured = rows();
  const learning = learningRows();
  assert.equal(learning.length, 1);
  assert.match(learning[0].case_id, /^[0-9a-f]{64}$/);
  assert.equal(learning[0].review_status, "pending");
  assert.equal(learning[0].label_source, "customer_confirmed_plan");
  assert.equal(learning[0].completed_at, null);
  const features = JSON.parse(learning[0].features_json);
  assert.equal(features.version, 1);
  assert.deepEqual(features.actions.map((entry: { action: string }) => entry.action), ["move", "pickup", "delivery"]);
  assert.deepEqual(features.tasks.map((entry: { minimumCrew: number }) => entry.minimumCrew), confirmed.analysis.intelligence!.workstreams.map(task => task.minimumCrew));
  assert.equal(features.recurrence.recurring, false);
  assert.equal(captured.length, 1);
  assert.match(captured[0].source_key, /^[0-9a-f]{64}$/);
  const persisted = JSON.stringify(captured[0]);
  for (const privateValue of [original, facts.onsite_address, facts.pickup_address, facts.delivery_address, facts.schedule, confirmed.workCaseId]) {
    assert.ok(!persisted.includes(privateValue), `Private value copied into the template: ${privateValue}`);
    assert.ok(!learning[0].features_json.includes(privateValue), `Private value copied into learning features: ${privateValue}`);
  }
  await submit(confirm);
  assert.deepEqual(rows(), captured);
  assert.deepEqual(learningRows(), learning);

  const similar = await submit({
    request: "Please move the couch from the office to the living room, then collect the television in Anjou and deliver it to Sherbrooke.",
    operationId: "template-second-request",
  });
  assert.equal(similar.confirmedTemplateUsed, true);
  assert.notEqual(similar.workCaseId, confirmed.workCaseId);
  assert.equal(similar.planConfirmed, false);
  assert.equal(similar.requirementReady, false);
  assert.match(similar.analysis.tasks[0], /from the office to (?:the )?living room/i);
  for (const key of ["onsite_address", "pickup_address", "delivery_address", "schedule"]) {
    assert.equal(similar.analysis.extractedAnswers[key], undefined, `${key} needs a new answer`);
    assert.ok(similar.analysis.questions.some(question => question.id === key && question.required !== false), `${key} is still required`);
  }
  const published = JSON.stringify(similar);
  for (const privateValue of [facts.onsite_address, facts.pickup_address, facts.delivery_address, facts.schedule]) {
    assert.ok(!published.includes(privateValue), `New request inherited ${privateValue}`);
  }

  const boxedDelivery = "Then collect the 40 inch TV in Anjou and deliver it to Sherbrooke; the TV is in the original box.";
  const routineBoxed = await submit({
    request: `Move my sofa from the bedroom to the living room. I can help. ${boxedDelivery}`,
    operationId: "template-routine-boxed-tv-request",
  });
  assert.equal(routineBoxed.confirmedTemplateUsed, true);
  const boxed = await submit({
    request: `Move my sofa from the bedroom to the living room, up 2 flights of stairs. I can't help. ${boxedDelivery}`,
    operationId: "template-boxed-tv-request",
  });
  assert.equal(planTemplateSignature(boxed.analysis), captured[0].signature);
  assert.equal(boxed.analysis.rulesGate?.riskLevel, "elevated");
  assert.equal(boxed.confirmedTemplateUsed, false);
  assert.equal(boxed.analysis.customerCanHelp, false);
  assert.match(String(boxed.analysis.extractedAnswers.handling_access), /2 flights of stairs/i);
  for (const preview of [routineBoxed, boxed]) {
    assert.equal(preview.analysis.extractedAnswers.delivery_item_size, "40 inch");
    assert.equal(preview.analysis.extractedAnswers.delivery_packaging, true);
    assert.ok(!preview.analysis.questions.some(question => ["delivery_item_size", "delivery_packaging", "customer_help__onsite_handling"].includes(question.id)));
    assert.ok(preview.analysis.questions.some(question => question.id === "delivery_item_weight"
      && question.taskBlockId === "item_delivery" && question.required !== false));
    assert.ok(!preview.analysis.equipment.some(item => item.id === "screen_case"));
  }
  assert.ok(confirmed.analysis.equipment.some(item => item.id === "screen_case"));

  const boxedFacts = {
    onsite_address: "411 Rue AutreTest, Anjou",
    pickup_address: "422 Rue AutreTest, Anjou",
    delivery_address: "433 Rue AutreTest, Sherbrooke",
    handling_size_weight: "26 kg",
    delivery_item_weight: "15 kg",
    delivery_pickup_access: "Clear level path at pickup",
    delivery_dropoff_access: "Clear level path at delivery",
    schedule: "Friday at 2:00 PM",
  };
  const adapted = await submit({ ...continueCase(boxed, "template-boxed-tv-facts"), answers: boxedFacts });
  assert.equal(adapted.requirementReady, true, JSON.stringify(adapted.analysis.questions));
  assert.ok(!adapted.analysis.questions.some(question => ["delivery_item_weight", "delivery_packaging", "delivery_item_size"].includes(question.id)));
  assert.equal(adapted.analysis.handlingAndDelivery?.onsiteAddress, boxedFacts.onsite_address);
  assert.deepEqual(adapted.analysis.routeNodes.map(node => node.location), [boxedFacts.pickup_address, boxedFacts.delivery_address]);
  const previousTasks = confirmed.analysis.intelligence!.workstreams;
  const adaptedTasks = adapted.analysis.intelligence!.workstreams;
  assert.equal(previousTasks[0].customerContribution?.paidCrew, 1);
  assert.deepEqual(previousTasks.slice(1).map(task => task.minimumCrew), [2, 2]);
  assert.equal(adaptedTasks[0].customerContribution, undefined);
  assert.deepEqual(adaptedTasks.map(task => task.minimumCrew), [2, 1, 1]);

  const offers = optionsFor(adapted.analysis, adapted.answers);
  assert.ok(offers.length > 0);
  assert.ok(offers.every(offer => !offer.customerParticipation && !offer.equipmentRows.some(item => item.id === "screen_case")));
  const crewSize = (offer: (typeof offers)[number], task: number) => offer.serviceAssignments
    .find(assignment => assignmentCoversTask(assignment, task))?.executors.split(" + ").length;
  assert.ok(offers.every(offer => (crewSize(offer, 1) ?? 0) >= 2));
  assert.ok(offers.some(offer => crewSize(offer, 2) === 1 && crewSize(offer, 3) === 1));

  const changed = await submit({
    request: `${original} Then assemble a small cabinet in the bedroom.`,
    operationId: "template-extra-task-request",
  });
  assert.notEqual(changed.confirmedTemplateUsed, true);
  assert.equal(changed.planConfirmed, false);
  assert.match(JSON.stringify({ tasks: changed.analysis.tasks, blocks: changed.analysis.taskBlocks, unresolved: changed.analysis.intelligence?.unresolved }), /assembl(?:e|y)/i);
  assert.deepEqual(rows(), captured);
  assert.deepEqual(learningRows(), learning);
});

const knownPlaceAndTime = {
  service_address: "302 Rue Atlas, Montréal",
  schedule: "Saturday at 10:30 AM",
};

const unresolvedGarageRequest = "Sort the garage clutter into keep/donate piles, carry the donation bags to my car parked across the street, and then vacuum the garage floor.";

test("a verified multi-task split survives customer replies and confirmation without taking provider terms", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const external = t.mock.method(globalThis, "fetch", async () => { throw Error("Offline test"); });
  const runtime = globalThis as typeof globalThis & { __DONEEO_SIMULATION_ARCHITECT__?: (text: string) => Promise<string> };
  const original = runtime.__DONEEO_SIMULATION_ARCHITECT__;
  t.after(() => { runtime.__DONEEO_SIMULATION_ARCHITECT__ = original; });
  let calls = 0;
  runtime.__DONEEO_SIMULATION_ARCHITECT__ = async () => {
    ++calls;
    return JSON.stringify({
      tasks: ["Move sealed donation boxes from reception into the ground-floor storage room", "Sort them by the labels already on the boxes", "Drive the boxes to the dump"],
      recommendedTeamSize: 4, preparation: [{ step: "Rent a truck", durationMinutes: 90 }],
      equipment: [{ id: "vehicle", name: "Truck rental" }], estimate: { serviceMinutesPerVisit: 600 },
    });
  };
  const request = "Our community centre needs four monthly Thursday visits to move sealed donation boxes from reception into the ground-floor storage room. Approx 14 light boxes a visit. Our hand truck is available and the storage key stays with staff. On each visit, sort them by the labels already on the boxes.";
  const first = await submit({ request, operationId: "verified-intake" });
  assert.match(first.mode, /architect\+/);
  assert.equal(first.requirementReady, false);
  const saved = await submit({ ...continueCase(first, "verified-address"), answers: { service_address: "104 Rue Test, Montréal", schedule: "Thursday at 10:00 AM" } });
  assert.equal(saved.requirementReady, true, JSON.stringify(saved.analysis.questions));
  assert.deepEqual(saved.analysis.executionSteps, first.analysis.executionSteps);
  const [carry, sort] = saved.analysis.intelligence!.primitives;
  assert.match(carry.label, /14 sealed donation boxes from reception to the ground-floor storage room/);
  assert.match(sort.label, /existing labels.+keep them sealed/i);
  assert.deepEqual(sort.dependencies, [carry.id]);
  assert.equal(saved.analysis.intelligence!.resources.find(r => r.id === "dolly")?.status, "customer_confirmed");
  assert.equal(saved.analysis.recurrence.cadence?.visitCount, 4);
  assert.equal(saved.analysis.routeNodes.length, 0);
  assert.equal(saved.analysis.intelligence!.resources.some(r => r.id === "vehicle"), false);
  assert.doesNotMatch(JSON.stringify([saved.analysis.executionSteps, saved.analysis.preparation]), /dump|rent a truck/i);
  assert.equal(saved.planConfirmed, false);
  const confirmed = await submit({ ...continueCase(saved, "verified-confirm"), confirmPlan: true });
  assert.equal(confirmed.planConfirmed, true);
  assert.equal(calls, 1);
  assert.equal(external.mock.callCount(), 0);
});

function openAIDraftResponse(draft: object) {
  return Response.json({
    status: "completed",
    output: [{
      type: "message",
      role: "assistant",
      content: [{ type: "output_text", text: JSON.stringify(draft) }],
    }],
  });
}

test("the classifier keeps a supported request and its address and schedule questions local", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t, true);
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("A supported plan should not reach an external provider");
  });

  const first = await submit({
    request: "I need the boxes of papers on one bookcase sorted into labelled folders for my home office.",
    operationId: "selective-local-intake",
  });
  assert.match(first.analysis.localTaskModel ?? "", /^logreg-/);
  assert.ok(first.analysis.questions.some(question => question.id === "schedule"));
  assert.ok(first.analysis.questions.some(question => question.id === "service_address"));
  assert.equal(fetch.mock.callCount(), 0);

  const ready = await submit({
    ...continueCase(first, "selective-local-facts"),
    answers: knownPlaceAndTime,
  });
  assert.equal(ready.requirementReady, true, JSON.stringify(ready.analysis.questions));
  assert.equal(fetch.mock.callCount(), 0);
});

test("an unresolved scope gets one OpenAI draft and still needs to pass the local coverage check", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t, true);
  const timeout = t.mock.method(AbortSignal, "timeout", AbortSignal.timeout);
  const fetch = t.mock.method(globalThis, "fetch", async () => openAIDraftResponse({
    category: "cleaning",
    tasks: ["Vacuum the garage floor"],
    questions: [],
    extractedAnswers: { handling_access: "The driveway is obstructed" },
  }));

  const draft = await submit({
    request: `${unresolvedGarageRequest} Contact: planning@example.test. Door code 1234.`,
    operationId: "selective-openai-draft",
    answers: { ...knownPlaceAndTime, handling_access: "Ground level with a clear driveway" },
  });
  assert.equal(fetch.mock.callCount(), 1);
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(String(url), "https://api.openai.com/v1/responses");
  assert.equal(init?.method, "POST");
  assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-provider-key");
  assert.ok(timeout.mock.calls.some(call => call.arguments[0] === 12_000 && call.result === init?.signal));
  const request = JSON.parse(String(init?.body));
  assert.equal(request.model, "gpt-6-luna");
  assert.equal(request.store, false);
  assert.equal(request.text.format.type, "json_object");
  assert.equal(request.reasoning.effort, "low");
  assert.equal(request.max_output_tokens, 2048);
  const prompt = request.input as string;
  const details = JSON.parse(prompt.slice(prompt.indexOf("\n{") + 1)) as {
    unresolvedWork: string[];
    knownFacts: Record<string, unknown>;
  };
  assert.ok(details.unresolvedWork.some(work => /carry the donation bags/i.test(work)));
  assert.equal(details.knownFacts.handling_access, "Ground level with a clear driveway");
  assert.equal(details.knownFacts.service_address, undefined);
  assert.equal(details.knownFacts.schedule, undefined);
  assert.doesNotMatch(prompt, /302 Rue Atlas|planning@example\.test|1234/);
  assert.equal(draft.analysis.extractedAnswers.handling_access, "Ground level with a clear driveway");
  assert.equal(draft.requirementReady, false);
  assert.equal(draft.planConfirmed, false);

  const attempt = await POST(new Request("http://localhost/api/plan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...continueCase(draft, "selective-openai-confirm"), confirmPlan: true }),
  }));
  assert.equal(attempt.status, 409);
  assert.equal(fetch.mock.callCount(), 1);
});

test("a Gemini-only configuration keeps unresolved scope local", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  process.env.GEMINI_API_KEY = "test-gemini-key";
  process.env.DONEEO_PLAN_AI = "on";
  const fetch = t.mock.method(globalThis, "fetch", async () => { throw new Error("Gemini is disabled"); });

  const draft = await submit({
    request: unresolvedGarageRequest,
    operationId: "selective-unconfigured-openai",
  });
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(draft.requirementReady, false);
  assert.equal(draft.planConfirmed, false);
});

test("after a failed provider call, routine saved intake and plan rechecks stay local", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t, true);
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("Unavailable", { status: 503 }));

  const initial = await submit({
    request: unresolvedGarageRequest,
    operationId: "selective-openai-unavailable",
  });
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(initial.analysis.sourceText, unresolvedGarageRequest);
  assert.equal(initial.planConfirmed, false);

  assert.equal(initial.analysis.rulesGate?.status, "needs_information");
  assert.ok(initial.analysis.questions.some(question => question.id === "handling_access" && question.required !== false));
  const answer = "Ground level with a clear path to the front door";
  const updated = await submit({
    ...continueCase(initial, "selective-openai-routine-access"),
    answers: { handling_access: answer },
  });
  assert.match(updated.mode, /^saved-plan-intake\+/);
  assert.equal(updated.analysis.extractedAnswers.handling_access, answer);
  assert.ok(updated.analysis.questions.some(question => question.required !== false));
  assert.equal(fetch.mock.callCount(), 1);

  const saved = await submit(continueCase(updated, "selective-openai-recheck"));
  assert.equal(saved.analysis.sourceText, unresolvedGarageRequest);
  assert.equal(saved.planConfirmed, false);
  assert.equal(fetch.mock.callCount(), 1);
});

test("a substantive clarification to a blocked work scope may get one new draft", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t, true);
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("Unavailable", { status: 503 }));
  const initial = await submit({
    request: "Pour le vernissage à Ville-Marie, récupère huit cadres chez l'imprimeur dans le Sud-Ouest, apporte-les avant 16 h et installe les tables pliantes louées. Une fois la salle rangée le lendemain, les tables doivent retourner au loueur. Réserve la porte de chargement avec le régisseur.",
    operationId: "selective-openai-unresolved-return",
    answers: { ...knownPlaceAndTime, maintenance_condition: "The item is accessible with ordinary wear.", tools: false },
  });
  assert.equal(initial.analysis.rulesGate?.status, "blocked");
  assert.ok(initial.analysis.questions.some(question => question.id === "scope_details"));
  assert.equal(fetch.mock.callCount(), 1);

  const clarification = "Le retour des tables se fait le lendemain matin et les huit cadres restent dans la salle après le vernissage.";
  const updated = await submit({
    ...continueCase(initial, "selective-openai-return-details"),
    answers: { scope_details: clarification },
  });
  assert.equal(fetch.mock.callCount(), 2);
  const [, init] = fetch.mock.calls[1].arguments;
  assert.ok(JSON.parse(String(init?.body)).input.includes(clarification));
  assert.equal(updated.planConfirmed, false);
});

test("an incomplete draft at the output limit leaves the local plan in place", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t, true);
  const question = { id: "donation_bag_count", label: "How many donation bags should the helper carry to the car?", type: "text", required: true };
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({
    status: "incomplete",
    incomplete_details: { reason: "max_output_tokens" },
    output: [{
      type: "message",
      content: [{ type: "output_text", text: JSON.stringify({ questions: [question] }) }],
    }],
  }));

  const draft = await submit({ request: unresolvedGarageRequest, operationId: "selective-openai-output-limit" });
  assert.equal(fetch.mock.callCount(), 1);
  assert.match(draft.mode, /^safe-fallback\+/);
  assert.equal(draft.analysis.sourceText, unresolvedGarageRequest);
  assert.ok(!draft.analysis.questions.some(candidate => candidate.id === question.id));
  assert.equal(draft.planConfirmed, false);
});

test("one specific AI clarification can help without confirming the unresolved work", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t, true);
  const question = { id: "donation_bag_count", label: "How many donation bags should the helper carry to the car?", type: "text", required: true };
  const fetch = t.mock.method(globalThis, "fetch", async () => openAIDraftResponse({ questions: [question] }));

  const draft = await submit({ request: unresolvedGarageRequest, operationId: "selective-openai-question" });
  assert.equal(fetch.mock.callCount(), 1);
  assert.match(draft.mode, /^openai-clarification\+/);
  assert.equal(draft.analysis.aiAssisted, true);
  assert.equal(draft.analysis.questions[0]?.id, question.id);
  assert.equal(draft.requirementReady, false);
  assert.equal(draft.planConfirmed, false);

  const saved = await submit({
    ...continueCase(draft, "selective-openai-question-local-facts"),
    answers: knownPlaceAndTime,
  });
  assert.equal(saved.analysis.aiAssisted, true);
  assert.ok(saved.analysis.questions.some(candidate => candidate.id === question.id));
  assert.equal(saved.planConfirmed, false);
  assert.equal(fetch.mock.callCount(), 1);
});
