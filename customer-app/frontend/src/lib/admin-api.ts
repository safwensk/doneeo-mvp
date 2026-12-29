import { api } from './api';

export type Verification = 'draft' | 'pending' | 'needs_update' | 'verified';
export type Provider = {
  accountId: string;
  name: string;
  email: string;
  role: 'helper' | 'professional' | '';
  serviceArea: string;
  submitted: boolean;
  suspended: boolean;
  matchingReady: boolean;
  verificationStatus: Verification;
  pendingDocuments: number;
  activeJobs: number;
  completedJobs: number;
  travelRadiusKm: number | null;
  vehicleType: string;
};

export type ProviderProximityResult = {
  accountId: string;
  name: string;
  status: 'eligible' | 'outside_radius' | 'unavailable' | 'not_eligible' | 'address_missing' | 'route_unavailable';
  distanceKm: number | null;
  driveMinutes: number | null;
  serviceRadiusKm: number | null;
  message: string;
};

export type ProviderDetail = {
  summary: Provider;
  profile: {
    serviceArea: string;
    skills: string;
    equipment: string;
    timeZone: string;
    availability?: Array<{ day: string; start: string; end: string }>;
    qualifications?: { trade: string; region: string };
    setup?: {
      address?: { street: string; unit: string; city: string; region: string; postalCode: string; country: string } | null;
      radiusKm: number;
      workTypes?: Array<{ label: string; level: string }>;
      kit?: string[];
      vehicle?: { type: string; cargo: string } | null;
      driverLicensed?: boolean | null;
      about?: string;
      blockedDates?: string[];
    };
  };
  documents: Array<{ kind: string; status: string; note: string; revision: string; hasFile: boolean }>;
  jobs: Array<{ id: string; title: string; start: number; end: number; status: string; equipmentHold: boolean; demo: boolean }>;
  matchingNote: string;
};

export type QueueStatus = 'open' | 'needs_attention' | 'resolved';
export type WorkOrder = {
  workCaseId: string;
  reference: string | null;
  customerName: string;
  title: string;
  state: string;
  executionStatus: string;
  queueStatus: QueueStatus;
  schedule: string;
  updatedAt: string;
};

export type WorkOrderDetail = WorkOrder & {
  completedAt: string;
  deadline: string;
  estimatedMinutes: number | null;
  vehicle: string;
  teamSize: number | null;
  selectedTeam: string;
  sampleTeam: boolean;
  participation: string;
  stops: Array<{ location: string; actions: string[]; floor: string; elevator: boolean | null; vehicleAccess: string; contactName: string }>;
  tasks: Array<{ title: string; steps: string[]; qualification: string; minimumCrew: number | null; minutes: number | null; assignedRole: string; completionGate: string }>;
  timeline: Array<{ title: string; description: string; minutes: number | null; taskSequence: number | null; checkpoint: boolean }>;
  team: Array<{ name: string; role: string }>;
  services: Array<{ title: string; executors: string; tasks: string; arrival: string; departure: string; handoff: string }>;
  equipment: Array<{ id: string; name: string; source: string; status: string; quantity: number | null; cost: number | null; customerSupplied: boolean }>;
  charges: { currency: string; total: number; breakdown: string[] } | null;
  notes: Array<{ text: string; createdAt: string }>;
};

export type EquipmentFields = {
  name: string;
  category: string;
  source: 'owned' | 'rental';
  partner: string;
  quantity: number;
  dailyRateCents: number;
  notes: string;
  active: boolean;
};

export type Equipment = EquipmentFields & { id: string; updatedAt: string };
export type Activity = { id: string; action: string; targetType: string; targetLabel: string; detail: string; createdAt: string; actor: string };
export type Page<T> = { items: T[]; total: number; page: number; limit: number };

export type LearningStatus = 'pending' | 'approved' | 'rejected';
export const learningActions = ['pickup', 'delivery', 'move', 'mount', 'install', 'disconnect', 'assemble',
  'clean', 'organize', 'paint', 'garden', 'repair', 'inspect', 'dispose', 'remove', 'none'] as const;
