import { isPlanQuestionKey } from "./plan-template";
import { taskActionLabels, type TaskActionLabel } from "./task-action-features";

type SheetAction = Exclude<TaskActionLabel, "none">;
const qualifications = ["general_helper", "skilled_executor", "licensed_professional", "regulated_care_provider", "specialist_only"] as const;
const workerTypes = ["helper", "professional", "specialist"] as const;
const equipmentSources = ["customer", "worker", "rental", "purchase"] as const;
const approvals = ["confirmed", "to_verify", "required", "approved"] as const;
const stopTypes = ["pickup", "service", "dropoff", "rental_pickup", "rental_return", "disposal"] as const;
const recurrenceUnits = ["day", "week", "month"] as const;
const obviousIdentifier = /(?:https?:\/\/|www\.|\b[^\s@]+@[^\s@]+\.[\p{L}]{2,}\b|\b[A-Z]\d[A-Z]\s?\d[A-Z]\d\b|(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}\b|\b\d{1,6}\s+(?:(?:rue|avenue|boulevard|street|road|chemin)\s+|(?:[\p{L}-]+\s+){1,4}(?:street|road|avenue|boulevard|drive)\b)|\b(?:code d['’]acc[eè]s|(?:door|entry|gate|access) code)\s*[:#-]?\s*\d+)/iu;

export const learningSheetLimit = 100;
export const learningSheetMaxBytes = 256 * 1024;

export type LearningJobSheetTask = {
  action: SheetAction;
  description: string;
  questionKeys: string[];
  qualification?: typeof qualifications[number];
  minimumCrew?: number;
  completion?: string;
  equipment?: string[];
};

export type LearningJobSheetTeaching = {
  followUps?: Array<{ question: string; answer: string | boolean; key?: string; task?: number; required?: boolean }>;
  matching?: {
    customerHelps?: boolean;
    rationale?: string;
    assignments: Array<{ type: typeof workerTypes[number]; count: number; tasks: number[]; skill?: string }>;
  };
  equipmentPlan?: Array<{
    name: string; quantity?: number; source: typeof equipmentSources[number]; task?: number;
    approval?: typeof approvals[number]; logistics?: string;
  }>;
  route?: Array<{ label: string; type: typeof stopTypes[number]; area?: string; access?: string; task?: number }>;
  plan?: {
    summary?: string;
    durationMinutes?: number;
    steps: Array<{ task: number; instruction: string; after?: number[] }>;
    success?: string;
    recurrence?: { unit: typeof recurrenceUnits[number]; interval: number; visits?: number };
  };
};

export type LearningJobSheet = {
  id: string;
  title: string;
  request: string;
  confirmed: boolean;
  tasks: LearningJobSheetTask[];
} & LearningJobSheetTeaching;

export class JobSheetInputError extends Error {}

export function isAnonymizedLearningText(value: string): boolean {
  return !obviousIdentifier.test(value);
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown, label: string, minimum: number, maximum: number) {
  const normalized = typeof value === "string" ? value.normalize("NFC").trim().replace(/\s+/g, " ") : "";
  if (normalized.length < minimum || normalized.length > maximum || !isAnonymizedLearningText(normalized)) {
    throw new JobSheetInputError(label + " must be anonymized text of " + minimum + " to " + maximum + " characters.");
  }
  return normalized;
}

function choice<T extends string>(value: unknown, values: readonly T[], label: string): T {
  const result = values.find(item => item === value);
  if (!result) throw new JobSheetInputError(label + " has an unsupported value.");
  return result;
}

function wholeNumber(value: unknown, label: string, maximum: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new JobSheetInputError(label + " must be a whole number between 1 and " + maximum + ".");
  }
  return value;
}

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new JobSheetInputError(label + " must be true or false.");
  return value;
}

function entries<T>(value: unknown, label: string, minimum: number, maximum: number, read: (item: unknown, label: string, index: number) => T): T[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum) {
    throw new JobSheetInputError(label + " must contain " + minimum + " to " + maximum + " entries.");
  }
  return value.map((item, index) => read(item, label + " " + (index + 1), index));
}

