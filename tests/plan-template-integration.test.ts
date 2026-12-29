import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { assignmentCoversTask, optionsFor } from "../app/_domain/plan-options";
import { POST as operate } from "../app/api/operations/route";
import { POST } from "../app/api/plan/route";
import { POST as learning } from "../app/api/internal/learning/route";
import { learningAttemptFunnel, listLearningAttempts } from "../lib/application/d1-learning-observations";
import type { D1DatabaseLike, D1PreparedStatementLike } from "../lib/application/d1-requirement-contract-store";
import { applyLearningQuestionHints, planTemplateSignature } from "../lib/plan-template";
import { findLearningQuestionHints } from "../lib/application/d1-learning-job-sheets";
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
    "GOOGLE_MAPS_API_KEY", "GOOglemap_API_KEY", "DONEEO_PLAN_AI", "DONEEO_PLAN_AI_FINAL_DRAFT", "DONEEO_PLAN_AI_QUESTION_REVIEW", "DONEEO_PLAN_AI_VALIDATION", "DONEEO_TASK_ML",
  ];
  const previous = keys.map(key => [key, process.env[key]] as const);
  for (const key of keys) {
    if (configured && modelKeys.includes(key)) process.env[key] = "test-provider-key";
    else delete process.env[key];
  }
  if (configured) {
    process.env.DONEEO_PLAN_AI = "on";
    process.env.DONEEO_PLAN_AI_FINAL_DRAFT = "off";
    process.env.DONEEO_PLAN_AI_QUESTION_REVIEW = "off";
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
  const db = installPlannerDatabase(t);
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
  assert.equal((await learningAttemptFunnel(d1Binding(db))).attempted, 0);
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

const couchOrder = "I need someone to pick up a couch I bought on Marketplace and bring it to my apartment";
const knownCouch = {
  stop_1_address: "110 Rue Exemple, Montréal", stop_2_address: "240 Rue Exemple, Montréal",
  sofa_details: "84 x 35 x 30 in, about 120 lb", pickup_contact: "I'll coordinate the handoff on Saturday.",
  stop_1_access: "Ground floor, driveway parking.", stop_2_access: "Ground floor, wide doors and parking.",
  schedule: "Saturday at 10 am",
};

test("a second task inside a reply persists and prevents an incomplete confirmation", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const start = await submit({ request: couchOrder, operationId: "ledger-extra" });
  const more = await submit({ ...continueCase(start, "ledger-extra-reply"),
    answers: { sofa_details: knownCouch.sofa_details + ". Also move 10 boxes to my basement." } });
  assert.equal(more.answers.sofa_details, knownCouch.sofa_details);
  const next = await submit({ ...continueCase(more, "ledger-extra-rest"), answers: knownCouch });
  assert.equal(next.requirementReady, false);
  assert.match(next.analysis.tasks.join(" "), /10 boxes/i);
  assert.equal(next.analysis.decisionState?.amendments.additions.length, 1);
  assert.ok(next.analysis.questions.some(q => q.id === "handling_contents"));
  assert.ok(next.analysis.questions.some(q => q.id === "handling_size_weight"), "Couch details cannot answer the box weight");
  assert.ok(next.analysis.decisionState?.graph.every(n => n.role && n.completion));
});

test("editing a delivery replaces the old destination, records its history and reprices access", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const start = await submit({ request: couchOrder, operationId: "ledger-edit" });
  const ready = await submit({ ...continueCase(start, "ledger-first-plan"), answers: knownCouch });
  assert.equal(ready.requirementReady, true);
  const revised = await submit({ ...continueCase(ready, "ledger-new-stop"),
    planEdit: { stepId: "unload_place", revision: "Change delivery to 350 Rue Exemple, Laval. There are three flights of stairs and no elevator." } });
  assert.deepEqual(revised.analysis.routeNodes.map(n => n.location), [knownCouch.stop_1_address, "350 Rue Exemple, Laval"]);
  assert.ok(revised.analysis.decisionState?.history.some(f => f.value === knownCouch.stop_2_address));
  assert.ok(revised.analysis.intelligence!.estimate.accessMinutes > ready.analysis.intelligence!.estimate.accessMinutes);
  assert.equal(revised.planConfirmed, false);
});

test("an unknown size cannot silently satisfy the carrying question", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const start = await submit({ request: couchOrder, operationId: "ledger-unknown" });
  const next = await submit({ ...continueCase(start,"ledger-unknown-answer"), answers: { ...knownCouch, sofa_details: "I don't know" } });
  assert.equal(next.requirementReady, false);
  assert.match(next.analysis.questions[0].label, /listing/);
  assert.equal(next.analysis.decisionState?.facts.find(f => f.key === "sofa_details")?.status, "uncertain");
  const fixed = await submit({ ...continueCase(next, "ledger-known"), answers: { sofa_details: knownCouch.sofa_details } });
  assert.equal(fixed.requirementReady, true);
});

test("one indoor couch needs one size and one path, with the customer's help retained", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const start = await submit({ request: "Please help me move a couch from my living room to the bedroom. I can help.", operationId: "one-couch" });
  const next = await submit({ ...continueCase(start,"one-couch-size"), answers: {
    sofa_details: knownCouch.sofa_details, sofa_access_fit: "Same level, no stairs, wide doors.",
    service_address: knownCouch.stop_1_address, schedule: knownCouch.schedule } });
  assert.equal(next.analysis.questions.some(q => ["handling_access","handling_size_weight"].includes(q.id)), false);
  assert.equal(next.requirementReady, true, JSON.stringify(next.analysis.questions));
  assert.equal(next.analysis.customerCanHelp, true);
  assert.equal(next.analysis.intelligence?.estimate.routeMinutes, 0);
});