export type LearningAction = typeof learningActions[number];
export type LearningExample = { text: string; action: LearningAction };
export type LearningTask = {
  domain: string | null;
  minimumCrew: number | null;
  sequence?: number | null;
  qualification?: string | null;
  recommendedCrew?: number | null;
  includesCustomerHelp?: boolean;
  handoffRequired?: boolean;
  phaseCount?: number;
  phaseActions?: string[];
  resources?: Array<{ kind: string | null; status: string | null }>;
  estimatedMinutes?: number | null;
};
export type LearningCase = {
  caseId: string;
  reviewStatus: LearningStatus;
  confirmedAt: string;
  completedAt: string | null;
  completionSource: string | null;
  features: {
    actions?: Array<{ action: string; itemIds: string[]; afterPrevious?: boolean }>;
    tasks?: LearningTask[];
    recurrence?: { recurring: boolean };
    aiAssisted?: boolean;
    modelVersion?: string | null;
    fulfillmentMode?: string | null;
  };
  examples?: LearningExample[];
};
export type LearningQueue = {
  cases: LearningCase[];
  counts: Record<LearningStatus, number>;
  approvedSheetExamples?: number;
  model: { version: string; trainingExamples: number };
  total: number;
  page: number;
  pageSize: number;
};
export type LearningModel = LearningQueue['model'];
export type LearningOverview = {
  funnel: { attempted: number; needsInformation: number; blocked: number; ready: number; confirmed: number };
  data: Record<LearningStatus, number> & {
    confirmedSheets: number;
    sheetTasks: number;
    approvedExamples: number;
    demoCompletions: number;
    recordedCompletions: number;
    templates: number;
    domains: Array<{ domain: string; count: number }>;
  };
  model: LearningModel;
};
export type PlanningAttempt = {
  caseId: string;
  updatedAt: string;
  stage: 'needs_information' | 'blocked' | 'ready' | 'confirmed';
  expected: Array<{ action: string; afterPrevious: boolean; itemIds: string[] }>;
  missing?: PlanningAttempt['expected'];
  planned: LearningTask[];
  issues: string[];
  questionIds: string[];
  details?: {
    architect: string | null;
    modelVersion: string | null;
    aiAssisted: boolean;
    risk: string | null;
    coverageAssessed: boolean;
    expectedCount: number;
    missingCount: number;
    incompleteTaskCount: number;
    requiredQuestionCount: number;
    answeredQuestionIds: string[];
    routeStopCount: number;
    scheduleProvided: boolean;
  };
};
type LearningPage<T> = { cases: T[]; total: number; page: number; pageSize: number };
export const jobSheetQualifications = ['general_helper', 'skilled_executor', 'licensed_professional',
  'regulated_care_provider', 'specialist_only'] as const;
export type JobSheetTask = {
  action: Exclude<LearningAction, 'none'>;
  description: string;
  questionKeys?: string[];
  completion?: string;
  equipment?: string[];
  minimumCrew?: number;
  qualification?: typeof jobSheetQualifications[number];
};
export const jobSheetWorkerTypes = ['helper', 'professional', 'specialist'] as const;
export const jobSheetEquipmentSources = ['customer', 'worker', 'rental', 'purchase'] as const;
export const jobSheetEquipmentApprovals = ['confirmed', 'to_verify', 'required', 'approved'] as const;
export const jobSheetStopTypes = ['pickup', 'service', 'dropoff', 'rental_pickup', 'rental_return', 'disposal'] as const;
export const jobSheetRecurrenceUnits = ['day', 'week', 'month'] as const;
export type JobSheetFollowUp = { question: string; answer: string | boolean; key?: string; task?: number; required?: boolean };
export type JobSheetAssignment = { type: typeof jobSheetWorkerTypes[number]; count: number; tasks: number[]; skill?: string };
export type JobSheetEquipment = {
  name: string; quantity?: number; source: typeof jobSheetEquipmentSources[number]; task?: number;
  approval?: typeof jobSheetEquipmentApprovals[number]; logistics?: string;
};
export type JobSheetStop = { label: string; type: typeof jobSheetStopTypes[number]; area?: string; access?: string; task?: number };
export type JobSheetStep = { task: number; instruction: string; after?: number[] };
export type JobSheetPlan = {
  summary?: string; durationMinutes?: number; steps: JobSheetStep[]; success?: string;
  recurrence?: { unit: typeof jobSheetRecurrenceUnits[number]; interval: number; visits?: number };
};
export type JobSheetDetails = {
  followUps?: JobSheetFollowUp[];
  matching?: { customerHelps?: boolean; rationale?: string; assignments: JobSheetAssignment[] };
  equipmentPlan?: JobSheetEquipment[];
  route?: JobSheetStop[];
  plan?: JobSheetPlan;
};
export type JobSheet = {
  id: string;
  title: string;
  request: string;
  confirmed?: boolean;
  tasks: JobSheetTask[];
} & JobSheetDetails;
export type JobSheets = { version: 1 | 2; jobs: JobSheet[] };
export type JobSheetImport = { imported: number; duplicates: number; conflicts: number; examples: number; patterns: number };
export type JobSheetSummary = { id: string; title: string; taskCount: number; importedAt: string; request?: string; tasks?: JobSheetTask[] } & JobSheetDetails;
type SimulationValue = string | number | boolean | string[] | null;
export type LearningSimulationCase = {
  id: string;
  expected: string[];
  actual: string[];
  missing: string[];
  unexpected: string[];
  ready: boolean;
  questionIds: string[];
  blockers: string[];
  durationMs: number;
  missingPlanSteps?: string[];
  phaseCount?: number;
  baselineActions?: string[];
  exact?: boolean;
  classifierUsed?: boolean;
  askedQuestionIds?: string[];
  answeredQuestionIds?: string[];
  unusedFollowUpKeys?: string[];
  invalidFollowUpKeys?: string[];
  rounds?: number;
  validation?: {
    checks: number; passed: number;
    differences: Array<{ field: string; expected: SimulationValue; actual: SimulationValue }>;
    unverified?: string[];
  };
  plan?: {
    qualification: string | null; minimumCrew: number | null; routeStage: 'not_required' | 'pending' | 'modeled';
    routeStopCount: number; routeTypes?: string[]; phaseIds: string[]; equipmentIds: string[]; fulfillment: string | null;
  };
};
export type LearningSimulationResult = {
  model: LearningModel;
  totals: {
    cases: number; exactActions: number; missingActions: number; unexpectedActions: number; ready: number;
    fullyModeled?: number; classifierUsed?: number;
    replayedAnswers?: number; validationChecks?: number; passedChecks?: number; differences?: number;
  };
  baseline?: { kind: 'rules-only-action-extraction'; exactActions: number; missingActions: number; unexpectedActions: number };
  cases: LearningSimulationCase[];
};
type ReviewedLearningExample = LearningExample & {
  caseId: string;
  reviewStatus: 'approved';
  completionSource: string | null;
};

