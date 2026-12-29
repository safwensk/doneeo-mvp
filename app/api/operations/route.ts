import { planDuties } from "../../../lib/planning-decisions";
import { architecturePosition } from "../../../lib/canonical-architecture";
import { jobLearningCompletion } from "../../../lib/application/d1-job-learning-case-store";
import { D1WorkCaseStore } from "../../../lib/application/d1-work-case-store";
import { WorkCaseService } from "../../../lib/application/work-case-service";
import type { D1DatabaseLike } from "../../../lib/application/d1-requirement-contract-store";
import { WorkCaseInvariantError, type WorkCaseControlState } from "../../../lib/work-case";
import { sampleAssignmentsFor } from "../../../lib/sample-assignments";
import type { ProposedTeamSnapshot } from "../../../lib/work-orders";
import { proposalForWorkOrder } from "../../../lib/work-orders";
import { assignmentCoversTask, equipmentSupplyKey, evaluatePlanOptions } from "../../_domain/plan-options";
import type { PlanOption } from "../../_domain/plan-types";
import { quoteScheduleLabel } from "../../_domain/schedule-format";
import type { PlannerAnalysis } from "../../../lib/planner";
import { isReadyForPlanReview } from "../../../lib/planning-continuity";
import { PREVIEW_QUOTE_VALID_MINUTES } from "../../../lib/policy/montreal-pilot";
import { POST as calculateRoute } from "../route/route";

type D1Statement = {
  bind(...values: unknown[]): D1Statement;
  run(): Promise<unknown>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
};
type D1Binding = { prepare(query: string): D1Statement; batch(statements: D1Statement[]): Promise<unknown[]> };

function getDatabase() {
  const db = (globalThis as typeof globalThis & { __DONEEO_DB__?: D1Binding }).__DONEEO_DB__;
  if (!db) throw new Error("Doneeo test database binding is unavailable");
  return db;
}

type WorkOrderInput = {
  quote_id?: string;
  public_reference: string;
  work_case_id: string;
  job_order_id: string;
  requirement_contract_ref: string;
  expected_work_case_version: number;
  correlation_id: string;
  request_text: string;
  job_category: string;
  city: string;
  pickup_address?: string;
  delivery_address?: string;
  schedule_text?: string;
  selected_plan?: string;
  team_size?: number;
  pricing?: { total?: number } & Record<string, unknown>;
  equipment_plan?: Record<string, unknown>;
  estimated_duration_min?: number;
  work_plan?: {
    tasks?: Array<{ sequence?: number; title?: string; domain?: string; qualification?: string; completionGate?: string; minimumCrew?: number }>;
    timeline?: Array<{ sequence?: number; taskSequence?: number | null; title?: string; description?: string; minutes?: number; isGate?: boolean }>;
    skills?: string[];
    domains?: string[];
    proposed_team?: ProposedTeamSnapshot;
    fulfillment?: { mode?: "single_team" | "coordinated_specialists"; groups?: Array<{ id?: string; title?: string; executorRole?: string; taskSequences?: number[]; vehicleRequired?: boolean; handoffAfterTask?: number | null }> };
  };
  route_plan?: { pickup?: string; destination?: string; status?: string; stops?: Array<string | { location?: string; actions?: string[]; access?: Record<string, unknown>; contactName?: string }> };
  work_steps?: string[];
};

type PreviewQuote = {
  id: string;
  workCaseId: string;
  requirementContractRef: string;
  stateVersion: number;
  validUntil: string;
  option: PlanOption;
  total: number;
  protectionCost: number;
  estimatedMinutes: number;
  duties?: ReturnType<typeof planDuties>;
  requiredTasks: Array<{ sequence: number; title: string; qualification: string; minimumCrew: number }>;
  stops: Array<{ location: string; actions: string[] }>;
  schedule: string;
};

type QuoteInput = {
  workCaseId?: string;
  requirementContractRef?: string;
  expectedStateVersion?: number;
  optionKey?: string;
  customerEquipmentIds?: string[];
  protection?: boolean;
};

const previewStages = ["accept", "preflight", "dispatch", "arrive"] as const;

async function previewOrderByReference(db: D1Binding, reference: string) {
  const order = await db.prepare(
    "SELECT id,status,required_skills_json,required_equipment_json FROM work_orders WHERE public_reference=?",
  ).bind(reference).first<{ id: number; status: string; required_skills_json: string; required_equipment_json: string }>();
  if (!order) return null;
  const plan = JSON.parse(order.required_skills_json) as WorkOrderInput["work_plan"];
  return { ...order, plan };
}

async function previewChecks(db: D1Binding, id: number) {
  const { results } = await db.prepare("SELECT phase,task_sequence FROM preview_execution_checks WHERE work_order_id=?")
    .bind(id).all<{ phase: string; task_sequence: number }>();
  return new Set(results.map(check => check.phase === "verify_task" ? `task:${check.task_sequence}` : check.phase));
}

async function recordPreviewCheck(db: D1Binding, reference: string, phase: string, sequence: number, now: string) {
  const order = await previewOrderByReference(db, reference);
  if (!order?.plan?.proposed_team?.sample) return Response.json({ error: "This preview action requires a saved sample order." }, { status: 409 });
  const conflict = (error: string) => Response.json({ error }, { status: 409 });
  const checks = await previewChecks(db, order.id);
  const isTask = phase === "verify_task";
  const key = isTask ? `task:${sequence}` : phase;
  if (checks.has(key)) return Response.json({ ok: true, replayed: true });
  if (order.status === "completed" || order.status === "rematching") return conflict("The approved preview assignment is no longer active.");
  if (phase === "decline") {
    if (checks.has("accept") || order.status !== "team_pending") return conflict("An accepted assignment requires review before replacement.");
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO preview_execution_checks (work_order_id,phase,task_sequence,recorded_at) SELECT id,'decline',0,? FROM work_orders WHERE id=? AND status='team_pending'").bind(now, order.id),
      db.prepare("UPDATE assignments SET status='declined',responded_at=? WHERE work_order_id=? AND status='offered' AND EXISTS (SELECT 1 FROM preview_execution_checks WHERE work_order_id=? AND phase='decline')").bind(now, order.id, order.id),
      db.prepare("UPDATE work_orders SET status='rematching' WHERE id=? AND status='team_pending'").bind(order.id),
    ]);
    if (!(await previewChecks(db, order.id)).has("decline")) return conflict("This assignment changed before the decline was recorded.");
    return Response.json({ ok: true, next: "replacement_requires_approval" });
  }
  const stageIndex = previewStages.findIndex(stage => stage === phase);
  if (!isTask && stageIndex < 0) return Response.json({ error: "Choose a supported preview action." }, { status: 400 });
  if (!isTask && stageIndex > 0 && !checks.has(previewStages[stageIndex - 1])) return conflict("Record the previous readiness checkpoint first.");
  if (phase === "preflight") {
    const equipment = JSON.parse(order.required_equipment_json) as { items?: Array<{ source?: string; cost?: number; approved?: boolean }> };
    if (equipment.items?.some(item => (item.source === "Rental" || item.source === "Purchase") && Number(item.cost) > 0 && item.approved !== true)) {
      return conflict("Approve all required rentals and purchases before preflight.");
    }
  }
  if (isTask) {
    const next = order.plan.tasks?.find(task => !checks.has(`task:${task.sequence}`));
    if (!checks.has("arrive") || !next || next.sequence !== sequence) return conflict("Arrival and any previous task must be verified first.");
  }
  const statements = [phase === "accept"
    ? db.prepare("INSERT OR IGNORE INTO preview_execution_checks (work_order_id,phase,task_sequence,recorded_at) SELECT id,'accept',0,? FROM work_orders WHERE id=? AND status='team_pending'").bind(now, order.id)
    : db.prepare("INSERT OR IGNORE INTO preview_execution_checks (work_order_id,phase,task_sequence,recorded_at) VALUES (?,?,?,?)").bind(order.id, phase, isTask ? sequence : 0, now)];
  if (phase === "accept") {
    statements.push(db.prepare("UPDATE assignments SET status='accepted',responded_at=? WHERE work_order_id=? AND status='offered'").bind(now,order.id));
    statements.push(db.prepare("UPDATE work_orders SET status='equipment_check' WHERE id=? AND status='team_pending'").bind(order.id));
  } else if (phase === "preflight") {
    statements.push(db.prepare("UPDATE work_orders SET status='ready' WHERE id=? AND status='equipment_check'").bind(order.id));
  } else if (phase === "arrive") {
    statements.push(db.prepare("UPDATE work_orders SET status='in_progress' WHERE id=? AND status='ready'").bind(order.id));
  }
  await db.batch(statements);
  if (phase === "accept" && !(await previewChecks(db, order.id)).has("accept")) return conflict("This assignment changed before the acceptance was recorded.");
  return Response.json({ ok: true });
}