test("delivery only clarifies the origin and cannot create an installation", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const start = await submit({ request: "I need a dishwasher delivered to my kitchen. Do not install it.", operationId: "origin" });
  assert.equal(start.analysis.questions[0].id,"delivery_origin");
  const next = await submit({ ...continueCase(start,"origin-pickup"), answers: { delivery_origin: "Pickup at another address" } });
  assert.equal(next.analysis.tasks.some(t => /install/i.test(t)), false);
  assert.equal(next.analysis.tasks.length, 2);
});

test("a delivery-only dolly stays local until suitability at other stops is confirmed", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const start = await submit({ request: couchOrder, operationId: "ledger-dolly" });
  const response = await submit({ ...continueCase(start,"dolly-offer"),
    answers:{...knownCouch,stop_2_access:"Ground floor, driveway parking. I have a dolly we can use at the apartment."} });
  assert.equal(response.analysis.questions[0].id, "dolly_rating");
  assert.equal(response.requirementReady, false);
  const next = await submit({...continueCase(response,"dolly-rating"), answers:{dolly_rating:"One 250 lb cart, working at the apartment."}});
  assert.notEqual(next.analysis.intelligence?.resources.find(r=>r.id==="dolly")?.status,"customer_confirmed");
});

test("contradictory stairs and an uncertain elevator fit each require a specific answer", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const start = await submit({ request: couchOrder,operationId:"ledger-access" });
  const later = await submit({...continueCase(start,"ambiguous-access"),
    answers:{...knownCouch,stop_2_access:"No stairs but there are two flights at delivery."}});
  assert.match(later.analysis.questions[0].label,/step-free/);
  const uncertain = await submit({...continueCase(later,"unsure-fit"),
    answers:{stop_2_access:"I don’t know if the couch will fit in the elevator."}});
  assert.match(uncertain.analysis.questions[0].help ?? "", /cabin dimensions/);
  assert.equal(uncertain.answers.stop_2_address, knownCouch.stop_2_address);
  assert.equal(uncertain.requirementReady,false);
});

test("two separate pickups and deliveries retain all four handoffs", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const start = await submit({request:"Pick up a sofa in Anjou and deliver it to Rosemont, then pick up another sofa in Laval and deliver it to Longueuil.",operationId:"four-stops"});
  assert.equal(start.analysis.tasks.length,4);
  const addresses = ["11 Rue Exemple, Anjou","22 Rue Exemple, Rosemont","33 Rue Exemple, Laval","44 Rue Exemple, Longueuil"];
  const facts = Object.fromEntries(addresses.flatMap((location,i) => [
    ["route_handoff_" + (i+1) + "_address",location],["route_handoff_" + (i+1) + "_access","Wide doors and ground-level driveway, no stairs."]]));
  const details = "Seller will meet crew with 80x35x30 inch couch, 120 lb.";
  const ready = await submit({...continueCase(start,"four-addresses"),answers:{...facts,schedule:"Saturday at 9 am",sofa_1_details:details,sofa_3_details:details}});
  assert.deepEqual(ready.analysis.routeNodes.map(node=>node.location),addresses);
  assert.equal(ready.requirementReady,true,JSON.stringify(ready.analysis.questions));
});

test("delivery then TV mounting have separate phases and required hardware checks", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const start = await submit({request:"Pick up a TV in Anjou and bring it to my apartment, then mount it on the wall.",operationId:"tv-mount"});
  assert.equal(start.analysis.tasks.length,3);
  assert.ok(start.analysis.questions.some(q=>q.id === "wall_type"));
  const graph = start.analysis.decisionState!.graph;
  assert.ok(graph[2].prerequisites.includes(graph[1].id));
  assert.ok(graph[2].resources.includes("mounting_hardware"));
});

test("one-time window cleaning is scoped to the first recurring visit", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const start = await submit({request:"Clean my kitchen every Friday and wash my windows once on the first visit.",operationId:"weekly-window"});
  assert.equal(start.analysis.recurrence.recurring,true);
  assert.deepEqual(start.analysis.decisionState?.graph.map(g=>!!g.firstVisitOnly),[false,true]);
  assert.ok(start.analysis.questions.some(q=>q.id==="window_scope"));
});

test("garage sorting has a separate qualified shelf installation and proof", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const start = await submit({request:"I need help to organize my garage and put up two shelves.",operationId:"garage-shelf"});
  const graph = start.analysis.decisionState!.graph;
  assert.equal(graph.length,2);
  assert.match(graph[1].role,/specialist/i);
  assert.match(graph[1].completion,/stability/);
});

test("daily plant and cat care keeps separate instructions without maintenance intake", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const start = await submit({request:"I need someone to water 8 indoor plants and feed my cat every day for a week.",operationId:"two-visits"});
  assert.equal(start.analysis.tasks.length,2);
  assert.ok(start.analysis.questions.some(q=>q.id==="plant_instructions"));
  assert.ok(start.analysis.questions.some(q=>q.id==="feeding_instructions"));
  assert.equal(start.analysis.questions.some(q=>q.id==="maintenance_condition"),false);
});

