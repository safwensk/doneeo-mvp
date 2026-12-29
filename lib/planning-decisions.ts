import type { Amendments } from "./intake-changes";
import { isUncertain } from "./intake-changes";
import { parseClockTime, type PlannerAnalysis, type PlannerQuestion } from "./planner";
import { requestedPlanOutcomes, tasksNeedingExecutionDetail, verifyPlanCoverage } from "./plan-scope";

type Value = string | boolean;
type Fact = {
  key: string; value?: Value; status: "missing" | "uncertain" | "confirmed" | "derived" | "superseded";
  task?: string; stop?: number; revision: number;
};
export type DependencyNode = {
  id: string; task: string; role: string; prerequisites: string[];
  resources: string[]; minutes: number; minimumCrew: number; completion: string; firstVisitOnly?: true;
};
type Slot = { id: string; start: number; end: number; latestStart?: number };
export type PlanningDecisions = {
  revision: number; amendments: Amendments; facts: Fact[]; history: Fact[];
  graph: DependencyNode[]; schedule: Slot[]; issues: string[];
  invalidated: string[]; next: "clarify" | "review" | "hold";
  trace: Array<{ rule: string; reason: string }>;
};

// Durations are minutes relative to the start. No shared worker or tool can be
// double-booked. A parallel scenario requires explicit, disjoint worker IDs.
export function scheduleTasks(nodes: DependencyNode[], assignments: Record<string, string[]> = {}, deadline?: number) {
  const slots = new Map<string, Slot>();
  const remaining = new Set(nodes);
  const resources = new Map<string, number>();
  const edges = new Map<string, Set<string>>();
  const previous = new Map<string, string>();
  if (new Set(nodes.map(n => n.id)).size !== nodes.length) throw new Error("Duplicate task identity");
  while (remaining.size) {
    const node = [...remaining].find(n => n.prerequisites.every(id => slots.has(id)));
    if (!node) throw new Error("Resolve the missing or circular task dependency before scheduling.");
    if (!Number.isFinite(node.minutes) || node.minutes < 0) throw new Error("Task duration is invalid");
    remaining.delete(node);
    const crew = assignments[node.id];
    const ids = [...new Set([...(crew?.length ? crew : ["unassigned"]).map(id => "worker:" + id),
      ...node.resources.map(id => "tool:" + id)])];
    const parents = new Set(node.prerequisites);
    for (const id of ids) {
      const prior = previous.get(id);
      if (prior) parents.add(prior);
    }
    edges.set(node.id, parents);
    const start = Math.max(0, ...[...parents].map(id => slots.get(id)!.end), ...ids.map(id => resources.get(id) ?? 0));
    const end = start + node.minutes;
    slots.set(node.id, { id: node.id, start, end });
    for (const id of ids) { resources.set(id, end); previous.set(id, node.id); }
  }
  if (deadline !== undefined) {
    const latest = new Map<string, number>();
    for (const slot of [...slots.values()].reverse()) {
      slot.latestStart = (latest.get(slot.id) ?? deadline) - (slot.end - slot.start);
      for (const parent of edges.get(slot.id)!) latest.set(parent, Math.min(latest.get(parent) ?? deadline, slot.latestStart));
    }
  }
  return [...slots.values()];
}

export type DutyWindow = { start: number; end: number };
export type DutyConstraints = {
  availability: Record<string, DutyWindow[]>;
  occupied: Record<string, DutyWindow[]>;
  inventory: Record<string, { available: boolean; quantity: number; compatible: boolean }>;
};

// Work minutes are relative to service start. The route and buffer remain in
// the customer estimate. Holds can only be shortened after a recorded handoff.
export function planDuties(graph: DependencyNode[], workers: Record<string, string[]>,
  constraints?: DutyConstraints, returnMinutes = 0, collector?: string) {
  const slots = scheduleTasks(graph, workers);
  const duties = new Map<string, { member: string; start: number; end: number; tasks: string[]; mustReturn: boolean }>();
  const issues = new Set<string>();
  for (const node of graph) {
    const assigned = new Set((workers[node.id] ?? []).filter(Boolean));
    if (assigned.size < node.minimumCrew) issues.add("Insufficient staff for " + node.task);
    const slot = slots.find(s => s.id === node.id)!;
    for (const member of assigned) {
      const duty = duties.get(member) ?? {member, start: slot.start, end: slot.end, tasks: [] as string[], mustReturn: false};
      duty.start = Math.min(duty.start, slot.start);
      duty.end = Math.max(duty.end, slot.end);
      duty.tasks.push(node.id);
      duties.set(member, duty);
    }
    if (constraints) for (const resource of node.resources) {
      const stock = constraints.inventory[resource];
      if (!stock?.available || !stock.compatible || !(stock.quantity >= 1)) issues.add("Verify supply of " + resource);
    }
  }
  if (returnMinutes > 0) {
    const duty = collector && duties.get(collector);
    if (!duty) issues.add("Assign the rental return to a crew member.");
    else {
      duty.mustReturn = true;
      duty.end = Math.max(...slots.map(s => s.end)) + returnMinutes;
    }
  }
  if (constraints) for (const {member,start,end} of duties.values()) {
    if (!constraints.availability[member]?.some(w => w.start <= start && w.end >= end) ||
        constraints.occupied[member]?.some(w => w.end > start && w.start < end)) {
      issues.add("Calendar conflict for " + member);
    }
  }
  return { slots, duties: [...duties.values()], issues: [...issues] };
}

