import type { PlanOption } from "../app/_domain/plan-types";
import { workspaceFetch as fetch } from "../../lib/workspace-api";

export type ProposedTeamSnapshot = {
  name: string;
  sample: true;
  members: PlanOption["teamFormation"];
  assignments: PlanOption["serviceAssignments"];
  comparison?: PlanOption["comparison"];
};

export function proposalForWorkOrder(option: PlanOption): ProposedTeamSnapshot {
  return {
    name: option.name,
    sample: true,
    members: option.teamFormation.map(({ name, role, rating }) => ({ name, role, rating })),
    assignments: option.serviceAssignments,
    comparison: option.comparison,
  };
}

export type WorkOrderPayload = {
  quote_id: string;
  public_reference: string;
  work_case_id: string;
  job_order_id: string;
  requirement_contract_ref: string;
  expected_work_case_version: number;
  correlation_id: string;
  source: "mvp";
  status: "draft";
  request_text: string;
  job_category: "moving" | "installation" | "cleaning" | "elder_support" | "general";
  city: "Montréal";
  pickup_address: string;
  delivery_address: string;
  schedule_text: string;
  access_floor: string;
  has_elevator: boolean;
  customer_has_straps: boolean;
  selected_plan: "budget" | "recommended" | "complete";
  team_size: number;
  vehicle_type: string;
  estimated_duration_min: number;
  route_plan: Record<string, unknown>;
  equipment_plan: Record<string, unknown>;
  pricing: Record<string, unknown>;
  work_steps: string[];
  work_plan: {
    tasks: Array<{ sequence: number; title: string; domain: string; qualification: string; resourceIds: string[]; minimumCrew: number; recommendedCrew: number; likelyMinutes: number; rangeLow: number; rangeHigh: number; completionGate: string; serviceGroup: "transport" | "in_home" | "shared"; assignedRole: string; handoffRequired: boolean }>;
    timeline: Array<{ sequence: number; taskSequence: number | null; title: string; description: string; minutes: number; lowMinutes: number; highMinutes: number; qualification: string; isGate: boolean }>;
    skills: string[];
    domains: string[];
    proposed_team: ProposedTeamSnapshot;
    customer_participation?: string;
    fulfillment: {
      mode: "single_team" | "coordinated_specialists";
      singleCustomerOrder: true;
      rationale: string;
      groups: Array<{ id: string; title: string; executorRole: string; taskSequences: number[]; vehicleRequired: boolean; handoffAfterTask: number | null }>;
    };
  };
};

export type WorkOrderQuote = {
  catalogueCheck?: { status: string; optionCount: number; requiresApproval?: boolean };
  id: string;
  validUntil: string;
  option: PlanOption;
  protectionCost: number;
  total: number;
  estimatedMinutes: number;
};

export async function requestWorkOrderQuote(input: Record<string, unknown>): Promise<WorkOrderQuote> {
  const response = await fetch("/api/operations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "quote_work_order", ...input }),
  });
  const result = await response.json().catch(() => ({})) as WorkOrderQuote & { error?: string };
  if (!response.ok || !result.id || !result.option) throw new Error(result.error || "Doneeo couldn't update this estimate.");
  return result;
}

export async function recordPreviewExecution(reference: string, phase: "accept" | "decline" | "preflight" | "dispatch" | "arrive" | "verify_task", taskSequence?: number) {
  const response = await fetch("/api/operations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "preview_execution", reference, phase, taskSequence }),
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(result.error || "Doneeo couldn't record this preview checkpoint.");
  }
}

const checkoutReferences = new Map<string, string>();

export function createWorkOrderReference(workCaseId: string) {
  const key = `doneeo.checkoutReference.${workCaseId}`;
  const previous = checkoutReferences.get(key);
  if (previous) return previous;
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`.replace(/[^a-z0-9]/gi, "").slice(-8).toUpperCase();
  let reference = `DN-${suffix.padStart(8, "0")}`;
  try {
    const saved = window.sessionStorage.getItem(key);
    if (saved) reference = saved;
    else window.sessionStorage.setItem(key, reference);
  } catch {
    // Keep retries stable within the page if browser storage is unavailable.
  }
  checkoutReferences.set(key, reference);
  return reference;
}

export type SavedWorkOrder = {
  ok: true;
  reference: string;
  workCaseId?: string;
  jobOrderId?: string;
  control?: {
    state: string;
    stateVersion: number;
    currentLayerId: string;
  } | null;
};

export async function saveWorkOrder(payload: WorkOrderPayload): Promise<SavedWorkOrder> {
  const response = await fetch("/api/operations", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action: "create_work_order", payload }),
  });

  if (!response.ok) {
    const problem = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(problem.error || "We couldn't save this work order. Please try again.");
  }
  return response.json() as Promise<SavedWorkOrder>;
}