test("removing a later task drops that work and preserves the agreed couch stops", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const start = await submit({request:couchOrder,operationId:"remove-later"});
  const added = await submit({...continueCase(start,"add-later"),answers:{...knownCouch,
    sofa_details:knownCouch.sofa_details + ". Also, move 10 boxes to my basement after delivery."}});
  const ready = await submit({...continueCase(added,"boxes-ready"),answers:{
    handling_origin:"The living room of my delivery apartment.",handling_contents:"Books, no fragile items.",
    handling_access:"Clear stairs, wide doors and driveway.",handling_size_weight:"10 lb per small box."}});
  assert.equal(ready.requirementReady,true,JSON.stringify(ready.analysis.questions));
  const cancel = await submit({...continueCase(ready,"cancel-boxes"),planEdit:{stepId:"onsite_box_move",revision:"Cancel the box move."}});
  assert.equal(cancel.requirementReady,false);
  assert.equal(cancel.analysis.questions[0].id,"replacement_scope");
  const revised = await submit({...continueCase(cancel,"keep-couch"),answers:{replacement_scope:couchOrder}});
  assert.equal(revised.analysis.tasks.length,2);
  assert.equal(revised.answers.handling_contents,undefined);
  assert.deepEqual(revised.analysis.routeNodes.map(n=>n.location),[knownCouch.stop_1_address,knownCouch.stop_2_address]);
  assert.equal(revised.requirementReady,true);
});

test("a carpet extractor and a fixed access period survive an ordinary cleaning request", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const start = await submit({request:"Clean the room. One handles carpet extraction, the other wipes tables and vacuums the floor. Please rent the carpet machine. We have only 8–11 a.m. Thursday.",operationId:"event-carpet"});
  assert.equal(start.analysis.intelligence?.resources.find(r=>r.id==="carpet_extractor")?.status,"rental_requested");
  assert.equal(start.analysis.scheduleWindow?.accessWindow?.closesAt,"11:00 AM");
  assert.equal(start.analysis.tasks.length,2);
  assert.ok(start.analysis.questions.some(q=>q.id==="carpet_surface"));
});

test("anchoring and a requested lifting aid are considered before confirmation", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const start = await submit({request:"J’ai une grande armoire à assembler et à ancrer au mur. Louer un support de levage.",operationId:"armoire"});
  assert.ok(start.analysis.questions.some(q=>q.id==="lifting_support"));
  assert.ok(start.analysis.questions.some(q=>q.id==="wall_type"));
  assert.equal(start.requirementReady,false);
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

test("a saved Marketplace table request retains pickup, delivery, assembly and confirmed bulb replacement", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const pickup = "110 Rue Exemple, Montréal";
  const delivery = "240 Rue Exemple, Montréal, apt 5";
  const first = await submit({
    request: "I want somone to pick up a dining table that I bought from market place and bring it to my appartment, then assemble it, after this I have 3 lamps need to be chnage in my bedroom.",
    operationId: "table-lamps-intake",
    answers: {
      stop_1_address: pickup, stop_1_floor: "Ground floor", stop_1_elevator: false, stop_1_vehicle_access: "Yes — close access",
      stop_2_floor: "2nd floor", stop_2_elevator: true, stop_2_vehicle_access: "Yes — close access",
      dining_table_details: "One boxed dining table, 140 cm by 80 cm, 18 kg", dining_table_access_fit: "Clear wide doors and elevator fit",
      parts_complete: true, furniture_anchoring: false, packaging_removal: false, site_access: "Clear access to the apartment",
      schedule: "Saturday at 10 AM", table_weight: "18 kg", lamp_change_scope: "Bulb", replacement_bulbs: true,
      lamp_access: true, power_available: false,
    },
  });
  assert.equal(first.requirementReady, false);
  assert.ok(first.analysis.questions.some(question => question.id === "stop_2_address" && question.required));
  assert.equal(first.analysis.routeNodes[1].location, "my apartment");

  const vagueAddress = await POST(new Request("http://localhost/api/plan", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...continueCase(first, "table-lamps-vague-address"), answers: { stop_2_address: "My apartment" } }),
  }));
  assert.equal(vagueAddress.status, 422);

  const ready = await submit({ ...continueCase(first, "table-lamps-apartment-address"), answers: { stop_2_address: delivery } });
  assert.equal(ready.requirementReady, true, JSON.stringify(ready.analysis.questions));
  assert.deepEqual(ready.analysis.routeNodes.map(node => node.location), [pickup, delivery]);
  const streams = ready.analysis.intelligence!.workstreams;
  assert.deepEqual(streams.map(stream => stream.domain), ["transport_handling", "transport_handling", "furniture_assembly", "electrical"]);
  const phases = ready.analysis.intelligence!.primitives;
  assert.ok(phases.some(phase => phase.itemId === "dining_table" && phase.workAction === "delivery" && phase.locationIndex === 1));
  assert.ok(phases.some(phase => phase.itemId === "dining_table" && phase.id === "assembly_build"));
  const lighting = phases.find(phase => phase.id === "electrical_work");
  assert.match(lighting?.label ?? "", /replace 3 bulbs in the bedroom.+once power is available/i);
  assert.equal(lighting?.qualification, "general_helper");
  assert.equal(lighting?.locationIndex, 1);
  assert.ok(!ready.analysis.equipment.some(equipment => equipment.id === "electrical_parts"));
  const confirmed = await submit({ ...continueCase(ready, "table-lamps-confirm"), confirmPlan: true });
  assert.equal(confirmed.planConfirmed, true);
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

  const workOrder = database.prepare(
    `INSERT INTO work_orders (public_reference, work_case_id, requirement_contract_ref, request_text, category, required_skills_json, status, created_at)
     VALUES ('verified-case', ?, ?, 'private request', 'moving', ?, 'in_progress', '2026-02-01T00:00:00.000Z')
     RETURNING id`,
  ).get(confirmed.workCaseId, confirmed.requirementContractRef!, JSON.stringify({
    proposed_team: { sample: true }, tasks: confirmed.analysis.intelligence!.workstreams,
  })) as { id: number };
  const sendOperation = (body: Record<string, unknown>) => operate(new Request("http://localhost/api/operations", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, reference: "verified-case" }),
  }));
  const complete = () => sendOperation({ action: "work_order_status", status: "completed" });
  assert.equal((await complete()).status, 409);
  assert.deepEqual(learningRows(), learning);

  const checkpoint = database.prepare(
    "INSERT INTO preview_execution_checks (work_order_id, phase, task_sequence, recorded_at) VALUES (?, ?, ?, '2026-02-01T00:00:00.000Z')",
  );
  checkpoint.run(workOrder.id, "arrive", 0);
  for (const task of confirmed.analysis.intelligence!.workstreams) {
    assert.equal((await sendOperation({ action: "preview_execution", phase: "verify_task", taskSequence: task.sequence })).status, 200);
  }
  assert.equal((await complete()).status, 200);
  const finished = learningRows();
  assert.equal(finished.length, 1);
  assert.ok(finished[0].completed_at);
  assert.equal(finished[0].completion_source, "sample_checkpoints");
  assert.equal(finished[0].review_status, "pending");
  assert.equal((await complete()).status, 200);
  assert.deepEqual(learningRows(), finished);
});

