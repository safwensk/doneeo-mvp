import type { JobSheet, JobSheets } from './admin-api';

const columns = [
  'id', 'title', 'request', 'confirmed', 'taskOrder', 'action', 'description',
  'questionKeys', 'minimumCrew', 'qualification', 'completion', 'equipment',
] as const;
type Column = typeof columns[number];
const completeColumns = [
  'rowType', 'id', 'title', 'request', 'confirmed', 'taskOrder', 'action', 'description', 'questionKeys',
  'minimumCrew', 'qualification', 'completion', 'equipment', 'task', 'question', 'answer', 'answerType', 'key',
  'required', 'customerHelps', 'rationale', 'type', 'quantity', 'tasks', 'skill', 'label', 'source', 'approval',
  'logistics', 'area', 'access', 'durationMinutes', 'success', 'unit', 'interval', 'visits', 'after',
] as const;
type CompleteColumn = typeof completeColumns[number];
type CompleteRow = Partial<Record<CompleteColumn, string | number | boolean>>;

function splitList(value: string): string[] {
  const parts: string[] = [];
  let part = '';
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    const next = value[index + 1];
    if (character === '\\' && (next === '\\' || next === '|')) {
      part += next;
      index++;
    } else if (character === '|') {
      parts.push(part.trim());
      part = '';
    } else part += character;
  }
  parts.push(part.trim());
  return parts.filter(Boolean);
}

function readRows(source: string): string[][] {
  const text = source.replace(/^\uFEFF/, '').trim();
  const firstLine = text.split(/\r?\n|\r/, 1)[0];
  const separator = firstLine.includes(';') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let state: 'start' | 'plain' | 'quoted' | 'closed' = 'start';

  function endField() {
    row.push(field.trim());
    field = '';
    state = 'start';
  }

  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (state === 'quoted') {
      if (character !== '"') field += character;
      else if (text[index + 1] === '"') {
        field += '"';
        index++;
      } else state = 'closed';
      continue;
    }

    if (character === separator) endField();
    else if (character === '\n' || character === '\r') {
      if (character === '\r' && text[index + 1] === '\n') index++;
      endField();
      if (row.some(Boolean)) rows.push(row);
      row = [];
    } else if (state === 'start' && character === '"') state = 'quoted';
    else if ((state === 'start' || state === 'closed') && (character === ' ' || character === '\t')) continue;
    else if (state === 'closed' || character === '"') {
      throw new Error('Check the quotes in CSV record ' + (rows.length + 1) + '.');
    } else {
      field += character;
      state = 'plain';
    }
  }

  if (state === 'quoted') throw new Error('Close the quoted field in the last CSV record.');
  endField();
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

type CsvJob = {
  id: string;
  title?: string;
  request?: string;
  confirmed?: boolean;
  tasks: Map<number, Record<string, string | string[] | number | undefined>>;
};

function confirmation(value: string, record: string): boolean | undefined {
  if (!value) return undefined;
  if (/^(true|yes|vrai|oui|1)$/i.test(value)) return true;
  if (/^(false|no|faux|non|0)$/i.test(value)) return false;
  throw new Error(record + ' needs TRUE or FALSE in the confirmed column.');
}

export function readLearningSheetCsv(source: string): unknown {
  const [header = [], ...records] = readRows(source);
  const positions = new Map(header.map((field, index) => [field.toLowerCase(), index]));
  if (positions.has('rowtype')) return readCompleteRows(positions, header.length, records);
  const required: Column[] = ['id', 'title', 'request', 'taskOrder', 'action', 'description'];
  if (positions.size !== header.length || required.some(column => !positions.has(column.toLowerCase())) || !records.length) {
    throw new Error('Use the sample CSV headers and include one row per task.');
  }

  const jobs = new Map<string, CsvJob>();
  records.forEach((row, index) => {
    const record = 'CSV record ' + (index + 2);
    const cell = (name: Column) => row[positions.get(name.toLowerCase()) ?? -1] ?? '';
    const id = cell('id').toLowerCase();
    const order = Number(cell('taskOrder'));
    if (!id || !/^\d+$/.test(cell('taskOrder')) || order < 1 || order > 12 || row.length > header.length) {
      throw new Error(record + ' needs an ID, a task order from 1 to 12 and cells that match the CSV headers.');
    }

    const job: CsvJob = jobs.get(id) ?? { id, tasks: new Map() };
    const title = cell('title') || undefined;
    const request = cell('request') || undefined;
    const confirmed = confirmation(cell('confirmed'), record);
    if ((title && job.title && title !== job.title) || (request && job.request && request !== job.request) ||
      (confirmed !== undefined && job.confirmed !== undefined && confirmed !== job.confirmed)) {
      throw new Error(record + ' conflicts with another row for this job. Use the same title, request and confirmation.');
    }
    if (job.tasks.has(order)) throw new Error(record + ' repeats a task order for this job.');

    const splitList = (name: Column) => cell(name).split('|').map(item => item.trim()).filter(Boolean);
    job.title ??= title;
    job.request ??= request;
    job.confirmed ??= confirmed;
    job.tasks.set(order, {
      action: cell('action'), description: cell('description'),
      questionKeys: splitList('questionKeys'), equipment: splitList('equipment'),
      minimumCrew: cell('minimumCrew') ? Number(cell('minimumCrew')) : undefined,
      qualification: cell('qualification') || undefined, completion: cell('completion') || undefined,
    });
    jobs.set(id, job);
  });

  return {
    version: 1,
    jobs: [...jobs.values()].map(job => ({
      ...job, tasks: [...job.tasks.entries()].sort(([left], [right]) => left - right).map(([, task]) => task),
    })),
  };
}