const base = '/api/admin';
const providerPath = (id: string) => `${base}/providers/${encodeURIComponent(id)}`;
const orderPath = (id: string) => `${base}/orders/${encodeURIComponent(id)}`;

export const adminApi = {
  providers: (query: URLSearchParams) => api<Page<Provider>>(`${base}/providers?${query}`),
  provider: (id: string) => api<ProviderDetail>(providerPath(id)),
  compareProviders: (data: { accountIds: string[]; jobAddress: string; startAt: string | null; endAt: string | null }) =>
    api<ProviderProximityResult[]>(`${base}/providers/compare-proximity`, data),
  matching: (id: string, suspended: boolean, reason: string) => api<ProviderDetail>(`${providerPath(id)}/matching`, { suspended, reason }),
  document: (id: string, kind: string) => `${providerPath(id)}/documents/${encodeURIComponent(kind)}`,
  review: (id: string, kind: string, revision: string, status: 'VERIFIED' | 'NEEDS_UPDATE', note: string) => api<ProviderDetail>(`${providerPath(id)}/documents/${encodeURIComponent(kind)}`, { revision, status, note }),
  orders: (query?: URLSearchParams) => api<WorkOrder[]>(`${base}/orders${query ? '?' + query : ''}`),
  order: (id: string) => api<WorkOrderDetail>(orderPath(id)),
  updateOrder: (id: string, queueStatus: QueueStatus, note: string) => api<WorkOrderDetail>(orderPath(id), { queueStatus, note }),
  equipment: (query: URLSearchParams) => api<Equipment[]>(`${base}/equipment?${query}`),
  equipmentCount: () => api<number>(`${base}/equipment/count`),
  saveEquipment: (id: string | undefined, data: EquipmentFields) => api<Equipment>(`${base}/equipment${id ? '/' + encodeURIComponent(id) : ''}`, data),
  activity: () => api<Activity[]>(`${base}/activity`),
  learningQueue: (status: LearningStatus, page: number) =>
    api<LearningQueue>(`${base}/learning`, { action: 'list', status, page }),
  learningOverview: () => api<LearningOverview>(`${base}/learning`, { action: 'overview' }),
  learningAttempts: (page: number, stage?: PlanningAttempt['stage']) =>
    api<LearningPage<PlanningAttempt>>(`${base}/learning`, { action: 'attempts', page, stage }),
  learningSheets: (page: number) =>
    api<LearningPage<JobSheetSummary>>(`${base}/learning`, { action: 'listSheets', page }),
  importLearningSheets: (document: JobSheets) =>
    api<JobSheetImport>(`${base}/learning`, { action: 'importSheets', document }),
  simulateLearning: (document?: JobSheets) =>
    api<LearningSimulationResult>(`${base}/learning`, { action: 'simulate', document }),
  reviewLearningCase: (caseId: string, decision: 'approved' | 'rejected', examples: LearningExample[]) =>
    api<{ ok: true }>(`${base}/learning`, { action: 'review', caseId, decision, examples }),
  reopenLearningCase: (caseId: string) =>
    api<{ ok: true }>(`${base}/learning`, { action: 'reopen', caseId }),
  backfillLearningCases: () =>
    api<{ imported: number; more: boolean }>(`${base}/learning`, { action: 'backfill' }),
  exportLearningExamples: (cursor?: string) =>
    api<{ examples: ReviewedLearningExample[]; nextCursor?: string }>(`${base}/learning`, { action: 'export', cursor }),
};