test("the quote endpoint gives the customer the hard site-window conflict for an otherwise confirmed plan", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const request = "For a one-off clean, vacuum and mop the living room floor at 104 Rue Test, Montréal. "
    + "It's one room of sealed hardwood; use my vacuum and fragrance-free cleaner. I'll be home. "
    + "Saturday. Venue only allows access from 9:00 to 9:10 a.m.";
  const initial = await submit({ request, operationId: "tight-venue-initial" });
  const draft = initial.requirementReady ? initial : await submit({
    ...continueCase(initial, "tight-venue-facts"),
    answers: { service_address: "104 Rue Test, Montréal", home_access: "I will be home", cleaning_supplies: "I have them on site",
      cleaning_depth: "Standard clean", surface_notes: "No delicate surfaces or allergies. Avoid bleach and fragranced products." },
  });
  assert.equal(draft.requirementReady, true, JSON.stringify(draft.analysis.questions));
  const confirmed = await submit({ ...continueCase(draft, "tight-venue-confirm"), confirmPlan: true });
  assert.equal(confirmed.planConfirmed, true);
  const quote = await operate(new Request("http://localhost/api/operations", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "quote_work_order", workCaseId: confirmed.workCaseId, requirementContractRef: confirmed.requirementContractRef,
      expectedStateVersion: confirmed.stateVersion, optionKey: "recommended",
    }),
  }));
  assert.equal(quote.status, 409);
  assert.match((await quote.json() as { error: string }).error, /do not fit the requested window.*more min/i);
});