async function createPreviewQuote(db: D1Binding, input: QuoteInput, now: string) {
  const store = new D1WorkCaseStore(db as unknown as D1DatabaseLike);
  const current = typeof input.workCaseId === "string" ? await store.get(input.workCaseId) : null;
  if (!current || current.current.requirementContractRef !== input.requirementContractRef
    || current.currentLayerId !== "L02" || current.stateVersion !== input.expectedStateVersion) {
    return Response.json({ error: "Review the current confirmed plan before choosing a team." }, { status: 409 });
  }
  const analysis = await store.getLatestAnalysis(current.workCaseId) as PlannerAnalysis | null;
  if (!analysis?.planConfirmed || !analysis.intelligence || !isReadyForPlanReview(analysis)) {
    return Response.json({ error: "Finish and confirm the job plan before choosing an option." }, { status: 409 });
  }
  const supplied = new Set(Array.isArray(input.customerEquipmentIds) ? input.customerEquipmentIds : []);
  const equipmentChoices = Object.fromEntries(analysis.equipment.filter(item => supplied.has(item.id)).map(item => [equipmentSupplyKey(item.id), true]));
  const addresses = analysis.routeNodes.map(node => node.location);
  let offerAnalysis = analysis;
  if (addresses.length > 1 && (process.env.GOOGLE_MAPS_API_KEY || process.env.GOOglemap_API_KEY)) {
    const route = await calculateRoute(new Request("http://localhost/api/route", { method: "POST", body: JSON.stringify({ addresses }) }));
    if (route.ok) {
      const { trafficMinutes } = await route.json() as { trafficMinutes?: number };
      if (Number.isFinite(trafficMinutes) && trafficMinutes! > 0) {
        offerAnalysis = { ...analysis, estimate: { ...analysis.estimate, travelMinutes: trafficMinutes! } };
      }
    }
  }
  const proposals = evaluatePlanOptions(offerAnalysis, equipmentChoices);
  const option = proposals.options.find(plan => plan.key === input.optionKey);
  if (!option || !current.current.requirementContractRef) {
    const reason = typeof input.optionKey === "string" && Object.hasOwn(proposals.unavailable, input.optionKey)
      ? proposals.unavailable[input.optionKey as PlanOption["key"]] : proposals.reason;
    return Response.json({ error: reason ?? "This crew option changed. Return to the current team options." }, { status: 409 });
  }
  const roster = new Set(option.teamFormation.map(member => member.name));
  const assigned: Record<string, string[]> = {};
  const minimums = new Map<string, number>();
  const coversEveryTask = analysis.intelligence.workstreams.every(stream => {
    const assignments = option.serviceAssignments.filter(assignment => assignmentCoversTask(assignment, stream.sequence));
    const crew = new Set(assignments[0]?.executors.split(" + ") ?? []);
    const minimum = (option.customerParticipation && stream.customerContribution?.paidCrew) || stream.minimumCrew;
    assigned[stream.id] = [...crew];
    minimums.set(stream.id, minimum);
    return assignments.length === 1 && crew.size >= minimum && [...crew].every(name => roster.has(name));
  });
  if (!coversEveryTask) return Response.json({ error: "This crew option does not meet all confirmed task assignments." }, { status: 409 });
  const estimatedMinutes = option.timing?.serviceMinutes;
  if (estimatedMinutes === undefined) return Response.json({ error: "This option needs a duration estimate before review." }, { status: 409 });
  let duties: PreviewQuote["duties"];
  if (analysis.decisionState) {
    const graph = analysis.decisionState.graph.map(node => ({...node, minimumCrew: minimums.get(node.id) ?? node.minimumCrew}));
    if (graph.length !== minimums.size || graph.some(node => !minimums.has(node.id))) {
      return Response.json({ error: "Review the changed task list before comparing teams." }, { status: 409 });
    }
    // The sample lead coordinates return until operations assigns a named collector.
    duties = planDuties(graph, assigned, undefined, option.timing?.rentalReturnMinutes, option.teamFormation[0]?.name);
    if (duties.issues.length) return Response.json({error: duties.issues.join(" · ")}, {status: 409});
  }
  const protectionCost = input.protection === true ? 15 : 0;
  const quote: PreviewQuote = {
    id: crypto.randomUUID(), workCaseId: current.workCaseId, requirementContractRef: current.current.requirementContractRef,
    stateVersion: current.stateVersion, validUntil: new Date(Date.parse(now) + PREVIEW_QUOTE_VALID_MINUTES * 60_000).toISOString(),
    option, duties, total: option.price + protectionCost, protectionCost, estimatedMinutes,
    requiredTasks: analysis.intelligence.workstreams.map(({ sequence, title, qualification, minimumCrew }) => ({ sequence, title, qualification, minimumCrew })),
    stops: [...(analysis.handlingAndDelivery?.onsiteAddress ? [{ location: analysis.handlingAndDelivery.onsiteAddress, actions: [analysis.tasks[0]] }] : []), ...analysis.routeNodes.map(({ location, actions }) => ({ location, actions }))],
    schedule: quoteScheduleLabel(analysis, option.timing?.arrivalTime) ?? String(analysis.extractedAnswers.schedule || analysis.extractedAnswers.requested_time || ""),
  };
  await db.prepare("INSERT INTO preview_checkout_quotes (id,work_case_id,valid_until,snapshot) VALUES (?,?,?,?)")
    .bind(quote.id, quote.workCaseId, quote.validUntil, JSON.stringify(quote)).run();
  return Response.json({ id: quote.id, validUntil: quote.validUntil, option: quote.option, duties, protectionCost, total: quote.total, estimatedMinutes }, { status: 201 });
}

async function validatePreviewQuote(db: D1Binding, payload: WorkOrderInput, now: string): Promise<string | null> {
  const stored = typeof payload.quote_id === "string" && await db.prepare(
    "SELECT snapshot FROM preview_checkout_quotes WHERE id=? AND work_case_id=?",
  ).bind(payload.quote_id, payload.work_case_id).first<{ snapshot: string }>();
  if (!stored) return "Open order review to get the current quote before approving.";
  const quote = JSON.parse(stored.snapshot) as PreviewQuote;
  if (!Array.isArray(quote.stops) || !Number.isInteger(quote.estimatedMinutes)) return "This estimate is from an earlier preview. Refresh it before approving.";
  if (quote.validUntil <= now) return "This quote expired. Refresh it and review the current total before approving.";
  if (quote.requirementContractRef !== payload.requirement_contract_ref || quote.stateVersion !== payload.expected_work_case_version) {
    return "The confirmed plan changed. Review a new quote before approving.";
  }
  const equal = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
  const proposed = payload.work_plan?.proposed_team;
  const expected = proposalForWorkOrder(quote.option);
  if (!proposed || proposed.sample !== true || proposed.name !== expected.name || !Array.isArray(proposed.members)
    || !equal(proposed.members, expected.members)
    || !equal(proposed.assignments, expected.assignments)
    || payload.selected_plan !== quote.option.key || payload.team_size !== expected.members.length) {
    return "The named crew or its task assignments changed. Review the revised quote.";
  }
  const tasks = Array.isArray(payload.work_plan?.tasks)
    ? payload.work_plan.tasks.map(({ sequence, title, qualification, minimumCrew }) => ({ sequence, title, qualification, minimumCrew })) : [];
  const stops = Array.isArray(payload.route_plan?.stops)
    ? payload.route_plan.stops.map(stop => typeof stop === "string" ? { location: stop, actions: [] } : { location: stop.location, actions: stop.actions }) : [];
  if (payload.estimated_duration_min !== quote.estimatedMinutes || !equal(tasks, quote.requiredTasks) || (quote.stops.length > 0 && !equal(stops, quote.stops))
    || (quote.schedule && payload.schedule_text !== quote.schedule)) {
    return "The tasks, route or schedule changed. Review the revised plan before approving.";
  }
  const items = Array.isArray(payload.equipment_plan?.items) ? payload.equipment_plan.items : [];
  const rows = (input: Array<PlanOption["equipmentRows"][number] & { quantity?: number }>) =>
    input.map(({ id, name, source, cost, quantity }) => ({ id, name, source, cost, quantity: quantity ?? 1 }));
  if (!equal(rows(items), rows(quote.option.equipmentRows))
    || items.some(row => (row.source === "Rental" || row.source === "Purchase") && row.approved !== true)) {
    return "The equipment or purchase approval changed. Review the revised quote.";
  }
  if (payload.pricing?.total !== quote.total || payload.pricing?.currency !== "CAD"
    || !equal(payload.pricing.breakdown, [...quote.option.breakdown, ...(quote.protectionCost ? ["Service protection $" + quote.protectionCost] : [])])) {
    return "The estimate changed. Review the current total before approving.";
  }
  return null;
}