export function dutyCanEnd(duty: ReturnType<typeof planDuties>["duties"][number], verified: Set<string>,
    handoff: boolean, returned: boolean) {
  return handoff && duty.tasks.every(id => verified.has(id)) && (!duty.mustReturn || returned);
}

function identifyScope(id: string, q?: Pick<PlannerQuestion,"taskBlockId">) {
  const n = id.match(/^(?:stop_|route_handoff_|sofa_)(\d+)_/);
  return { task: q?.taskBlockId, stop: n ? Number(n[1]) : /^pickup_/.test(id) ? 1 : /^delivery_/.test(id) ? 2 : undefined };
}

function dependencyGraph(a: PlannerAnalysis) {
  const work = a.intelligence!.workstreams;
  const phases = a.intelligence!.primitives;
  const owner = new Map(work.flatMap(t => t.phaseIds.map(id => [id, t.id] as const)));
  const explicitOrder = /\b(?:after|then|before|next|once|ensuite|après|puis|avant)\b/i.test(a.sourceText);
  return work.map((t, index): DependencyNode => {
    const needs = new Set<string>();
    const own = phases.filter(p => t.phaseIds.includes(p.id));
    for (const phase of own) for (const dep of phase.dependencies) {
      const id = owner.get(dep);
      if (id && id !== t.id) needs.add(id);
    }
    if (index && (explicitOrder || a.routeNodes.length || t.handoffRequired || work[index - 1].handoffRequired ||
      !own.every(p => p.parallelizable) || !phases.filter(p => work[index - 1].phaseIds.includes(p.id)).every(p => p.parallelizable))) {
      needs.add(work[index - 1].id);
    }
    const evidence = own.some(p => p.workAction === "pickup") ? "Confirm item, condition and release at pickup."
      : own.some(p => p.workAction === "delivery") ? "Confirm delivery location, placement and condition with the recipient."
      : own.some(p => p.workAction === "installation") ? "Verify the installed item and record the agreed functional check."
      : "Verify the requested result with the customer.";
    return { id: t.id, task: t.title, role: t.assignedRole, resources: [...new Set(t.resourceIds)],
      ...(own.some(p => p.firstVisitOnly) ? { firstVisitOnly: true as const } : {}),
      prerequisites: [...needs], minimumCrew: t.minimumCrew, minutes: t.likelyMinutes,
      completion: t.completionGate ? (/^Confirm Task \d+/.test(t.completionGate) ? t.title + " — " + evidence : t.completionGate) : "" };
  });
}