test("the protected learning queue captures, reviews, exports and backfills confirmed plans", async t => {
  const db = installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const globals = globalThis as typeof globalThis & { __DONEEO_PLANNER_INTERNAL_TOKEN__?: string };
  const previousToken = globals.__DONEEO_PLANNER_INTERNAL_TOKEN__;
  const token = "isolated-learning-test-only-no-live-token";
  globals.__DONEEO_PLANNER_INTERNAL_TOKEN__ = token;
  t.after(() => { globals.__DONEEO_PLANNER_INTERNAL_TOKEN__ = previousToken; });

  const send = (body: Record<string, unknown>, credentials: string | null = token) => learning(
    new Request("http://localhost/api/internal/learning", {
      method: "POST", headers: { "content-type": "application/json", ...(credentials ? { "X-Doneeo-Planner-Token": credentials } : {}) },
      body: JSON.stringify(body),
    }),
  );
  assert.equal((await send({ action: "list" }, null)).status, 403);
  assert.equal((await send({ action: "export" }, "another-test-token-that-is-invalid")).status, 403);

  const request = "For a one-off clean, vacuum and mop the living room floor. It's one room of sealed hardwood; use my vacuum and fragrance-free cleaner. I'll be home.";
  const initial = await submit({ request, operationId: "learn-request" });
  assert.deepEqual(await learningAttemptFunnel(d1Binding(db)), { attempted: 1, needsInformation: 1, blocked: 0, ready: 0, confirmed: 0 });
  const draft = await submit({
    ...continueCase(initial, "learn-facts"),
    answers: { service_address: "104 Rue Test, Montréal", schedule: "Thursday at 10:00 AM", home_access: "I will be home",
      cleaning_depth: "Standard clean", surface_notes: "No delicate surfaces or allergies. Avoid bleach and fragranced products." },
  });
  assert.equal(draft.requirementReady, true, JSON.stringify(draft.analysis.questions));
  assert.deepEqual(await learningAttemptFunnel(d1Binding(db)), { attempted: 1, needsInformation: 0, blocked: 0, ready: 1, confirmed: 0 });
  assert.equal((await (await send({ action: "list" })).json() as { total: number }).total, 0);
  const confirmed = await submit({ ...continueCase(draft, "learn-confirm"), confirmPlan: true });
  assert.equal(confirmed.planConfirmed, true);
  assert.deepEqual(await learningAttemptFunnel(d1Binding(db)), { attempted: 1, needsInformation: 0, blocked: 0, ready: 0, confirmed: 1 });
  const confirmedAttempts = await listLearningAttempts(d1Binding(db), 1, "confirmed");
  assert.equal(confirmedAttempts.total, 1);
  assert.equal((await listLearningAttempts(d1Binding(db), 1, "ready")).total, 0);
  assert.ok(confirmedAttempts.cases[0].planned.some(task => task.domain === "cleaning"));
  assert.doesNotMatch(JSON.stringify(confirmedAttempts), /104 Rue Test|Thursday|fragrance-free|living room/);
  await submit({ ...continueCase(draft, "learn-confirm"), confirmPlan: true });
  assert.deepEqual(await listLearningAttempts(d1Binding(db), 1, "confirmed"), confirmedAttempts);

  const pending = await send({ action: "list" });
  assert.equal(pending.status, 200);
  assert.equal(pending.headers.get("cache-control"), "no-store");
  const queue = await pending.text();
  assert.ok(!queue.includes("104 Rue Test") && !queue.includes(request));
  const { cases, counts } = JSON.parse(queue);
  assert.deepEqual(counts, { pending: 1, approved: 0, rejected: 0 });
  const { caseId } = cases[0];
  const approve = { action: "review", caseId, decision: "approved", examples: [{ text: "Vacuum the floor before mopping.", action: "clean" }] };
  assert.equal((await send({ ...approve, examples: [{ text: "Clean at 104 Rue Test.", action: "clean" }] })).status, 400);
  assert.equal((await send(approve)).status, 200);
  assert.equal((await send(approve)).status, 200);
  assert.equal((await send({ ...approve, decision: "rejected" })).status, 409);
  assert.deepEqual(await (await send({ action: "export" })).json(), {
    examples: [{ caseId, text: "Vacuum the floor before mopping.", action: "clean", reviewStatus: "approved", completionSource: null }],
  });
  assert.equal((await send({ action: "reopen", caseId })).status, 200);
  assert.deepEqual(await (await send({ action: "export" })).json(), { examples: [] });

  // Model a plan that was confirmed before learning capture was installed.
  db.prepare("DELETE FROM job_learning_cases WHERE case_id = ?").run(caseId);
  assert.deepEqual(await (await send({ action: "backfill" })).json(), { imported: 1, more: false });
  assert.deepEqual(await (await send({ action: "backfill" })).json(), { imported: 0, more: false });
  assert.equal((await (await send({ action: "list" })).json() as { cases: Array<{ caseId: string }> }).cases[0].caseId, caseId);
});

