import { jobSheetEquipmentApprovals, jobSheetEquipmentSources, jobSheetRecurrenceUnits, jobSheetStopTypes,
  jobSheetWorkerTypes, type JobSheetDetails } from './admin-api';

export function readJobSheetDetails(row: Record<string, unknown>, taskCount: number, position: number): JobSheetDetails {
  let section = '';
  function invalid(field: string): never {
    throw new Error('Check ' + field + ' in ' + section + ' on job sheet ' + position + '.');
  }
  function record(value: unknown) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('the data');
    return value as Record<string, unknown>;
  }
  function list(value: unknown, field: string, min: number, max: number): unknown[] {
    if (!Array.isArray(value) || value.length < min || value.length > max) invalid(field);
    return value;
  }
  function requiredText(value: unknown, field: string, min: number, max: number): string {
    const text = typeof value === 'string' ? value.normalize('NFC').trim().replace(/\s+/g, ' ') : '';
    if (text.length < min || text.length > max) invalid(field);
    return text;
  }
  function text(value: unknown, field: string, min: number, max: number) {
    return value === undefined ? undefined : requiredText(value, field, min, max);
  }
  function boolean(value: unknown, field: string) {
    if (value === undefined || typeof value === 'boolean') return value;
    return invalid(field);
  }
  function positive(value: unknown, field: string, max = Number.MAX_SAFE_INTEGER): number {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > max) invalid(field);
    return value;
  }
  function number(value: unknown, field: string, max?: number) {
    return value === undefined ? undefined : positive(value, field, max);
  }
  function choice<T extends string>(value: unknown, options: readonly T[], field: string): T {
    return options.find(option => option === value) ?? invalid(field);
  }

  const details: JobSheetDetails = {};
  if (row.followUps !== undefined) {
    section = 'follow-up questions';
    const rows = list(row.followUps, 'the limit of 40 questions', 0, 40);
    details.followUps = rows.map(value => {
      const item = record(value);
      const key = text(item.key, 'the planner key', 1, 80);
      if (key && (!/^[a-z][a-z0-9_]*$/.test(key) || ['constructor', 'prototype'].includes(key))) invalid('the planner key');
      return { question: requiredText(item.question, 'the question', 4, 300),
        answer: typeof item.answer === 'boolean' ? item.answer : requiredText(item.answer, 'the answer', 1, 500),
        key, task: number(item.task, 'the task number', taskCount),
        required: boolean(item.required, 'the required flag') };
    });
  }
  if (row.matching !== undefined) {
    section = 'matching';
    const matching = record(row.matching);
    details.matching = { customerHelps: boolean(matching.customerHelps, 'the customer help flag'),
      rationale: text(matching.rationale, 'the rationale', 4, 500), assignments: list(matching.assignments, 'the assignments', 1, 20).map(value => {
        const item = record(value);
        return { type: choice(item.type, jobSheetWorkerTypes, 'the worker type'), count: positive(item.count, 'the worker count', 20),
          tasks: list(item.tasks, 'the assignment task numbers', 1, taskCount).map(task => positive(task, 'the assignment task number', taskCount)), skill: text(item.skill, 'the skill', 2, 120) };
      }) };
  }
  if (row.equipmentPlan !== undefined) {
    section = 'equipment';
    details.equipmentPlan = list(row.equipmentPlan, 'the limit of 30 items', 0, 30).map(value => {
      const item = record(value);
      return { name: requiredText(item.name, 'the equipment name', 2, 120), quantity: number(item.quantity, 'the quantity', 100),
        source: choice(item.source, jobSheetEquipmentSources, 'the equipment source'), task: number(item.task, 'the task number', taskCount),
        approval: item.approval === undefined ? undefined : choice(item.approval, jobSheetEquipmentApprovals, 'the approval status'),
        logistics: text(item.logistics, 'equipment logistics', 2, 500) };
    });
  }
  if (row.route !== undefined) {
    section = 'route stops';
    details.route = list(row.route, 'the limit of 24 stops', 0, 24).map(value => {
      const item = record(value);
      return { label: requiredText(item.label, 'the stop name', 2, 120), type: choice(item.type, jobSheetStopTypes, 'the stop type'),
        area: text(item.area, 'the area', 2, 100), access: text(item.access, 'the access notes', 2, 500), task: number(item.task, 'the task number', taskCount) };
    });
  }
  if (row.plan !== undefined) {
    section = 'the final plan';
    const plan = record(row.plan);
    const recurrence = plan.recurrence === undefined ? undefined : record(plan.recurrence);
    details.plan = { summary: text(plan.summary, 'the summary', 4, 1_000), durationMinutes: number(plan.durationMinutes, 'duration', 10_080),
      success: text(plan.success, 'the completion criteria', 4, 600), steps: list(plan.steps, 'the steps', 1, 48).map((value, index) => {
        const step = record(value);
        return { task: positive(step.task, 'the task number', taskCount), instruction: requiredText(step.instruction, 'the instruction', 4, 500),
          after: step.after === undefined ? undefined : list(step.after, 'the predecessor steps', 0, index).map(dependency => positive(dependency, 'the predecessor', index)) };
      }), recurrence: recurrence ? { unit: choice(recurrence.unit, jobSheetRecurrenceUnits, 'the recurrence unit'),
        interval: positive(recurrence.interval, 'the recurrence interval', 365), visits: number(recurrence.visits, 'the visit count', 366) } : undefined };
  }
  return details;
}