export function sampleLearningSheetCsv(document: JobSheets): string {
  if (document.version === 2) return writeRows(completeColumns, document.jobs.flatMap(writeCompleteJob));
  const rows = document.jobs.flatMap(job => job.tasks.map((task, index) => [
    job.id, job.title, job.request, job.confirmed, index + 1, task.action, task.description,
    task.questionKeys?.join('|'), task.minimumCrew, task.qualification, task.completion, task.equipment?.join('|'),
  ]));
  return writeRows(columns, rows);
}

function readCompleteRows(positions: Map<string, number>, width: number, records: string[][]): unknown {
  if (positions.size !== width || !positions.has('id') || !records.length) {
    throw new Error('Use the complete CSV sample and keep unique rowType and id headers.');
  }
  const supported = new Set(completeColumns.map(column => column.toLowerCase()));
  const unknown = [...positions.keys()].find(column => !supported.has(column));
  if (unknown !== undefined) throw new Error('Unknown CSV column "' + unknown + '". Check it against the complete CSV sample.');
  type Content = Record<string, unknown>;
  type Sections = { job?: Content; tasks: Map<number, Content>; matching?: Content; plan?: Content; assignments: Content[];
    followUps: Content[]; equipmentPlan: Content[]; route: Content[]; steps: Content[] };
  const jobs = new Map<string, Sections>();

  records.forEach((row, index) => {
    const record = 'CSV record ' + (index + 2);
    const cell = (name: CompleteColumn) => row[positions.get(name.toLowerCase()) ?? -1] ?? '';
    const text = (name: CompleteColumn) => cell(name) || undefined;
    const flag = (name: CompleteColumn) => confirmation(cell(name), record + ' (' + name + ')');
    const integer = (value: string, name: CompleteColumn) => {
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1) {
        throw new Error(record + ' needs a whole number greater than zero in ' + name + '.');
      }
      return Number(value);
    };
    const number = (name: CompleteColumn) => cell(name) ? integer(cell(name), name) : undefined;
    const list = (name: CompleteColumn) => splitList(cell(name));
    const numbers = (name: CompleteColumn) => list(name).map(value => integer(value, name));
    const id = cell('id').toLowerCase();
    const type = cell('rowType').toLowerCase();
    if (!id || !type || row.length > width) throw new Error(record + ' needs a job ID, a row type and cells that match the headers.');
    const sections: Sections = jobs.get(id) ?? { tasks: new Map(), assignments: [], followUps: [], equipmentPlan: [], route: [], steps: [] };
    const task = number('task');
    if (type === 'job' || type === 'matching' || type === 'plan') {
      if (sections[type]) throw new Error(record + ' repeats a ' + type + ' row for this job.');
      if (type === 'job') sections.job = { id, title: text('title'), request: text('request'), confirmed: flag('confirmed') };
      if (type === 'matching') sections.matching = { customerHelps: flag('customerHelps'), rationale: text('rationale') };
      if (type === 'plan') sections.plan = { summary: text('description'), durationMinutes: number('durationMinutes'), success: text('success'),
        recurrence: cell('unit') ? { unit: cell('unit'), interval: number('interval'), visits: number('visits') } : undefined };
    } else if (type === 'task') {
      const order = number('taskOrder');
      if (!order || order > 12 || sections.tasks.has(order)) throw new Error(record + ' needs a unique task order from 1 to 12.');
      const equipment = list('equipment');
      const questionKeys = list('questionKeys');
      sections.tasks.set(order, { action: cell('action'), description: cell('description'),
        questionKeys: questionKeys.length ? questionKeys : undefined, equipment: equipment.length ? equipment : undefined,
        minimumCrew: number('minimumCrew'), qualification: text('qualification'), completion: text('completion') });
    } else if (type === 'question') {
      const answerType = cell('answerType').toLowerCase();
      if (answerType && answerType !== 'text' && answerType !== 'boolean') throw new Error(record + ' needs text or boolean in answerType.');
      sections.followUps.push({ question: cell('question'), answer: answerType === 'boolean' ? flag('answer') : cell('answer'),
        key: text('key'), task, required: flag('required') });
    } else if (type === 'assignment') sections.assignments.push({ type: cell('type'), count: number('quantity'), tasks: numbers('tasks'), skill: text('skill') });
    else if (type === 'equipment') sections.equipmentPlan.push({ name: cell('label'), quantity: number('quantity'), source: cell('source'),
      task, approval: text('approval'), logistics: text('logistics') });
    else if (type === 'stop') sections.route.push({ label: cell('label'), type: cell('type'), task, area: text('area'), access: text('access') });
    else if (type === 'step') {
      const after = numbers('after');
      sections.steps.push({ task, instruction: cell('description'), after: after.length ? after : undefined });
    } else throw new Error(record + ' includes an unknown row type. Use the row types from the complete sample.');
    jobs.set(id, sections);
  });

  return { version: 2, jobs: [...jobs.values()].map(sections => {
    if (!sections.job) throw new Error('Every job ID in the complete CSV needs one job row.');
    const taskEntries = [...sections.tasks.entries()].sort(([left], [right]) => left - right);
    if (taskEntries.some(([index], position) => index !== position + 1)) throw new Error('Complete CSV task orders must start at 1 and continue without gaps.');
    return {
      ...sections.job, tasks: taskEntries.map(([, task]) => task),
      followUps: sections.followUps.length ? sections.followUps : undefined,
      equipmentPlan: sections.equipmentPlan.length ? sections.equipmentPlan : undefined,
      route: sections.route.length ? sections.route : undefined,
      matching: sections.matching || sections.assignments.length ? { ...sections.matching, assignments: sections.assignments } : undefined,
      plan: sections.plan || sections.steps.length ? { ...sections.plan, steps: sections.steps } : undefined,
    };
  }) };
}