test("a confirmed 100-sheet import can be retried, exported, and used as planning memory without creating work", async t => {
  const db = installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const globals = globalThis as typeof globalThis & { __DONEEO_PLANNER_INTERNAL_TOKEN__?: string };
  const previousToken = globals.__DONEEO_PLANNER_INTERNAL_TOKEN__;
  const token = "isolated-training-fixture-token-0001";
  globals.__DONEEO_PLANNER_INTERNAL_TOKEN__ = token;
  t.after(() => { globals.__DONEEO_PLANNER_INTERNAL_TOKEN__ = previousToken; });
  const send = async (action: string, input: Record<string, unknown> = {}, auth: string | null = token) => {
    const response = await learning(new Request("http://localhost/api/internal/learning", {
      method: "POST", headers: { "content-type": "application/json", ...(auth ? { "X-Doneeo-Planner-Token": auth } : {}) },
      body: JSON.stringify({ action, ...input }),
    }));
    return { status: response.status, json: await response.json() };
  };
  const jobs = Array.from({ length: 100 }, (_, index) => ({
    id: "synthetic-" + index, title: "Closet reset exercise " + index,
    request: "I need someone to organize a small closet.",
    confirmed: true,
    tasks: [{ action: "organize", description: "Sort clothes into groups.", questionKeys: ["sorting_decisions", "organization_size"],
      minimumCrew: 1, completion: "The clothes are grouped by category.", equipment: ["Storage bins"] }],
  }));
  const document = { version: 1, jobs };
  assert.equal((await send("importSheets", { document }, null)).status, 403);
  assert.deepEqual(await send("importSheets", { document }), {
    status: 200, json: { imported: 100, duplicates: 0, conflicts: 0, examples: 100, patterns: 200 },
  });
  assert.deepEqual((await send("importSheets", { document })).json, {
    imported: 0, duplicates: 100, conflicts: 0, examples: 0, patterns: 0,
  });
  const changed = { ...jobs[0], tasks: [{ ...jobs[0].tasks[0], questionKeys: ["delivery_item_weight"] }] };
  assert.equal((await send("importSheets", { document: { version: 1, jobs: [changed] } })).json.conflicts, 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM learning_sheet_question_hints").get()?.n, 200);
  assert.equal((await send("importSheets", { document: { version: 1, jobs: [{ ...jobs[0], confirmed: false }] } })).status, 400);
  assert.equal((await send("importSheets", { document: { version: 1, jobs: [{ ...jobs[0], request: "Send a quote to example@example.test." }] } })).status, 400);

  const queue = await send("listSheets");
  assert.equal(queue.json.total, 100);
  assert.equal(queue.json.cases[0].tasks[0].completion, "The clothes are grouped by category.");
  const first = (await send("export")).json;
  assert.equal(first.examples.length, 50);
  assert.equal(first.examples[0].source, "confirmed_job_sheet");
  assert.equal((await send("export", { cursor: first.nextCursor })).json.examples.length, 50);
  assert.equal((await send("overview")).json.data.approvedExamples, 100);

  const simulation = await send("simulate", { document: { version: 1, jobs: [{ ...jobs[0], confirmed: false }] } });
  assert.equal(simulation.status, 200, JSON.stringify(simulation.json));
  assert.equal(simulation.json.totals.cases, 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM work_cases").get()?.n, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM work_orders").get()?.n, 0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM learning_job_sheets").get()?.n, 100);
  const plan = await submit({ request: "Organize the bins in my hallway, then clean the hallway floor.", operationId: "different-job" });
  const hints = await findLearningQuestionHints(d1Binding(db), plan.analysis);
  assert.deepEqual(hints, ["organization_size", "sorting_decisions"]);
  const adjusted = applyLearningQuestionHints(plan.analysis, hints);
  assert.equal(adjusted.extractedAnswers, plan.analysis.extractedAnswers);
  assert.equal(adjusted.intelligence, plan.analysis.intelligence);
  assert.deepEqual(adjusted.questions.map(question => question.id).sort(), plan.analysis.questions.map(question => question.id).sort());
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

test("a prepaid parcel keeps distinct pickup and delivery steps even with ground-floor access at both stops", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const first = await submit({
    request: "Can a helper pick up a light package from a staffed counter and bring it to me? It is 3 kg and already paid. No need to open it. Ground floor pickup and delivery, both in Pierrefonds.",
    operationId: "prepaid-parcel-intake",
  });
  const ready = await submit({ ...continueCase(first, "prepaid-parcel-facts"), answers: {
    stop_1_address: "302 Rue Atlas", stop_2_address: "410 Rue du Parc",
    stop_1_floor: "Ground floor", stop_1_vehicle_access: "Yes — close access", stop_2_vehicle_access: "Yes — close access",
    handling_destination: "Ground-floor entrance", handling_access: "Clear path and curb access", pickup_contact_help: false,
    schedule: "Saturday at 10:30 AM", item: "One prepaid light parcel",
  } });
  assert.equal(ready.requirementReady, true, JSON.stringify(ready.analysis.intelligence?.unresolved));
  assert.equal(ready.analysis.routeNodes.length, 2);
  const phases = ready.analysis.intelligence!.primitives;
  assert.ok(phases.some(phase => phase.workAction === "pickup" && phase.locationIndex === 0));
  assert.ok(phases.some(phase => phase.workAction === "delivery" && phase.locationIndex === 1));
  assert.ok(phases.every(phase => !phase.id.startsWith("onsite_handling_")));
  const confirmed = await submit({ ...continueCase(ready, "prepaid-parcel-confirm"), confirmPlan: true });
  assert.equal(confirmed.planConfirmed, true);
});

test("recurring plumbing inspection plans one licensed inspection and a findings report per visit", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const first = await submit({
    request: "For a vacant downtown condo in Ville-Marie, I want a licensed plumber to inspect the same recurring under-sink drip once a month for three months and send me a note after each visit. Do not replace anything before I agree on the price. Wednesday afternoons; the concierge can let them in.",
    operationId: "plumbing-inspection-intake",
  });
  assert.ok(first.analysis.questions.every(question => !["plumbing_modification", "plumbing_parts_status"].includes(question.id)));
  const ready = await submit({ ...continueCase(first, "plumbing-inspection-facts"), answers: {
    water_shutoff: "Not sure", service_address: "302 Rue Atlas", schedule: "Wednesday at 13:00, monthly for three visits",
  } });
  assert.equal(ready.requirementReady, true, JSON.stringify(ready.analysis.intelligence?.unresolved));
  assert.equal(ready.analysis.recurrence.cadence?.visitCount, 3);
  const phases = ready.analysis.intelligence!.primitives;
  assert.deepEqual(phases.map(phase => phase.id), ["plumbing_inspection", "plumbing_report"]);
  assert.ok(phases.every(phase => phase.qualification === "licensed_professional"));
  assert.ok(!ready.analysis.equipment.some(item => item.id === "plumbing_parts"));
  const confirmed = await submit({ ...continueCase(ready, "plumbing-inspection-confirm"), confirmPlan: true });
  assert.equal(confirmed.planConfirmed, true);
});

test("an art-show request keeps rented folding tables and sealed artwork boxes distinct", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const result = await submit({
    request: "Looking for a crew of three to set up eight folding tables and move fifteen sealed artwork boxes from the loading bay upstairs via the freight elevator. Those tables need to be rented and picked up beforehand.",
    operationId: "art-show-intake",
  });
  assert.ok(result.analysis.questions.every(question => !/dining_table|picture_art/.test(question.id)));
  assert.equal(result.planConfirmed, false);
});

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