function readTeaching(row: Record<string, unknown>, label: string, maxTask: number): LearningJobSheetTeaching {
  const teaching: LearningJobSheetTeaching = {};
  if (row.followUps !== undefined) teaching.followUps = entries(row.followUps, label + " follow-up", 0, 40, (raw, part) => {
    const item = object(raw);
    const key = item.key;
    if (key !== undefined && (typeof key !== "string" || !/^[a-z][a-z0-9_]{0,79}$/.test(key) || ["constructor", "prototype"].includes(key))) {
      throw new JobSheetInputError(part + " has an invalid planner question key.");
    }
    return {
      question: text(item.question, part + " question", 4, 300),
      answer: typeof item.answer === "boolean" ? item.answer : text(item.answer, part + " answer", 1, 500),
      ...(key === undefined ? {} : { key }),
      ...(item.task === undefined ? {} : { task: wholeNumber(item.task, part + " task", maxTask) }),
      ...(item.required === undefined ? {} : { required: boolean(item.required, part + " required flag") }),
    };
  });
  if (row.matching !== undefined) {
    const item = object(row.matching);
    teaching.matching = {
      ...(item.customerHelps === undefined ? {} : { customerHelps: boolean(item.customerHelps, label + " customer help") }),
      ...(item.rationale === undefined ? {} : { rationale: text(item.rationale, label + " matching rationale", 4, 500) }),
      assignments: entries(item.assignments, label + " assignment", 1, 20, (raw, part) => {
        const assignment = object(raw);
        return {
          type: choice(assignment.type, workerTypes, part + " worker type"),
          count: wholeNumber(assignment.count, part + " count", 20),
          tasks: [...new Set(entries(assignment.tasks, part + " task", 1, maxTask,
            (task, name) => wholeNumber(task, name, maxTask)))],
          ...(assignment.skill === undefined ? {} : { skill: text(assignment.skill, part + " skill", 2, 120) }),
        };
      }),
    };
  }
  if (row.equipmentPlan !== undefined) teaching.equipmentPlan = entries(row.equipmentPlan, label + " equipment item", 0, 30, (raw, part) => {
    const item = object(raw);
    return {
      name: text(item.name, part + " name", 2, 120), source: choice(item.source, equipmentSources, part + " source"),
      ...(item.quantity === undefined ? {} : { quantity: wholeNumber(item.quantity, part + " quantity", 100) }),
      ...(item.task === undefined ? {} : { task: wholeNumber(item.task, part + " task", maxTask) }),
      ...(item.approval === undefined ? {} : { approval: choice(item.approval, approvals, part + " approval") }),
      ...(item.logistics === undefined ? {} : { logistics: text(item.logistics, part + " logistics", 2, 500) }),
    };
  });
  if (row.route !== undefined) teaching.route = entries(row.route, label + " route stop", 0, 24, (raw, part) => {
    const item = object(raw);
    return {
      label: text(item.label, part + " label", 2, 120), type: choice(item.type, stopTypes, part + " type"),
      ...(item.area === undefined ? {} : { area: text(item.area, part + " area", 2, 100) }),
      ...(item.access === undefined ? {} : { access: text(item.access, part + " access", 2, 500) }),
      ...(item.task === undefined ? {} : { task: wholeNumber(item.task, part + " task", maxTask) }),
    };
  });
  if (row.plan !== undefined) {
    const item = object(row.plan);
    const recurrence = object(item.recurrence);
    teaching.plan = {
      ...(item.summary === undefined ? {} : { summary: text(item.summary, label + " plan summary", 4, 1000) }),
      ...(item.durationMinutes === undefined ? {} : { durationMinutes: wholeNumber(item.durationMinutes, label + " plan duration", 10_080) }),
      steps: entries(item.steps, label + " plan step", 1, 48, (raw, part, index) => {
        const step = object(raw);
        return {
          task: wholeNumber(step.task, part + " task", maxTask), instruction: text(step.instruction, part + " instruction", 4, 500),
          ...(step.after === undefined ? {} : { after: [...new Set(entries(step.after, part + " dependency",
            0, index, (previous, name) => wholeNumber(previous, name, index)))] }),
        };
      }),
      ...(item.success === undefined ? {} : { success: text(item.success, label + " success criteria", 4, 600) }),
      ...(item.recurrence === undefined ? {} : {
        recurrence: {
          unit: choice(recurrence.unit, recurrenceUnits, label + " recurrence unit"),
          interval: wholeNumber(recurrence.interval, label + " recurrence interval", 365),
          ...(recurrence.visits === undefined ? {} : { visits: wholeNumber(recurrence.visits, label + " visit count", 366) }),
        },
      }),
    };
  }
  return teaching;
}