function writeCompleteJob(job: JobSheet): unknown[][] {
  const records: CompleteRow[] = [{ rowType: 'job', title: job.title, request: job.request, confirmed: job.confirmed }];
  job.tasks.forEach((task, index) => records.push({ rowType: 'task', ...task, taskOrder: index + 1,
    questionKeys: task.questionKeys?.join('|'),
    equipment: task.equipment?.map(item => item.replaceAll('\\', '\\\\').replaceAll('|', '\\|')).join('|') }));
  job.followUps?.forEach(question => records.push({ rowType: 'question', ...question, answerType: typeof question.answer === 'boolean' ? 'boolean' : 'text' }));
  if (job.matching) {
    records.push({ rowType: 'matching', customerHelps: job.matching.customerHelps, rationale: job.matching.rationale });
    job.matching.assignments.forEach(assignment => records.push({ rowType: 'assignment', type: assignment.type, quantity: assignment.count,
      tasks: assignment.tasks.join('|'), skill: assignment.skill }));
  }
  job.equipmentPlan?.forEach(item => records.push({ rowType: 'equipment', ...item, label: item.name }));
  job.route?.forEach(stop => records.push({ rowType: 'stop', ...stop }));
  if (job.plan) {
    records.push({ rowType: 'plan', description: job.plan.summary, durationMinutes: job.plan.durationMinutes, success: job.plan.success,
      ...job.plan.recurrence });
    job.plan.steps.forEach(step => records.push({ rowType: 'step', task: step.task, description: step.instruction, after: step.after?.join('|') }));
  }
  return records.map(record => completeColumns.map(column => column === 'id' ? job.id : record[column]));
}

function writeRows(header: readonly string[], rows: readonly unknown[][]): string {
  const quote = (value: unknown) => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  return '\uFEFF' + [header.join(','), ...rows.map(row => row.map(quote).join(','))].join('\r\n') + '\r\n';
}