test("AI can clarify a question without replacing its required answer or reopening answered facts", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t, true);
  process.env.DONEEO_PLAN_AI_QUESTION_REVIEW = "on";
  const detail = "Measure the widest part with the drawers removed if they are already out.";
  const fetch = t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, options?: RequestInit) => {
    const prompt: string = JSON.parse(String(options?.body)).input;
    assert.match(prompt, /Clarify Doneeo's existing follow-up questions/);
    const { pendingQuestions } = JSON.parse(prompt.slice(prompt.indexOf("\n{") + 1));
    assert.ok(pendingQuestions.every((question: { id: string }) => !/address|contact/.test(question.id)));
    return openAIDraftResponse({ questionGuidance: { [pendingQuestions[0].id]: detail, unknown: "Ignore this field" },
      questions: [{ id: "invented", label: "Do you need another dresser moved?" }] });
  });
  const draft = await submit({
    request: "I need one mover to help me carry a 42 kg dresser from the front room into the back bedroom. I can take the other end, same floor, drawers already out. I own moving blankets.",
    operationId: "question-guidance-intake",
  });
  assert.equal(fetch.mock.callCount(), 1);
  assert.match(draft.mode, /^openai-question-review/);
  assert.equal(draft.requirementReady, false);
  assert.ok(draft.analysis.questions.some(question => question.required !== false && question.help?.includes(detail)));
  assert.ok(!draft.analysis.questions.some(question => question.id === "invented"));

  const refresh = await submit({ ...continueCase(draft, "question-guidance-refresh") });
  assert.equal(fetch.mock.callCount(), 1);
  assert.ok(refresh.analysis.questions.some(question => question.help?.includes(detail)));
});

test("the planning draft annotates confirmed phases after intake without changing scope", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t, true);
  process.env.DONEEO_PLAN_AI_FINAL_DRAFT = "on";
  const detail = "Keep papers with the labels already on their folders.";
  const fetch = t.mock.method(globalThis, "fetch", async (_url: RequestInfo | URL, options?: RequestInit) => {
    const prompt: string = JSON.parse(String(options?.body)).input;
    assert.match(prompt, /Draft the complete execution plan/);
    assert.doesNotMatch(prompt, /302 Rue Atlas/);
    const context = JSON.parse(prompt.slice(prompt.indexOf("\n{") + 1));
    const id = context.localPhases[0].id;
    return openAIDraftResponse({ planningNotes: { [id]: detail, unknown_phase: "Do not show this" },
      tasks: ["Repair an outlet"], recommendedTeamSize: 4, questions: [{ id: "invented", label: "What else?" }] });
  });
  const initial = await submit({ request: "I need the boxes of papers on one bookcase sorted into labelled folders for my home office.", operationId: "final-draft-intake" });
  assert.equal(initial.requirementReady, false);
  assert.equal(fetch.mock.callCount(), 0);

  const ready = await submit({ ...continueCase(initial, "final-draft-facts"), answers: knownPlaceAndTime });
  assert.equal(ready.requirementReady, true);
  assert.equal(ready.planConfirmed, false);
  assert.match(ready.mode, /^openai-plan-draft/);
  assert.deepEqual(Object.values(ready.analysis.planningNotes ?? {}), [detail]);
  assert.ok(ready.analysis.tasks.every(task => !/outlet/.test(task)));
  assert.ok(!ready.analysis.questions.some(question => question.id === "invented"));

  const refreshed = await submit({ ...continueCase(ready, "final-draft-refresh") });
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(refreshed.analysis.planningNotes, ready.analysis.planningNotes);
});

test("an unresolved scope gets one OpenAI draft and still needs to pass the local coverage check", async t => {
  const db = installPlannerDatabase(t);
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
  assert.equal(init?.redirect, "manual");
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
  const observations = await listLearningAttempts(d1Binding(db), 1);
  assert.equal(observations.total, 1);
  assert.ok(observations.cases[0].expected.some(outcome => outcome.action === "move"));
  assert.ok(observations.cases[0].missing.some(outcome => outcome.action === "move"));
  assert.equal(observations.cases[0].details.architect, "draft_rejected");
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT observation_json FROM job_learning_observations").all()),
    /302 Rue Atlas|planning@example\.test|1234|donation bags|clear driveway/);

  const attempt = await POST(new Request("http://localhost/api/plan", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...continueCase(draft, "selective-openai-confirm"), confirmPlan: true }),
  }));
  assert.equal(attempt.status, 409);
  assert.equal(fetch.mock.callCount(), 1);
});