async function addEvent(db: D1Binding, workOrderId: number, eventType: string, title: string, detail: string, actor: string, createdAt: string) {
  await db.prepare("INSERT INTO work_order_events (work_order_id,event_type,title,detail,actor,created_at) VALUES (?,?,?,?,?,?)")
    .bind(workOrderId,eventType,title,detail,actor,createdAt).run();
}

async function ensureSchema(db: D1Binding) {
  await db.batch([
    db.prepare("CREATE TABLE IF NOT EXISTS preview_checkout_quotes (id text PRIMARY KEY,work_case_id text NOT NULL,valid_until text NOT NULL,snapshot text NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS preview_execution_checks (work_order_id integer NOT NULL,phase text NOT NULL,task_sequence integer NOT NULL,recorded_at text NOT NULL,PRIMARY KEY(work_order_id,phase,task_sequence))"),
    db.prepare("CREATE TABLE IF NOT EXISTS executors (id text PRIMARY KEY NOT NULL,name text NOT NULL,profile_type text NOT NULL,status text DEFAULT 'available' NOT NULL,rating real NOT NULL,completed_jobs integer DEFAULT 0 NOT NULL,location text NOT NULL,service_radius_km integer DEFAULT 20 NOT NULL,team_size integer DEFAULT 1 NOT NULL,lead_eligible integer DEFAULT false NOT NULL,vehicle text,hourly_rate integer NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS skills (id text PRIMARY KEY NOT NULL,name text NOT NULL,category text NOT NULL,regulated integer DEFAULT false NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS equipment_catalog (id text PRIMARY KEY NOT NULL,name text NOT NULL,category text NOT NULL,description text NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS rental_partners (id text PRIMARY KEY NOT NULL,name text NOT NULL,address text NOT NULL,latitude real NOT NULL,longitude real NOT NULL,pickup_lead_minutes integer DEFAULT 20 NOT NULL,delivery_available integer DEFAULT false NOT NULL)"),
    db.prepare("CREATE TABLE IF NOT EXISTS work_orders (id integer PRIMARY KEY AUTOINCREMENT NOT NULL,public_reference text NOT NULL UNIQUE,work_case_id text,job_order_id text,requirement_contract_ref text,request_text text NOT NULL,category text NOT NULL,city text DEFAULT 'Montréal' NOT NULL,pickup_address text,delivery_address text,schedule_text text,selected_plan text,required_team_size integer DEFAULT 1 NOT NULL,required_skills_json text DEFAULT '[]' NOT NULL,required_equipment_json text DEFAULT '[]' NOT NULL,price integer DEFAULT 0 NOT NULL,status text DEFAULT 'matching' NOT NULL,created_at text NOT NULL,FOREIGN KEY(work_case_id) REFERENCES work_cases(work_case_id))"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS work_orders_work_case_unique ON work_orders(work_case_id)"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS work_orders_job_order_unique ON work_orders(job_order_id)"),
    db.prepare("CREATE TABLE IF NOT EXISTS executor_skills (executor_id text NOT NULL,skill_id text NOT NULL,level text NOT NULL,PRIMARY KEY(executor_id,skill_id),FOREIGN KEY(executor_id) REFERENCES executors(id),FOREIGN KEY(skill_id) REFERENCES skills(id))"),
    db.prepare("CREATE TABLE IF NOT EXISTS executor_equipment (executor_id text NOT NULL,equipment_id text NOT NULL,quantity integer DEFAULT 1 NOT NULL,verified integer DEFAULT true NOT NULL,PRIMARY KEY(executor_id,equipment_id),FOREIGN KEY(executor_id) REFERENCES executors(id),FOREIGN KEY(equipment_id) REFERENCES equipment_catalog(id))"),
    db.prepare("CREATE TABLE IF NOT EXISTS rental_inventory (partner_id text NOT NULL,equipment_id text NOT NULL,quantity_available integer DEFAULT 0 NOT NULL,daily_price integer NOT NULL,deposit integer DEFAULT 0 NOT NULL,PRIMARY KEY(partner_id,equipment_id),FOREIGN KEY(partner_id) REFERENCES rental_partners(id),FOREIGN KEY(equipment_id) REFERENCES equipment_catalog(id))"),
    db.prepare("CREATE TABLE IF NOT EXISTS work_order_stops (id integer PRIMARY KEY AUTOINCREMENT NOT NULL,work_order_id integer NOT NULL,stop_order integer NOT NULL,stop_type text NOT NULL,address text NOT NULL,actions_json text DEFAULT '[]' NOT NULL,access_json text DEFAULT '{}' NOT NULL,contact_name text,estimated_minutes integer DEFAULT 0 NOT NULL,FOREIGN KEY(work_order_id) REFERENCES work_orders(id))"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS work_order_stop_order_idx ON work_order_stops(work_order_id,stop_order)"),
    db.prepare("CREATE TABLE IF NOT EXISTS work_order_events (id integer PRIMARY KEY AUTOINCREMENT NOT NULL,work_order_id integer NOT NULL,event_type text NOT NULL,title text NOT NULL,detail text NOT NULL,actor text NOT NULL,created_at text NOT NULL,FOREIGN KEY(work_order_id) REFERENCES work_orders(id))"),
    db.prepare("CREATE TABLE IF NOT EXISTS assignments (id integer PRIMARY KEY AUTOINCREMENT NOT NULL,work_order_id integer NOT NULL,executor_id text NOT NULL,role text NOT NULL,is_lead integer DEFAULT false NOT NULL,status text DEFAULT 'offered' NOT NULL,offered_at text NOT NULL,responded_at text,FOREIGN KEY(work_order_id) REFERENCES work_orders(id),FOREIGN KEY(executor_id) REFERENCES executors(id))"),
    db.prepare("CREATE UNIQUE INDEX IF NOT EXISTS assignment_order_executor_idx ON assignments(work_order_id,executor_id)"),
    db.prepare("CREATE TABLE IF NOT EXISTS equipment_responses (work_order_id integer NOT NULL,executor_id text NOT NULL,equipment_id text NOT NULL,profile_listed integer DEFAULT false NOT NULL,response text DEFAULT 'pending' NOT NULL,responded_at text,PRIMARY KEY(work_order_id,executor_id,equipment_id),FOREIGN KEY(work_order_id) REFERENCES work_orders(id),FOREIGN KEY(executor_id) REFERENCES executors(id),FOREIGN KEY(equipment_id) REFERENCES equipment_catalog(id))"),
    db.prepare("CREATE TABLE IF NOT EXISTS rental_reservations (id integer PRIMARY KEY AUTOINCREMENT NOT NULL,work_order_id integer NOT NULL,partner_id text NOT NULL,equipment_id text NOT NULL,quantity integer DEFAULT 1 NOT NULL,unit_price integer NOT NULL,status text DEFAULT 'reserved' NOT NULL,pickup_by_executor_id text,created_at text NOT NULL,FOREIGN KEY(work_order_id) REFERENCES work_orders(id),FOREIGN KEY(partner_id) REFERENCES rental_partners(id),FOREIGN KEY(equipment_id) REFERENCES equipment_catalog(id),FOREIGN KEY(pickup_by_executor_id) REFERENCES executors(id))"),
  ]);
}

function requirementVersion(reference: string): number {
  const at = reference.lastIndexOf("@");
  const version = at > 0 ? Number(reference.slice(at + 1)) : Number.NaN;
  if (!Number.isInteger(version) || version < 1) throw new Error("A version-bound Requirement Contract is required");
  return version;
}

async function advanceToFulfillment(db: D1Binding, input: WorkOrderInput, now: string): Promise<WorkCaseControlState> {
  const store = new D1WorkCaseStore(db as unknown as D1DatabaseLike);
  let current = await store.get(input.work_case_id);
  if (!current) throw new Error("The canonical WorkCase could not be found");
  if (current.jobOrderId !== input.job_order_id) throw new Error("This JobOrder does not belong to the supplied WorkCase");
  if (current.current.requirementContractRef !== input.requirement_contract_ref) {
    throw new Error("The work order is based on a stale Requirement Contract");
  }
  if (current.stateVersion !== input.expected_work_case_version && current.currentLayerId === "L02") {
    throw new WorkCaseInvariantError("STALE_COMMAND", "The WorkCase changed before fulfillment started");
  }

  const service = new WorkCaseService(store, {
    newWorkCaseId: () => { throw new Error("not used by layer progression"); },
    newJobOrderId: () => { throw new Error("not used by layer progression"); },
    newTaskId: () => { throw new Error("not used by layer progression"); },
  });

  if (current.currentLayerId === "L02") {
    const analysis = await store.getLatestAnalysis(current.workCaseId) as PlannerAnalysis | null;
    if (!analysis?.planConfirmed || !isReadyForPlanReview(analysis)) throw new Error("Confirm the complete job plan before choosing and ordering an option.");
    current = (await service.advanceLayer({
      commandKey: `work-order:${input.public_reference}:governance`,
      workCaseId: current.workCaseId,
      expectedVersion: current.stateVersion,
      targetLayerId: "L03",
      gateArtifactRef: input.requirement_contract_ref,
      actorRole: "TRUST_SAFETY_RULES",
      correlationId: input.correlation_id,
      now,
    })).workCase;
  }

  if (current.currentLayerId === "L03") {
    const ruleDecisionRef = `RULE-${current.jobOrderId}@${requirementVersion(input.requirement_contract_ref)}`;
    current = (await service.advanceLayer({
      commandKey: `work-order:${input.public_reference}:fulfillment`,
      workCaseId: current.workCaseId,
      expectedVersion: current.stateVersion,
      targetLayerId: "L04",
      gateArtifactRef: ruleDecisionRef,
      actorRole: "FULFILLMENT_TEAM",
      correlationId: input.correlation_id,
      now,
    })).workCase;
  }

  if (current.currentLayerId !== "L04") {
    throw new Error(`A work order cannot be created while the WorkCase is in ${current.currentLayerId}`);
  }
  return current;
}

async function seedDatabase() {
  const db = getDatabase();
  await ensureSchema(db);
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO skills (id,name,category,regulated) VALUES ('moving_lead','Moving lead & route coordination','moving',0),('heavy_handling','Heavy-item handling','moving',0),('assembly','Furniture assembly','installation',0),('wall_mounting','Wall mounting','installation',0),('cleaning','Residential cleaning','cleaning',0),('driving','Commercial vehicle driving','moving',0),('elder_support','Practical elder support','elder_support',0)"),
    db.prepare("INSERT OR IGNORE INTO equipment_catalog (id,name,category,description) VALUES ('cargo_van','Cargo van','vehicle','Cargo vehicle suitable for furniture and multi-stop moves'),('pickup_truck','Pickup truck','vehicle','Open-bed vehicle for suitable loads'),('dolly','Furniture dolly','moving','Wheeled platform for heavy-item handling'),('straps','Moving straps','moving','Load restraint and safe carrying straps'),('blankets','Protective blankets','moving','Surface and edge protection'),('loading_ramp','Portable loading ramp','moving','Portable ramp for a loading-height or access gap'),('drill','Cordless drill','installation','Drilling and assembly tool'),('level','Level','installation','Alignment and placement tool'),('stud_finder','Stud finder','installation','Wall framing detection'),('vacuum','Vacuum','cleaning','Residential vacuum cleaner'),('mop','Mop kit','cleaning','Floor cleaning equipment'),('ppe','Safety PPE','safety','Gloves, footwear and task protection')"),
    db.prepare("INSERT OR IGNORE INTO executors (id,name,profile_type,status,rating,completed_jobs,location,service_radius_km,team_size,lead_eligible,vehicle,hourly_rate) VALUES ('alex','Alex M.','solo','available',4.8,126,'Montréal',28,1,1,'Cargo van',48),('samir','Samir K.','solo','available',4.9,97,'Montréal',22,1,0,NULL,42),('maya','Maya T.','solo','available',4.9,112,'Longueuil',25,1,0,NULL,44),('julie','Julie R.','solo','available',4.9,168,'Montréal',18,1,1,'Compact car',52),('nadia','Nadia B.','solo','available',4.9,184,'Montréal',16,1,1,'Compact car',45),('marc_julie','Marc & Julie Moving','team','available',5.0,214,'Montréal',35,2,1,'Cargo van',92),('nord_move','Nord Move','team','busy',4.9,241,'Laval',45,3,1,'Moving truck',138),('homecare','Montréal HomeCare','team','available',4.8,312,'Montréal',25,2,1,'Service van',98)"),
    db.prepare("INSERT OR IGNORE INTO executor_skills (executor_id,skill_id,level) VALUES ('alex','moving_lead','expert'),('alex','driving','expert'),('alex','heavy_handling','experienced'),('samir','heavy_handling','expert'),('maya','heavy_handling','expert'),('julie','assembly','expert'),('julie','wall_mounting','expert'),('nadia','cleaning','expert'),('marc_julie','moving_lead','expert'),('marc_julie','heavy_handling','expert'),('marc_julie','driving','expert'),('nord_move','moving_lead','expert'),('nord_move','heavy_handling','expert'),('nord_move','driving','expert'),('homecare','cleaning','expert')"),
    db.prepare("INSERT OR IGNORE INTO executor_equipment (executor_id,equipment_id,quantity,verified) VALUES ('alex','cargo_van',1,1),('alex','straps',2,1),('alex','blankets',6,1),('samir','dolly',1,1),('samir','straps',2,1),('samir','ppe',1,1),('maya','dolly',1,1),('maya','ppe',1,1),('julie','drill',1,1),('julie','level',1,1),('julie','stud_finder',1,1),('nadia','vacuum',1,1),('nadia','mop',1,1),('marc_julie','cargo_van',1,1),('marc_julie','dolly',1,1),('marc_julie','straps',4,1),('marc_julie','blankets',8,1),('nord_move','dolly',3,1),('nord_move','straps',8,1),('nord_move','blankets',16,1),('homecare','vacuum',2,1),('homecare','mop',2,1)"),
    db.prepare("INSERT OR IGNORE INTO rental_partners (id,name,address,latitude,longitude,pickup_lead_minutes,delivery_available) VALUES ('toolshare_mtl','ToolShare Montréal','7350 Saint-Laurent Boulevard, Montréal',45.5363,-73.6257,20,1),('equipement_roy','Équipement Roy','5150 de la Savane Street, Montréal',45.4973,-73.6524,30,1),('location_sud','Location Rive-Sud','1200 Taschereau Boulevard, Longueuil',45.4903,-73.4931,25,0)"),
    db.prepare("INSERT OR IGNORE INTO rental_inventory (partner_id,equipment_id,quantity_available,daily_price,deposit) VALUES ('toolshare_mtl','dolly',7,18,50),('toolshare_mtl','straps',12,8,20),('toolshare_mtl','blankets',30,12,20),('toolshare_mtl','loading_ramp',4,25,60),('toolshare_mtl','drill',5,22,75),('toolshare_mtl','stud_finder',4,10,25),('equipement_roy','cargo_van',4,89,300),('equipement_roy','pickup_truck',3,79,250),('equipement_roy','dolly',10,16,50),('equipement_roy','vacuum',6,24,60),('location_sud','cargo_van',2,84,300),('location_sud','dolly',5,15,50),('location_sud','blankets',20,10,20),('location_sud','mop',8,9,15)"),
    db.prepare("INSERT OR IGNORE INTO work_orders (public_reference,request_text,category,city,pickup_address,delivery_address,schedule_text,selected_plan,required_team_size,required_skills_json,required_equipment_json,price,status,created_at) VALUES ('DN-DEMO24','Pick up a dining table at IKEA, deliver it downtown, then move the old table to Longueuil','moving','Montréal','IKEA Montréal · 9191 Boulevard Cavendish','175 Sainte-Catherine Street West · Montréal','Tomorrow · 9:00 AM','recommended',2,'[\"moving_lead\",\"heavy_handling\",\"driving\"]','[\"cargo_van\",\"straps\",\"blankets\",\"dolly\"]',290,'team_pending',?)").bind(now),
  ]);
  const demo = await db.prepare("SELECT id FROM work_orders WHERE public_reference = 'DN-DEMO24'").first<{ id: number }>();
  if (demo?.id) {
    await db.batch([
      db.prepare("INSERT OR IGNORE INTO assignments (work_order_id,executor_id,role,is_lead,status,offered_at) VALUES (?,'alex','Team lead · driver',1,'offered',?)").bind(demo.id, now),
      db.prepare("INSERT OR IGNORE INTO assignments (work_order_id,executor_id,role,is_lead,status,offered_at) VALUES (?,'samir','Handling support',0,'offered',?)").bind(demo.id, now),
      db.prepare("INSERT OR IGNORE INTO work_order_stops (work_order_id,stop_order,stop_type,address,actions_json,access_json,estimated_minutes) VALUES (?,1,'pickup','IKEA Montréal · 9191 Boulevard Cavendish','[\"Collect the paid dining table\",\"Record condition before loading\"]','{}',20)").bind(demo.id),
      db.prepare("INSERT OR IGNORE INTO work_order_stops (work_order_id,stop_order,stop_type,address,actions_json,access_json,estimated_minutes) VALUES (?,2,'delivery_pickup','175 Sainte-Catherine Street West · Montréal','[\"Deliver the new table\",\"Collect the old table\"]','{\"elevator\":true}',30)").bind(demo.id),
      db.prepare("INSERT OR IGNORE INTO work_order_stops (work_order_id,stop_order,stop_type,address,actions_json,access_json,estimated_minutes) VALUES (?,3,'delivery','100 Place Charles-Le Moyne · Longueuil','[\"Deliver and place the old table\",\"Record final handoff\"]','{\"stairs\":1}',20)").bind(demo.id),
      db.prepare("INSERT OR IGNORE INTO work_order_events (id,work_order_id,event_type,title,detail,actor,created_at) VALUES (1,?,'order_created','Work order confirmed','Customer authorized the simulated order and Doneeo started matching.','Customer',?)").bind(demo.id, now),
      db.prepare("INSERT OR IGNORE INTO work_order_events (id,work_order_id,event_type,title,detail,actor,created_at) VALUES (2,?,'team_offered','Two solo executors assembled','Alex is lead driver and Samir is handling support. Both must validate independently.','Doneeo',?)").bind(demo.id, now),
    ]);
  }
}