// The ledger lives in the case's versioned analysis. Never use a customer's
// posted graph, approval state, role or inferred fact as an authorization.
export function recordDecisions(a: PlannerAnalysis, prior: PlannerAnalysis | null, answers: Record<string,Value>,
    amendments: Amendments, submitted: Record<string, Value>): PlannerAnalysis {
  if (!a.intelligence || !a.rulesGate) return a;
  const last = prior?.decisionState;
  const revision = (last?.revision ?? 0) + 1;
  const old = new Map(last?.facts.map(f => [f.key, f]));
  const questions = new Map([...(prior?.questions ?? []), ...(a.answeredQuestions ?? []), ...a.questions].map(q => [q.id,q]));
  const active = { ...a.extractedAnswers, ...answers };
  const keys = new Set([...Object.keys(active), ...a.questions.filter(q => q.required !== false).map(q => q.id)]);
  const history = [...(last?.history ?? [])];
  const changes = new Set<string>();
  const facts: Fact[] = [];
  for (const key of keys) {
    const previous = old.get(key);
    const scope = identifyScope(key, questions.get(key));
    if (a.twoLegRoute && a.routeNodes.length) {
      // The third saved address always denotes the final delivery. An extra
      // pickup shifts its position in the physical route, never its identity.
      if (key.startsWith("stop_3_")) scope.stop = a.routeNodes.length;
      if (key.startsWith("second_pickup_")) scope.stop = a.routeNodes.length - 1;
    }
    if (!scope.task && scope.stop) {
      const phases = a.intelligence.primitives.filter(p => p.locationIndex === scope.stop! - 1);
      const work = a.intelligence.workstreams.find(w => w.phaseIds.some(id => phases.some(p => p.id === id)));
      scope.task = a.taskBlocks?.find(b => work && b.workstreamIds.includes(work.id))?.id;
    }
    const value = active[key];
    const status: Fact["status"] = value === undefined
      ? isUncertain(submitted[key]) || previous?.status === "uncertain" ? "uncertain" : "missing"
      : Object.hasOwn(answers, key) ? isUncertain(value) ? "uncertain" : "confirmed" : "derived";
    const same = previous && previous.value === value && previous.status === status &&
      previous.stop === scope.stop && (!scope.task || previous.task === scope.task);
    if (!same) changes.add(key);
    facts.push(same ? previous : { key, status, value, ...scope, task: scope.task ?? previous?.task, revision });
  }
  for (const prev of old.values()) {
    if (!keys.has(prev.key) || changes.has(prev.key)) {
      if (prev.value !== undefined) history.push({ ...prev, status: "superseded" });
      changes.add(prev.key);
    }
  }
  const graph = dependencyGraph(a);
  const issues = new Set<string>();
  const invalid = new Set<string>();
  for (const n of graph) {
    const block = a.taskBlocks?.find(b => b.workstreamIds.includes(n.id));
    const priorNode = last?.graph.find(o => o.id === n.id);
    if (!n.role?.trim() || !n.completion.trim()) issues.add("Assign a responsible role and completion check to " + n.task);
    if (!priorNode || JSON.stringify(priorNode) !== JSON.stringify(n) || [...facts,...old.values()].some(f => changes.has(f.key) &&
      (!f.task || f.task === block?.id || /schedule|deadline|arrival/.test(f.key)))) invalid.add(n.id);
  }
  let schedule: Slot[] = [];
  const deadline = parseClockTime(a.scheduleWindow?.deadlineTime ?? "");
  const nonTask = a.intelligence.estimate.routeMinutes + a.intelligence.estimate.bufferMinutes + a.intelligence.estimate.accessMinutes;
  try {
    schedule = scheduleTasks(graph, {}, deadline == null || a.visitSchedule ? undefined : deadline - nonTask);
    for (const s of schedule) if (graph.find(n => n.id === s.id)?.prerequisites.some(p => invalid.has(p))) invalid.add(s.id);
  } catch (error) { issues.add((error as Error).message); }

  const missing = [...verifyPlanCoverage(a, a.intelligence.workstreams, a.intelligence.primitives), ...tasksNeedingExecutionDetail(a)];
  if (a.rulesGate.status === "cleared") {
    if (answers.lifting_support && !a.equipment.some(item => /lifting (?:aid|support)|furniture lift|support de levage/i.test(item.name))) {
      issues.add("Verify the requested lifting support and include its rental terms before matching.");
    }
    for (const task of missing) issues.add("Missing work: " + task);
    for (const addition of amendments.additions) {
      const absent = verifyPlanCoverage({ ...a, sourceText: addition }, a.intelligence.workstreams, a.intelligence.primitives);
      const grounded = requestedPlanOutcomes(addition).length > 0 || graph.some(node =>
        /\b(?:water|arroser)\b/i.test(addition) && /\b(?:water|arroser)\b/i.test(node.task)
        || /\b(?:feed|nourrir)\b/i.test(addition) && /\b(?:feed|nourrir)\b/i.test(node.task)
        || /\b(?:walk|promener)\b/i.test(addition) && /\b(?:walk|promener)\b/i.test(node.task));
      if (!grounded || absent.length || (/\b(?:boxes|boîtes)\b/i.test(addition) && !graph.some(n => /\b(?:boxes|boîtes)\b/i.test(n.task)))) {
        issues.add("Include the added work: " + addition);
      }
    }
  }
  const next = issues.size || a.rulesGate.status === "blocked" ? "hold" : a.questions.some(q => q.required !== false) ? "clarify" : "review";
  const trace = [
    { rule: "R001", reason: facts.filter(f => f.status === "confirmed").length + " confirmed facts retained" },
    { rule: "R034", reason: invalid.size + " affected steps recalculated" },
    { rule: "R039", reason: missing.length ? missing.join(" · ") : "Checked requested outcomes against work steps" },
    { rule: "R040", reason: graph.filter(n => n.completion).length + " completion checks" },
  ];
  const decisionState: PlanningDecisions = { revision, amendments, facts, history: history.slice(-120), graph, schedule,
    issues: [...issues], invalidated: [...invalid], next, trace };
  if (!issues.size) return { ...a, decisionState };
  const summary = [...issues].join(" · ");
  return { ...a, decisionState, planConfirmed: false,
    rulesGate: { ...a.rulesGate, status: "blocked", summary, issues: [...a.rulesGate.issues,
      { severity: "block", domain: "scope", code: "scope.unplanned_outcome", title: "Plan needs review", detail: summary }] },
    intelligence: { ...a.intelligence, estimate: { ...a.intelligence.estimate, ready: false }, unresolved: [...new Set([...a.intelligence.unresolved, summary])] },
    questions: a.questions.some(q => q.required !== false || q.id === "scope_details") ? a.questions
      : [...a.questions, { id: "scope_details", required: false, type: "text", label: "What detail would resolve this part of the plan?" }] };
}