test("a Gemini-only configuration keeps unresolved scope local", async t => {
  const db = installPlannerDatabase(t);
  db.exec("DROP TABLE job_learning_observations");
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

test("an optional scope reply can be skipped without changing the case or asking AI to redraft", async t => {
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

  for (const [index, reply] of ["No", "No more details", "Non."].entries()) {
    const skipped = await submit({
      ...continueCase(initial, `selective-openai-scope-skip-${index}`),
      answers: { scope_details: reply },
    });
    assert.equal(skipped.mode, "scope-review-skipped");
    assert.equal(skipped.stateVersion, initial.stateVersion);
    assert.equal(skipped.planConfirmed, false);
    assert.equal(skipped.requirementReady, false);
    assert.equal(skipped.analysis.sourceText, initial.analysis.sourceText);
    assert.deepEqual(skipped.answers, initial.answers);
    assert.equal(fetch.mock.callCount(), 1);
  }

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

const transferOrder = "i need somone to pickup sofa that i baught from market place and bring ot to my appartment , then i have fridge i need to take it to my other appartment";
const transferFacts = {
  stop_1_address: "10 Rue des Fleurs", stop_2_address: "20 Rue des Pins", stop_3_address: "30 Rue du Lac app 5",
  stop_1_access: "stairs only", stop_2_access: "2nd floor stairs", stop_3_access: "3rd floor stairs",
  sofa_details: "2 placess sofa", refrigerator_details: "lg 32inch", refrigerator_condition: "Used and disconnected",
  refrigerator_destination_scope: "Place, level and connect power", schedule: "tomorow 10 am",
};

for (const separate of [false,true]) {
  test("two moves collect each detail once, with " + (separate ? "four stops" : "one shared stop"), async t => {
    installPlannerDatabase(t);
    isolateProviderEnvironment(t);
    const network = t.mock.method(globalThis, "fetch", async () => { throw Error("Offline"); });
    const replies: Record<string,string> = {
      ...transferFacts, sofa_details: "I don’t know",
      stop_1_address: "10 Rue des Fleurs, stairs only", stop_2_address: "20 Rue des Pins, 2nd floor stairs",
      stop_3_address: "30 Rue du Lac app 5, 3rd floor stairs",
      second_pickup_address: "40 Rue du Port, ground floor",
    };
    let state = await submit({request:transferOrder, operationId:"transfer-start"});
    const seen = new Set<string>();
    while (state.analysis.questions.length) {
      const q = state.analysis.questions[0];
      assert.ok(!seen.has(q.id), "Duplicate question " + q.id);
      seen.add(q.id);
      const reply = q.id === "second_pickup_location" ? q.options?.[Number(separate)] : replies[q.id];
      assert.ok(reply, "Unexpected prompt " + q.id);
      state = await submit({...continueCase(state,"transfer-reply-" + seen.size), answers:{[q.id]:reply}, discussionQuestionId:q.id});
    }
    assert.equal(state.requirementReady, true, JSON.stringify(state.analysis.decisionState?.issues));
    assert.equal(state.planConfirmed, false);
    assert.equal(seen.size, separate ? 10 : 9, JSON.stringify([...seen]));
    assert.deepEqual(state.analysis.routeNodes.map(n=>n.location), [
      transferFacts.stop_1_address,transferFacts.stop_2_address,...(separate?["40 Rue du Port"]:[]),transferFacts.stop_3_address,
    ]);
    assert.equal(state.analysis.routeNodes[1].actions.length, separate ? 1 : 2);
    assert.equal(state.analysis.decisionState?.facts.find(f=>f.key==="stop_3_address")?.stop, separate ? 4 : 3);
    assert.equal(state.analysis.decisionState?.facts.find(f=>f.key==="second_pickup_location")?.stop, separate ? 3 : 2);
    const phases = state.analysis.intelligence!.primitives.filter(p=>!p.stage);
    assert.deepEqual(phases.map(p=>p.locationIndex), separate ? [0,1,2,3] : [0,1,1,2]);
    assert.deepEqual(phases.map(p=>p.itemId), ["sofa","sofa","refrigerator","refrigerator"]);
    assert.ok(phases.every(p=>p.minimumCrew === 2));
    assert.equal(state.analysis.scheduleWindow?.arrivalTime, "10:00 AM");
    assert.match(state.analysis.intelligence!.workstreams[0].completionGate, /clearance/);
    assert.match(state.analysis.intelligence!.workstreams[3].completionGate, /settling/);
    const reviewed = await submit({...continueCase(state,"transfer-confirm"),confirmPlan:true});
    assert.equal(reviewed.planConfirmed, true);
    assert.equal(network.mock.callCount(),0);
  });
}

test("a legacy handoff conflicting with the original delivery requires one route decision", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const first = await submit({request:transferOrder, operationId:"handoff-start"});
  const state = await submit({...continueCase(first,"handoff-answers"),answers:{
    ...transferFacts, route_handoff_1_address:transferFacts.stop_1_address,
    route_handoff_2_address:transferFacts.stop_3_address, fridge_location:transferFacts.stop_3_address,
    sofa_access_fit:"i dont know", refrigerator_access_fit:"May require door/handle removal",
  }});
  assert.deepEqual(state.analysis.questions.map(q=>q.id), ["route_review"]);
  assert.equal(state.requirementReady, false);
  const route = state.analysis.questions[0].options![1];
  const resolved = await submit({...continueCase(state,"handoff-chosen"),answers:{route_review:route}});
  assert.equal(resolved.requirementReady, true);
  assert.deepEqual(resolved.analysis.routeNodes.map(n=>n.location), [transferFacts.stop_1_address,transferFacts.stop_3_address,transferFacts.stop_2_address]);
  assert.equal(resolved.answers.stop_2_access, transferFacts.stop_3_access);
  assert.equal(resolved.answers.stop_3_access, transferFacts.stop_2_access);
  const again = await submit(continueCase(resolved,"handoff-recheck"));
  assert.equal(again.requirementReady,true);
  assert.deepEqual(again.analysis.questions,[]);
  assert.deepEqual(again.analysis.routeNodes,resolved.analysis.routeNodes);
});

test("a transfer never clears a fridge connection that still needs specialist review", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const first = await submit({request:transferOrder, operationId:"connection-start"});
  const pending = await submit({...continueCase(first,"connection-facts"), answers:{...transferFacts,
    second_pickup_location:"At the first delivery address",refrigerator_condition:"Disconnection still needed"}});
  assert.equal(pending.requirementReady,false);
  assert.ok(pending.analysis.rulesGate?.issues.some(i=>i.code==="safety.fridge_connection" && i.severity==="block"));
});

test("two moves reuse addresses and item-specific size from the initial request", async t => {
  installPlannerDatabase(t);
  isolateProviderEnvironment(t);
  const state = await submit({operationId:"facts-up-front",
    request:"Pick up my two-seat sofa at 10 Rue des Fleurs and bring it to my apartment at 20 Rue des Pins, then take my fridge to my other apartment at 30 Rue du Lac."});
  const ids = state.analysis.questions.map(q=>q.id);
  assert.equal(ids[0], "second_pickup_location");
  assert.ok(!ids.some(id=>id.endsWith("_address") || id==="sofa_details"));
  assert.ok(ids.includes("refrigerator_details"));
});