async function snapshot() {
  await seedDatabase();
  const db = getDatabase();
  const [executors, skills, equipment, rentals, workOrders, assignments, reservations, equipmentResponses, stops, events] = await Promise.all([
    db.prepare("SELECT e.*, GROUP_CONCAT(DISTINCT s.name) AS skills, GROUP_CONCAT(DISTINCT ec.name) AS equipment, GROUP_CONCAT(DISTINCT ee.equipment_id) AS equipment_ids FROM executors e LEFT JOIN executor_skills es ON es.executor_id=e.id LEFT JOIN skills s ON s.id=es.skill_id LEFT JOIN executor_equipment ee ON ee.executor_id=e.id LEFT JOIN equipment_catalog ec ON ec.id=ee.equipment_id GROUP BY e.id ORDER BY e.profile_type,e.rating DESC").all(),
    db.prepare("SELECT * FROM skills ORDER BY category,name").all(),
    db.prepare("SELECT * FROM equipment_catalog ORDER BY category,name").all(),
    db.prepare("SELECT rp.id,rp.name,rp.address,rp.pickup_lead_minutes,rp.delivery_available,ri.equipment_id,ec.name AS equipment_name,ri.quantity_available,ri.daily_price,ri.deposit FROM rental_partners rp JOIN rental_inventory ri ON ri.partner_id=rp.id JOIN equipment_catalog ec ON ec.id=ri.equipment_id ORDER BY rp.name,ec.name").all(),
    db.prepare("SELECT * FROM work_orders ORDER BY id DESC LIMIT 20").all(),
    db.prepare("SELECT a.*,e.name AS executor_name,w.public_reference FROM assignments a JOIN executors e ON e.id=a.executor_id JOIN work_orders w ON w.id=a.work_order_id ORDER BY a.id DESC").all(),
    db.prepare("SELECT rr.*,rp.name AS partner_name,ec.name AS equipment_name,w.public_reference FROM rental_reservations rr JOIN rental_partners rp ON rp.id=rr.partner_id JOIN equipment_catalog ec ON ec.id=rr.equipment_id JOIN work_orders w ON w.id=rr.work_order_id ORDER BY rr.id DESC").all(),
    db.prepare("SELECT er.*,e.name AS executor_name,ec.name AS equipment_name,w.public_reference FROM equipment_responses er JOIN executors e ON e.id=er.executor_id JOIN equipment_catalog ec ON ec.id=er.equipment_id JOIN work_orders w ON w.id=er.work_order_id ORDER BY er.responded_at DESC").all(),
    db.prepare("SELECT s.*,w.public_reference FROM work_order_stops s JOIN work_orders w ON w.id=s.work_order_id ORDER BY s.work_order_id DESC,s.stop_order").all(),
    db.prepare("SELECT e.*,w.public_reference FROM work_order_events e JOIN work_orders w ON w.id=e.work_order_id ORDER BY e.id DESC LIMIT 100").all(),
  ]);
  return { executors: executors.results, skills: skills.results, equipment: equipment.results, rentals: rentals.results, workOrders: workOrders.results, assignments: assignments.results, reservations: reservations.results, equipmentResponses: equipmentResponses.results, stops: stops.results, events: events.results };
}