function readTask(input: unknown, label: string): LearningJobSheetTask {
  const task = object(input);
  const action = taskActionLabels.find((value): value is SheetAction => value !== "none" && value === task.action);
  if (!action) throw new JobSheetInputError(label + " needs a supported action.");
  const keys = task.questionKeys ?? [];
  if (!Array.isArray(keys) || keys.length > 12 || !keys.every(isPlanQuestionKey)) {
    throw new JobSheetInputError(label + " has an unknown question key. Use Doneeo’s question keys or leave that list empty.");
  }
  const normalized: LearningJobSheetTask = {
    action, description: text(task.description, label + " description", 4, 300), questionKeys: [...new Set(keys)],
  };
  if (task.qualification !== undefined) {
    const qualification = qualifications.find(value => value === task.qualification);
    if (!qualification) throw new JobSheetInputError(label + " has an unknown qualification.");
    normalized.qualification = qualification;
  }
  if (task.minimumCrew !== undefined) {
    if (typeof task.minimumCrew !== "number" || !Number.isSafeInteger(task.minimumCrew) || task.minimumCrew < 1 || task.minimumCrew > 20) {
      throw new JobSheetInputError(label + " minimum crew must be between 1 and 20.");
    }
    normalized.minimumCrew = task.minimumCrew;
  }
  if (task.completion !== undefined) normalized.completion = text(task.completion, label + " completion", 4, 300);
  if (task.equipment !== undefined) {
    if (!Array.isArray(task.equipment) || task.equipment.length > 12) throw new JobSheetInputError(label + " may list up to 12 equipment items.");
    normalized.equipment = task.equipment.map(value => text(value, label + " equipment", 2, 100));
  }
  return normalized;
}

export function readJobSheets(input: unknown, purpose: "import" | "simulation" = "import"): LearningJobSheet[] {
  if (new TextEncoder().encode(JSON.stringify(input)).length > learningSheetMaxBytes) {
    throw new JobSheetInputError("The job sheet file is larger than 256 KB. Split it into smaller files.");
  }
  const document = object(input);
  if ((document.version !== 1 && document.version !== 2) || !Array.isArray(document.jobs) || !document.jobs.length || document.jobs.length > learningSheetLimit) {
    throw new JobSheetInputError("Use a version 1 or 2 job sheet file containing 1 to 100 jobs.");
  }
  const ids = new Set<string>();
  return document.jobs.map((input, index) => {
    const row = object(input);
    const label = "Job " + (index + 1);
    const id = typeof row.id === "string" ? row.id.trim().toLowerCase() : "";
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) || ids.has(id)) {
      throw new JobSheetInputError(label + " needs a unique ID using letters, numbers, hyphens or underscores.");
    }
    if (purpose === "import" && row.confirmed !== true) throw new JobSheetInputError(label + " must be marked confirmed.");
    if (!Array.isArray(row.tasks) || !row.tasks.length || row.tasks.length > 12) {
      throw new JobSheetInputError(label + " must contain 1 to 12 ordered tasks.");
    }
    if (document.version === 1 && ["followUps", "matching", "equipmentPlan", "route", "plan"].some(key => row[key] !== undefined)) {
      throw new JobSheetInputError(label + " uses full job sheet sections. Set the file version to 2.");
    }
    ids.add(id);
    return {
      id, title: text(row.title, label + " title", 3, 120),
      request: text(row.request, label + " request", 4, document.version === 2 ? 1600 : 500),
      confirmed: row.confirmed === true, tasks: row.tasks.map((task, taskIndex) => readTask(task, label + " task " + (taskIndex + 1))),
      ...(document.version === 2 ? readTeaching(row, label, row.tasks.length) : {}),
    };
  });
}