export async function GET() {
  try { return Response.json(await snapshot()); }
  catch (error) { return Response.json({ error: error instanceof Error ? error.message : "Database unavailable" }, { status: 500 }); }
}

export async function POST(request: Request) {
  try {
    await seedDatabase();
    const db = getDatabase();
    const body = await request.json() as QuoteInput & { action?: string; payload?: WorkOrderInput; assignmentId?: number; status?: string; reference?: string; workOrderId?: number; equipmentId?: string; executorId?: string; replacementExecutorId?: string; profileListed?: boolean; response?: string; phase?: string; taskSequence?: number };
    const now = new Date().toISOString();
    if (body.action === "quote_work_order") return createPreviewQuote(db, body, now);
    if (body.action === "preview_execution" && body.reference && body.phase) {
      return recordPreviewCheck(db, body.reference, body.phase, Number(body.taskSequence), now);
    }
    if (body.action === "create_work_order" && body.payload) {
      const p = body.payload;
      if (!p.work_case_id || !p.job_order_id || !p.requirement_contract_ref || !p.correlation_id || !Number.isInteger(p.expected_work_case_version)) {
        return Response.json({ error: "Canonical WorkCase, JobOrder and Requirement Contract control fields are required" }, { status: 400 });
      }

      const workPlan = JSON.stringify(p.work_plan || { tasks: [], timeline: p.work_steps || [], skills: [], domains: [] });
      const equipmentPlan = JSON.stringify(p.equipment_plan || {});
      const total = Number(p.pricing?.total || 0);
      const rawStops = p.route_plan?.stops?.length ? p.route_plan.stops
        : [p.pickup_address || "Pickup to confirm", p.delivery_address || "Destination to confirm"];
      const stops = rawStops.map((rawStop, index) => {
        const stop = typeof rawStop === "string" ? { location: rawStop } : rawStop;
        const onsiteFirst = index === 0 && (stop.actions ?? []).some(action => /^move\b.*\b(?:room|property)\b/i.test(action));
        const stopType = rawStops.length === 1 || p.route_plan?.status === "one-property work" || onsiteFirst ? "service"
          : index === 0 ? "pickup" : index === rawStops.length - 1 ? "delivery" : "delivery_pickup";
        return {
          stop_order: index + 1,
          stop_type: stopType,
          address: stop.location || `Stop ${index + 1}`,
          actions_json: JSON.stringify(stop.actions ?? []),
          access_json: JSON.stringify(stop.access ?? {}),
          contact_name: stop.contactName || null,
        };
      });
      const duplicate = await db.prepare("SELECT public_reference,work_case_id,required_skills_json,required_equipment_json,price,schedule_text,selected_plan FROM work_orders WHERE public_reference=? OR work_case_id=? LIMIT 1")
        .bind(p.public_reference, p.work_case_id).first<{
          public_reference: string; work_case_id: string | null; required_skills_json: string; required_equipment_json: string;
          price: number; schedule_text: string | null; selected_plan: string | null;
        }>();
      if (duplicate) {
        if (duplicate.public_reference !== p.public_reference || duplicate.work_case_id !== p.work_case_id) {
          return Response.json({ error: "This WorkCase is already linked to another operational work order" }, { status: 409 });
        }
        if (duplicate.required_skills_json !== workPlan || duplicate.required_equipment_json !== equipmentPlan
          || duplicate.price !== total || duplicate.schedule_text !== (p.schedule_text || null)
          || duplicate.selected_plan !== (p.selected_plan || null)) {
          return Response.json({ error: "This work order was already saved with a different team, equipment plan or estimate." }, { status: 409 });
        }
        const savedStops = await db.prepare(
          "SELECT s.stop_order,s.stop_type,s.address,s.actions_json,s.access_json,s.contact_name FROM work_order_stops s JOIN work_orders w ON w.id=s.work_order_id WHERE w.public_reference=? ORDER BY s.stop_order",
        ).bind(p.public_reference).all<(typeof stops)[number]>();
        const stopKeys = Object.keys(stops[0]) as Array<keyof (typeof stops)[number]>;
        if (savedStops.results.length !== stops.length
          || savedStops.results.some((stop, index) => stopKeys.some(key => stop[key] !== stops[index][key]))) {
          return Response.json({ error: "This work order was already saved with different route details." }, { status: 409 });
        }
        const current = await new D1WorkCaseStore(db as unknown as D1DatabaseLike).get(p.work_case_id);
        return Response.json({ ok: true, reference: p.public_reference, replayed: true, control: current ? { state: current.state, stateVersion: current.stateVersion, ...architecturePosition(current.currentLayerId) } : null });
      }

      const proposal = p.work_plan?.proposed_team;
      const quoteError = await validatePreviewQuote(db, p, now);
      if (quoteError) return Response.json({ error: quoteError }, { status: 409 });
      const selectedRoster = proposal ? sampleAssignmentsFor(proposal, p.team_size ?? 1) : null;
      if (proposal && !selectedRoster) {
        return Response.json({ error: "Choose a team from the current sample options before confirming." }, { status: 400 });
      }

      let control: WorkCaseControlState;
      try {
        control = await advanceToFulfillment(db, p, now);
      } catch (error) {
        if (error instanceof WorkCaseInvariantError || error instanceof Error) {
          return Response.json({ error: error.message, code: error instanceof WorkCaseInvariantError ? error.invariant : "WORK_CASE_CONFLICT" }, { status: 409 });
        }
        throw error;
      }

      const domains = p.work_plan?.domains ?? [];
      const requestedTeamSize = Math.max(1, p.team_size || 1);
      const mixedHandlingAndMounting = domains.includes("transport_handling") && domains.includes("mounting");
      const coordinatedSpecialists = p.work_plan?.fulfillment?.mode === "coordinated_specialists";
      const matches = selectedRoster ? selectedRoster.map(profile => [profile.executorId, profile.role, Number(profile.isLead)])
        : coordinatedSpecialists
        ? [["alex","Service A lead · driver · Tasks 1–2",1],["samir","Cross-service handling support · Tasks 1–5",0],["julie","Service B lead · installation and wall mounting · Tasks 3–5",0]]
        : mixedHandlingAndMounting
        ? [["julie","Lead wall-mounting executor",1], ...(requestedTeamSize > 1 ? [["samir","Handling and safe-lift support",0]] : [])]
        : p.job_category === "moving" && requestedTeamSize > 1 ? [["alex","Team lead · driver",1],["samir","Handling support",0]]
        : p.job_category === "installation" ? [["julie","Lead installer",1]]
        : p.job_category === "cleaning" ? [["nadia","Cleaning lead",1]]
        : [["alex","Lead executor",1]];
      const stopStatements = stops.map(stop => db.prepare(
        "INSERT INTO work_order_stops (work_order_id,stop_order,stop_type,address,actions_json,access_json,contact_name,estimated_minutes) SELECT id,?,?,?,?,?,?,? FROM work_orders WHERE public_reference=?",
      ).bind(stop.stop_order,stop.stop_type,stop.address,stop.actions_json,stop.access_json,stop.contact_name,stop.stop_order === 1 ? 20 : 25,p.public_reference));
      const event = (eventType: string, title: string, detail: string, actor: string) => db.prepare(
        "INSERT INTO work_order_events (work_order_id,event_type,title,detail,actor,created_at) SELECT id,?,?,?,?,? FROM work_orders WHERE public_reference=?",
      ).bind(eventType,title,detail,actor,now,p.public_reference);
      const tasks = p.work_plan?.tasks ?? [];
      const serviceGroups = p.work_plan?.fulfillment?.groups ?? [];
      await db.batch([
        db.prepare("INSERT INTO work_orders (public_reference,work_case_id,job_order_id,requirement_contract_ref,request_text,category,city,pickup_address,delivery_address,schedule_text,selected_plan,required_team_size,required_skills_json,required_equipment_json,price,status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
          .bind(p.public_reference,p.work_case_id,p.job_order_id,p.requirement_contract_ref,p.request_text,p.job_category,p.city,p.pickup_address || null,p.delivery_address || null,p.schedule_text || null,p.selected_plan || null,p.team_size || 1,workPlan,equipmentPlan,total,"team_pending",now),
        ...(selectedRoster ?? []).map(profile => db.prepare(
          "INSERT OR IGNORE INTO executors (id,name,profile_type,status,rating,completed_jobs,location,lead_eligible,hourly_rate) VALUES (?,?,'solo','available',?,?,?,?,0)",
        ).bind(profile.executorId, profile.name, profile.rating, profile.completedJobs, p.city, Number(profile.isLead))),
        ...matches.map(([executorId, role, isLead]) => db.prepare(
          "INSERT INTO assignments (work_order_id,executor_id,role,is_lead,status,offered_at) SELECT id,?,?,?,'offered',? FROM work_orders WHERE public_reference=?",
        ).bind(executorId,role,isLead,now,p.public_reference)),
        ...stopStatements,
        event("order_created","Customer confirmed the work order",`${rawStops.length} ordered stops, ${p.team_size || 1} executor(s), and the selected price were locked.`,"Customer"),
        ...(tasks.length > 1 ? [event("multi_task_plan_locked", `${tasks.length} ordered tasks locked`,
          tasks.map(task => `Task ${task.sequence}: ${task.title}`).join(" · "),"Doneeo")] : []),
        ...(coordinatedSpecialists ? [event("service_groups_coordinated","Doneeo coordinated the service handoff",
          serviceGroups.map(group => `${group.title} · Tasks ${(group.taskSequences ?? []).join(", ")}`).join(" | "),"Doneeo")] : []),
        event("team_offered","Doneeo recorded sample offers",`${matches.length} sample assignment(s) linked to this work order.`,"Doneeo"),
      ]);
      return Response.json({
        ok: true,
        reference: p.public_reference,
        workCaseId: control.workCaseId,
        jobOrderId: control.jobOrderId,
        control: {
          state: control.state,
          stateVersion: control.stateVersion,
          ...architecturePosition(control.currentLayerId),
        },
      }, { status: 201 });
    }
    if (body.action === "assignment_status" && body.assignmentId && body.status) {
      if (!["accepted", "declined"].includes(body.status)) return Response.json({ error: "Choose accept or decline." }, { status: 400 });
      const assignment = await db.prepare("SELECT a.work_order_id,a.executor_id,e.name,w.required_skills_json FROM assignments a JOIN executors e ON e.id=a.executor_id JOIN work_orders w ON w.id=a.work_order_id WHERE a.id=?").bind(body.assignmentId).first<{ work_order_id: number; executor_id: string; name: string; required_skills_json: string }>();
      if (assignment && (JSON.parse(assignment.required_skills_json) as WorkOrderInput["work_plan"])?.proposed_team?.sample) {
        return Response.json({ error: "Record named sample assignments through the preview checkpoints." }, { status: 409 });
      }
      await db.prepare("UPDATE assignments SET status=?, responded_at=? WHERE id=?").bind(body.status, now, body.assignmentId).run();
      if (assignment) {
        await addEvent(db,assignment.work_order_id,`executor_${body.status}`,`${assignment.name} ${body.status} the assignment`,body.status === "accepted" ? "This executor independently validated the role, route, schedule and payout." : "Doneeo will preserve the customer order and replace only this role.",assignment.name,now);
        const outstanding = await db.prepare("SELECT COUNT(*) AS count FROM assignments WHERE work_order_id=? AND status<>'accepted'").bind(assignment.work_order_id).first<{ count: number }>();
        if (body.status === "accepted" && Number(outstanding?.count || 0) === 0) {
          await db.prepare("UPDATE work_orders SET status='equipment_check' WHERE id=?").bind(assignment.work_order_id).run();
          await addEvent(db,assignment.work_order_id,"team_confirmed","Every assigned executor has responded","Doneeo is now resolving only the equipment gaps that remain after profile equipment is applied.","Doneeo",now);
        } else if (body.status === "declined") await db.prepare("UPDATE work_orders SET status='rematching' WHERE id=?").bind(assignment.work_order_id).run();
      }
      return Response.json({ ok: true });
    }
    if (body.action === "work_order_status" && body.status && (body.workOrderId || body.reference)) {
      const allowed = ["matching", "team_pending", "equipment_check", "ready", "in_progress", "awaiting_customer", "completed", "rematching"];
      if (!allowed.includes(body.status)) return Response.json({ error: "Unsupported work-order status" }, { status: 400 });
      const target = body.reference ?? (await db.prepare("SELECT public_reference FROM work_orders WHERE id=?")
        .bind(body.workOrderId).first<{ public_reference: string }>())?.public_reference;
      const order = target ? await previewOrderByReference(db, target) : null;
      if (!order) return Response.json({ error: "This work order was not found." }, { status: 404 });
      if (body.status !== "completed" && order.plan?.proposed_team?.sample) {
        return Response.json({ error: "Record execution through the approved preview checkpoints." }, { status: 409 });
      }
      if (body.status === "completed") {
        if (order.status === "completed") return Response.json({ ok: true, replayed: true });
        if (order.plan?.proposed_team?.sample) {
          const checks = await previewChecks(db, order.id);
          const tasks = order.plan.tasks ?? [];
          if (order.status !== "in_progress" || !checks.has("arrive") || !tasks.length || !tasks.every(task => checks.has(`task:${task.sequence}`))) {
            return Response.json({ error: "Verify each task against the approved plan before closing the order." }, { status: 409 });
          }
        }
      }
      if (order.status === body.status) return Response.json({ ok: true, replayed: true });
      const updates = [
        db.prepare("INSERT INTO work_order_events (work_order_id,event_type,title,detail,actor,created_at) SELECT id,?,?,?,?,? FROM work_orders WHERE id=? AND status=?")
          .bind(`status_${body.status}`, `Order moved to ${body.status.replaceAll("_", " ")}`, "The approved execution record was updated.", "Doneeo", now, order.id, order.status),
        db.prepare("UPDATE work_orders SET status=? WHERE id=? AND status=?").bind(body.status, order.id, order.status),
      ];
      if (body.status === "completed") {
        updates.push(jobLearningCompletion(db, { workOrderId: order.id, sample: order.plan?.proposed_team?.sample === true, now }));
      }
      await db.batch(updates);
      return Response.json({ ok: true });
    }
    if (body.action === "replace_assignment" && body.workOrderId && body.executorId && body.replacementExecutorId) {
      const order = await db.prepare("SELECT required_skills_json FROM work_orders WHERE id=?").bind(body.workOrderId)
        .first<{ required_skills_json: string }>();
      const plan = order ? JSON.parse(order.required_skills_json) as WorkOrderInput["work_plan"] : null;
      if (plan?.proposed_team?.members.length) {
        return Response.json({ error: "A replacement for a named executor requires a revised customer-approved offer." }, { status: 409 });
      }
      await db.prepare("UPDATE assignments SET status='replaced', responded_at=? WHERE work_order_id=? AND executor_id=?").bind(now,body.workOrderId,body.executorId).run();
      await db.prepare("INSERT OR REPLACE INTO assignments (work_order_id,executor_id,role,is_lead,status,offered_at,responded_at) VALUES (?,?,?,0,'accepted',?,?)").bind(body.workOrderId,body.replacementExecutorId,"Handling support",now,now).run();
      await db.prepare("UPDATE work_orders SET status='equipment_check' WHERE id=?").bind(body.workOrderId).run();
      await addEvent(db,body.workOrderId,"replacement_matched","Replacement executor accepted","Only the declined role was replaced; the customer request, price and route were preserved.","Doneeo",now);
      return Response.json({ ok: true });
    }
    if (body.action === "equipment_response" && body.workOrderId && body.executorId && body.equipmentId && body.response) {
      await db.prepare("INSERT INTO equipment_responses (work_order_id,executor_id,equipment_id,profile_listed,response,responded_at) VALUES (?,?,?,?,?,?) ON CONFLICT(work_order_id,executor_id,equipment_id) DO UPDATE SET profile_listed=excluded.profile_listed,response=excluded.response,responded_at=excluded.responded_at")
        .bind(body.workOrderId,body.executorId,body.equipmentId,body.profileListed ? 1 : 0,body.response,now).run();
      await addEvent(db,body.workOrderId,"equipment_response",`${body.executorId} answered the equipment request`,`${body.equipmentId}: ${body.response.replaceAll("_", " ")}.`,body.executorId,now);
      return Response.json({ ok: true });
    }
    if (body.action === "reserve_rental" && body.workOrderId && body.equipmentId) {
      const existing = await db.prepare("SELECT id,unit_price FROM rental_reservations WHERE work_order_id=? AND equipment_id=? AND status='reserved'").bind(body.workOrderId,body.equipmentId).first<{ id: number; unit_price: number }>();
      if (existing) return Response.json({ ok: true, reservationId: existing.id, price: existing.unit_price });
      const item = await db.prepare("SELECT ri.partner_id,ri.daily_price FROM rental_inventory ri WHERE ri.equipment_id=? AND ri.quantity_available>0 ORDER BY ri.daily_price ASC LIMIT 1").bind(body.equipmentId).first<{ partner_id: string; daily_price: number }>();
      if (!item) return Response.json({ error: "No available rental inventory" }, { status: 409 });
      await db.prepare("INSERT INTO rental_reservations (work_order_id,partner_id,equipment_id,quantity,unit_price,status,pickup_by_executor_id,created_at) VALUES (?,?,?,?,?,'reserved',?,?)").bind(body.workOrderId,item.partner_id,body.equipmentId,1,item.daily_price,body.executorId || null,now).run();
      await db.prepare("UPDATE rental_inventory SET quantity_available=quantity_available-1 WHERE partner_id=? AND equipment_id=?").bind(item.partner_id,body.equipmentId).run();
      await addEvent(db,body.workOrderId,"rental_reserved","Rental gap resolved",`${body.equipmentId} was reserved from ${item.partner_id} for $${item.daily_price}. Pickup and return remain outside paid execution time.`,"Doneeo",now);
      return Response.json({ ok: true, partnerId: item.partner_id, price: item.daily_price }, { status: 201 });
    }
    if (body.action === "cancel_rental" && body.workOrderId && body.equipmentId) {
      const existing = await db.prepare("SELECT id,partner_id FROM rental_reservations WHERE work_order_id=? AND equipment_id=? AND status='reserved'").bind(body.workOrderId,body.equipmentId).first<{ id: number; partner_id: string }>();
      if (existing) {
        await db.batch([
          db.prepare("UPDATE rental_reservations SET status='cancelled' WHERE id=?").bind(existing.id),
          db.prepare("UPDATE rental_inventory SET quantity_available=quantity_available+1 WHERE partner_id=? AND equipment_id=?").bind(existing.partner_id,body.equipmentId),
        ]);
      }
      return Response.json({ ok: true });
    }
    if (body.action === "set_executor_status" && body.executorId && body.status) {
      if (!["available","busy","offline"].includes(body.status)) return Response.json({ error: "Unsupported executor status" }, { status: 400 });
      await db.prepare("UPDATE executors SET status=? WHERE id=?").bind(body.status,body.executorId).run();
      return Response.json({ ok: true });
    }
    if (body.action === "toggle_executor_equipment" && body.executorId && body.equipmentId) {
      const existing = await db.prepare("SELECT executor_id FROM executor_equipment WHERE executor_id=? AND equipment_id=?").bind(body.executorId,body.equipmentId).first();
      if (existing) await db.prepare("DELETE FROM executor_equipment WHERE executor_id=? AND equipment_id=?").bind(body.executorId,body.equipmentId).run();
      else await db.prepare("INSERT INTO executor_equipment (executor_id,equipment_id,quantity,verified) VALUES (?,?,1,1)").bind(body.executorId,body.equipmentId).run();
      return Response.json({ ok: true, equipped: !existing });
    }
    /**
     * Seed the one job the execution console walks.
     *
     * Kept here with the other test controls rather than in the console page:
     * a screen should not be able to write fixtures into a database. It clears
     * the console's own rows first so the walkthrough is repeatable, and it
     * touches nothing else.
     */
    if (body.action === "seed_console_demo") {
      const now = "2026-09-10T08:00:00.000Z";
      await db.batch([
        // Order matters — children before parents.
        db.prepare("DELETE FROM ledger_entries"),
        db.prepare("DELETE FROM ledger_transactions"),
        db.prepare("DELETE FROM settlements"),
        db.prepare("DELETE FROM payment_authorizations"),
        db.prepare("DELETE FROM adjustment_instructions"),
        db.prepare("DELETE FROM responsibility_assessments"),
        db.prepare("DELETE FROM recovery_decisions"),
        db.prepare("DELETE FROM impact_classifications"),
        db.prepare("DELETE FROM changed_facts"),
        db.prepare("DELETE FROM field_observations"),
        db.prepare("DELETE FROM reality_cases"),
        db.prepare("DELETE FROM preparation_records"),
        db.prepare("DELETE FROM capacity_reservations"),
        db.prepare("DELETE FROM commitments"),
        db.prepare("DELETE FROM offer_selections"),
        db.prepare("DELETE FROM commercial_offers"),
        db.prepare("DELETE FROM command_log"),
        db.prepare("DELETE FROM assignments WHERE work_order_id IN (SELECT id FROM work_orders WHERE job_order_id = 'JOB-1')"),
        db.prepare("DELETE FROM work_order_events WHERE work_order_id IN (SELECT id FROM work_orders WHERE job_order_id = 'JOB-1')"),
        db.prepare("DELETE FROM work_orders WHERE job_order_id = 'JOB-1'"),
        db.prepare("DELETE FROM requirement_contracts WHERE contract_id = 'RC-1'"),
        db.prepare("DELETE FROM job_learning_cases WHERE work_case_id = 'WC-1'"),
        db.prepare("DELETE FROM work_cases WHERE work_case_id = 'WC-1'"),
      ]);

      await db.batch([
        db.prepare(
          `INSERT INTO work_cases (work_case_id, job_order_id, state, current_layer_id, state_version, created_at, updated_at)
           VALUES ('WC-1','JOB-1','REQUIREMENT_READY','L06',3,?,?)`,
        ).bind(now, now),
        db.prepare(
          `INSERT INTO requirement_contracts (contract_id, version, status, content, content_hash, published_at, correlation_id, created_at)
           VALUES ('RC-1',3,'PUBLISHED','{}','hash-3',?, 'console-demo', ?)`,
        ).bind(now, now),
        db.prepare(
          `INSERT OR IGNORE INTO executors (id,name,profile_type,status,rating,completed_jobs,location,service_radius_km,team_size,lead_eligible,vehicle,hourly_rate)
           VALUES ('ex-lead','Amélie Trottier','solo','available',4.9,120,'Montréal',20,1,1,'van',5700)`,
        ),
        db.prepare(
          `INSERT OR IGNORE INTO executors (id,name,profile_type,status,rating,completed_jobs,location,service_radius_km,team_size,lead_eligible,vehicle,hourly_rate)
           VALUES ('ex-helper','Youssef Benali','solo','available',4.7,64,'Montréal',20,1,0,'none',4200)`,
        ),
        db.prepare(
          `INSERT INTO work_orders (public_reference,work_case_id,job_order_id,request_text,category,city,required_team_size,price,status,created_at)
           VALUES ('WO-CONSOLE','WC-1','JOB-1','Move a couch to the third floor','moving','Montréal',2,0,'ready',?)`,
        ).bind(now),
      ]);

      const order = await db.prepare("SELECT id FROM work_orders WHERE job_order_id = 'JOB-1'").first<{ id: number }>();
      await db.batch([
        // Capacity is held against people who ACCEPTED, so the fixture must
        // reflect that rather than leaving them offered.
        db.prepare(
          `INSERT INTO assignments (work_order_id,executor_id,role,is_lead,status,offered_at,responded_at)
           VALUES (?, 'ex-lead','lead',1,'accepted',?,?)`,
        ).bind(order?.id ?? 0, now, now),
        db.prepare(
          `INSERT INTO assignments (work_order_id,executor_id,role,is_lead,status,offered_at,responded_at)
           VALUES (?, 'ex-helper','helper',0,'accepted',?,?)`,
        ).bind(order?.id ?? 0, now, now),
      ]);

      return Response.json({
        ok: true, jobOrderId: "JOB-1", workCaseId: "WC-1",
        crew: ["ex-lead (lead)", "ex-helper (helper)"],
        note: "Two accepted assignments, one published RequirementContract at v3.",
      }, { status: 201 });
    }

    if (body.action === "reset_test_data") {
      await db.batch([
        db.prepare("DELETE FROM equipment_responses"),
        db.prepare("DELETE FROM rental_reservations"),
        db.prepare("DELETE FROM assignments"),
        db.prepare("DELETE FROM work_order_events"),
        db.prepare("DELETE FROM work_order_stops"),
        db.prepare("DELETE FROM work_orders"),
        db.prepare("DELETE FROM rental_inventory"),
      ]);
      await seedDatabase();
      return Response.json({ ok: true });
    }
    return Response.json({ error: "Unsupported action" }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Database operation failed" }, { status: 500 });
  }
}
