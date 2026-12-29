import { useCallback, useState, type ChangeEvent, type FormEvent } from 'react';
import { Download, FlaskConical, Upload } from 'lucide-react';
import { adminApi, jobSheetQualifications, learningActions, type JobSheet, type JobSheetImport, type JobSheets, type JobSheetSummary, type JobSheetTask,
  type LearningSimulationResult } from '../lib/admin-api';
import { readLearningSheetCsv, sampleLearningSheetCsv } from '../lib/learning-sheet-csv';
import { readJobSheetDetails } from '../lib/learning-sheet-details';
import { jobSheetBatches, jobSheetFileLimit } from '../lib/learning-sheet-batches';
import { sampleJobSheets } from '../lib/learning-sheet-samples';
import { AdminError, Empty, Pagination, Status, ViewState, adminDate, errorMessage, label, useAdminAction, useAdminData } from './AdminCommon';
import { actionLabel, LearningStats } from './AdminLearningPanels';

export function downloadLearningFile(content: BlobPart[], name: string, type: string) {
  const url = URL.createObjectURL(new Blob(content, { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export type LoadedJobSheets = { name: string; document: JobSheets };
const jobActions = new Set<string>(learningActions.filter(action => action !== 'none'));

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readJobSheets(value: unknown): JobSheets {
  if (!object(value) || (value.version !== 1 && value.version !== 2) || !Array.isArray(value.jobs) || value.jobs.length < 1 || value.jobs.length > 100) {
    throw new Error('Load 1 to 100 job sheets and use the sample file to check the format.');
  }
  const version = value.version;
  const requestLimit = version === 2 ? 1_600 : 500;
  const ids = new Set<string>();
  const jobs = value.jobs.map((row: unknown, index: number) => {
    if (!object(row) || typeof row.id !== 'string' || typeof row.title !== 'string' || row.title.trim().length < 3
      || row.title.trim().length > 120 || typeof row.request !== 'string' || row.request.trim().length < 4 || row.request.trim().length > requestLimit
      || (row.confirmed !== undefined && typeof row.confirmed !== 'boolean')
      || !Array.isArray(row.tasks) || row.tasks.length < 1 || row.tasks.length > 12) {
      throw new Error('Job sheet ' + (index + 1) + ' needs an ID, title (3–120 characters), request (4–' + requestLimit + ' characters) and 1 to 12 tasks.');
    }
    if (version === 1 && ['followUps', 'matching', 'equipmentPlan', 'route', 'plan'].some(name => row[name] !== undefined)) {
      throw new Error('Job sheet ' + (index + 1) + ' needs version 2 for follow-ups, matching, equipment, routes or execution steps.');
    }
    const id = row.id.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) || ids.has(id)) {
      throw new Error('Job sheet ' + (index + 1) + ' needs a unique ID using letters, numbers, hyphens or underscores.');
    }
    ids.add(id);
    const tasks = row.tasks.map((task: unknown, position: number): JobSheetTask => {
      if (!object(task) || typeof task.action !== 'string' || !jobActions.has(task.action)
        || typeof task.description !== 'string' || task.description.trim().length < 4 || task.description.trim().length > 300
        || (task.questionKeys !== undefined && (!Array.isArray(task.questionKeys) || task.questionKeys.length > 12 ||
          task.questionKeys.some((key: unknown) => typeof key !== 'string' || !key.trim())))) {
        throw new Error('Check task ' + (position + 1) + ' on job sheet ' + (index + 1) + '. Use a supported action and a description.');
      }
      const qualification = jobSheetQualifications.find(item => item === task.qualification);
      if ((task.qualification !== undefined && !qualification) ||
        (task.minimumCrew !== undefined && (typeof task.minimumCrew !== 'number' || !Number.isInteger(task.minimumCrew)
          || task.minimumCrew < 1 || task.minimumCrew > 20)) ||
        (task.completion !== undefined && (typeof task.completion !== 'string'
          || task.completion.trim().length < 4 || task.completion.trim().length > 300)) ||
        (task.equipment !== undefined && (!Array.isArray(task.equipment) || task.equipment.length > 12 ||
          task.equipment.some((item: unknown) => typeof item !== 'string' || item.trim().length < 2 || item.trim().length > 100)))) {
        throw new Error('Check the optional completion, equipment, crew or qualification on task ' + (position + 1)
          + ' of job sheet ' + (index + 1) + '.');
      }
      return {
        action: task.action as JobSheetTask['action'],
        description: task.description.trim(),
        ...(task.questionKeys ? { questionKeys: (task.questionKeys as string[]).map(key => key.trim()) } : {}),
        ...(qualification ? { qualification } : {}),
        ...(typeof task.minimumCrew === 'number' ? { minimumCrew: task.minimumCrew } : {}),
        ...(typeof task.completion === 'string' ? { completion: task.completion.trim() } : {}),
        ...(Array.isArray(task.equipment) ? { equipment: task.equipment.map((item: string) => item.trim()) } : {}),
      };
    });
    return { id, title: row.title.trim(), request: row.request.trim(), confirmed: row.confirmed, tasks,
      ...(version === 2 && readJobSheetDetails(row, tasks.length, index + 1)) };
  });
  const document: JobSheets = { version, jobs };
  if (new TextEncoder().encode(JSON.stringify(document)).length > jobSheetFileLimit) {
    throw new Error('These job sheets exceed 2 MB after processing. Split them into smaller files.');
  }
  return document;
}

function SheetDetails({ job }: { job: JobSheet | JobSheetSummary }) {
  return <div className="ad-learning-sheet-details">
    {job.request && <div><h3>Customer request</h3><p>{job.request}</p></div>}
    <div>
      <h3>Ordered tasks</h3>
      {job.tasks?.length ? <ol className="ad-task-list">{job.tasks.map((task, index) => <li key={index}>
        <strong>{task.description}</strong>
        <small>{[actionLabel(task.action), task.minimumCrew && `${task.minimumCrew} worker minimum`, task.qualification && label(task.qualification)].filter(Boolean).join(' · ')}</small>
        {task.completion && <p><strong>Completion</strong> {task.completion}</p>}
        {!!task.equipment?.length && <p><strong>Equipment</strong> {task.equipment.join(', ')}</p>}
        {!!task.questionKeys?.length && <p><strong>Planning keys</strong> {task.questionKeys.map(label).join(', ')}</p>}
      </li>)}</ol> : <p className="ad-muted">Task details are unavailable.</p>}
    </div>
    {!!job.followUps?.length && <details className="ad-learning-details" open>
      <summary>Follow-up questions and answers · {job.followUps.length}</summary>
      <ol className="ad-task-list">{job.followUps.map((item, index) => <li key={index}>
        <strong>{item.question}</strong>
        <p>{typeof item.answer === 'boolean' ? item.answer ? 'Yes' : 'No' : item.answer}</p>
        <small>{[item.task && `Task ${item.task}`, item.required && 'Required', item.key && label(item.key)].filter(Boolean).join(' · ')}</small>
      </li>)}</ol>
    </details>}
    {job.matching && <div>
      <h3>Matching and assignments</h3>
      {job.matching.customerHelps !== undefined && <p><strong>Customer helps</strong> {job.matching.customerHelps ? 'Yes' : 'No'}</p>}
      {job.matching.rationale && <p>{job.matching.rationale}</p>}
      <ul className="ad-task-list">{job.matching.assignments.map((assignment, index) => <li key={index}>
        <strong>{assignment.count} × {label(assignment.type)}</strong>
        <p>{[assignment.skill, `Tasks ${assignment.tasks.join(', ')}`].filter(Boolean).join(' · ')}</p>
      </li>)}</ul>
    </div>}
    {!!job.equipmentPlan?.length && <div>
      <h3>Equipment sourcing and approvals</h3>
      <ul className="ad-task-list">{job.equipmentPlan.map((item, index) => <li key={index}>
        <strong>{item.quantity ? `${item.quantity} × ` : ''}{item.name}</strong>
        <small>{[label(item.source), item.approval && label(item.approval), item.task && `Task ${item.task}`].filter(Boolean).join(' · ')}</small>
        {item.logistics && <p>{item.logistics}</p>}
      </li>)}</ul>
    </div>}
    {!!job.route?.length && <div>
      <h3>Route and on-site access</h3>
      <ol className="ad-task-list">{job.route.map((stop, index) => <li key={index}>
        <strong>{stop.label}</strong>
        <small>{[label(stop.type), stop.area, stop.task && `Task ${stop.task}`].filter(Boolean).join(' · ')}</small>
        {stop.access && <p>{stop.access}</p>}
      </li>)}</ol>
    </div>}
    {job.plan && <div>
      <h3>Execution and completion</h3>
      {job.plan.summary && <p>{job.plan.summary}</p>}
      {job.plan.durationMinutes !== undefined && <p><strong>Duration</strong> {job.plan.durationMinutes} minutes</p>}
      {job.plan.recurrence && <p><strong>Recurring</strong> Every {job.plan.recurrence.interval} {job.plan.recurrence.unit}{job.plan.recurrence.interval > 1 ? 's' : ''}
        {job.plan.recurrence.visits !== undefined && ` · ${job.plan.recurrence.visits} planned visits`}</p>}
      <ol className="ad-task-list">{job.plan.steps.map((step, index) => <li key={index}>
        <strong>{step.instruction}</strong><small>Task {step.task}{!!step.after?.length && ` · After steps ${step.after.join(', ')}`}</small>
      </li>)}</ol>
      {job.plan.success && <p><strong>Completion criteria</strong> {job.plan.success}</p>}
    </div>}
  </div>;
}

export function LearningSheetsPanel({ loaded, setLoaded, openSimulation, onImported }: {
  loaded: LoadedJobSheets | null;
  setLoaded: (value: LoadedJobSheets | null) => void;
  openSimulation: () => void;
  onImported: () => void;
}) {
  const [readError, setReadError] = useState('');
  const [readBusy, setReadBusy] = useState(false);
  const [result, setResult] = useState<JobSheetImport>();
  const [paging, setPaging] = useState({ page: 1 });
  const [selectedId, setSelectedId] = useState<string>();
  const [previewId, setPreviewId] = useState<string>();
  const action = useAdminAction();
  const load = useCallback(() => adminApi.learningSheets(paging.page), [paging]);
  const { data, ...request } = useAdminData(load);
  const selected = data?.cases.find(sheet => sheet.id === selectedId);
  const preview = loaded?.document.jobs.find(job => job.id === previewId) ?? loaded?.document.jobs[0];
  const confirmed = loaded?.document.jobs.filter(job => job.confirmed === true).length ?? 0;
  const canImport = Boolean(loaded && confirmed === loaded.document.jobs.length);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setReadError('');
    setResult(undefined);
    setLoaded(null);
    setPreviewId(undefined);
    setReadBusy(true);
    try {
      if (file.size > jobSheetFileLimit) throw new Error('Choose a job sheet file up to 2 MB.');
      const source = (await file.text()).replace(/^\uFEFF/, '');
      let content: unknown;
      if (/\.csv$/i.test(file.name)) content = readLearningSheetCsv(source);
      else {
        try { content = JSON.parse(source); }
        catch { throw new Error('Choose a readable JSON or CSV file.'); }
      }
      setLoaded({ name: file.name, document: readJobSheets(content) });
    } catch (error: unknown) {
      setReadError(errorMessage(error));
    } finally {
      setReadBusy(false);
    }
  }

  function upload(event: FormEvent) {
    event.preventDefault();
    if (!loaded || !canImport) return;
    setResult(undefined);
    void action.run(async () => {
      const total: JobSheetImport = { imported: 0, duplicates: 0, conflicts: 0, examples: 0, patterns: 0 };
      try {
        for (const batch of jobSheetBatches(loaded.document)) {
          const result = await adminApi.importLearningSheets(batch);
          for (const key of Object.keys(total) as Array<keyof JobSheetImport>) total[key] += result[key];
          setResult({ ...total });
        }
      } finally {
        if (total.imported > 0) {
          setPaging({ page: 1 });
          setSelectedId(undefined);
          onImported();
        }
      }
    });
  }

  function openSavedInSimulation(sheet: JobSheetSummary) {
    const { id, title, request, tasks, followUps, matching, equipmentPlan, route, plan } = sheet;
    if (!request || !tasks?.length) return;
    setLoaded({ name: title, document: { version: 2, jobs: [
      { id, title, request, tasks, followUps, matching, equipmentPlan, route, plan, confirmed: true },
    ] } });
    openSimulation();
  }

  const jobCount = loaded?.document.jobs.length ?? 0;
  const taskCount = loaded?.document.jobs.reduce((sum, job) => sum + job.tasks.length, 0) ?? 0;
  return <div className="ad-learning-stack">
    <section className="ad-card ad-learning-interactive">
      <div className="ad-card-heading ad-learning-card-header">
        <div><h2>Import confirmed job sheets</h2><p>Load up to 100 anonymized job sheets in a CSV or JSON file up to 2 MB.</p></div>
        <div className="ad-card-actions">
          <button className="ad-button ad-secondary" type="button" onClick={() => downloadLearningFile(
            [sampleLearningSheetCsv(sampleJobSheets)], 'doneeo-complete-job-sheets.csv', 'text/csv;charset=utf-8',
          )}><Download size={16} aria-hidden="true" />CSV sample</button>
          <button className="ad-button ad-secondary" type="button" onClick={() => downloadLearningFile(
            [JSON.stringify(sampleJobSheets, null, 2) + '\n'], 'doneeo-complete-job-sheets.json', 'application/json',
          )}><Download size={16} aria-hidden="true" />JSON sample</button>
        </div>
      </div>
      <form className="ad-content ad-vertical-form" onSubmit={upload}>
        <p className="ad-muted">Remove names, addresses, contact details and access codes before loading the file.</p>
        <p className="ad-muted">The samples include a closet reset and a dishwasher delivery, installation and box move, with questions, matching, equipment, route and execution steps.</p>
        <details className="ad-learning-details">
          <summary>File formats and supported task values</summary>
          <p>Use the same job ID on all related CSV rows. The complete format has a rowType column for job, task, question, matching, assignment, equipment, stop, plan and step. Keep question, stop and step rows in the order they should be used.</p>
          <p>Task and step references start at 1. Separate list entries with |. Use the answerType column to distinguish text from a yes or no answer.</p>
          <p>For an address answer in a simulation, use a fictional label such as Demo stop A, Anjou. Use a different letter for each stop.</p>
          <p>Earlier CSV files with one row per task and JSON version 1 files can still be opened.</p>
          <p><strong>Actions</strong> {Array.from(jobActions).join(', ')}</p>
          <p><strong>Qualifications</strong> {jobSheetQualifications.join(', ')}</p>
        </details>
        <label>Job sheet file
          <input type="file" accept=".csv,text/csv,.json,application/json" disabled={action.busy || readBusy} onChange={event => void choose(event)} />
        </label>
        {readBusy && <p role="status" className="ad-muted">Reading job sheets…</p>}
        {loaded && <p className="ad-learning-model-version"><strong>{loaded.name}</strong> · {jobCount} job sheets · {taskCount} tasks
          {loaded.document.version === 2 && ` · ${loaded.document.jobs.reduce((sum, job) => sum + (job.followUps?.length ?? 0), 0)} follow-ups`}</p>}
        {loaded && !canImport && <p className="ad-muted">{confirmed} of {jobCount} sheets confirmed. Confirm all sheets to import the file. Drafts can run in Simulation.</p>}
        <AdminError text={readError || action.error} />
        <div className="ad-card-actions">
          <button className="ad-button ad-primary" type="submit" disabled={!canImport || action.busy}>
            <Upload size={16} aria-hidden="true" />{action.busy ? 'Importing…' : 'Import job sheets'}
          </button>
          {loaded && <button className="ad-button ad-secondary" type="button" disabled={action.busy} onClick={openSimulation}>
            Open in Simulation
          </button>}
        </div>
        {result && <p className="ad-success" role="status">
          {result.imported} imported · {result.duplicates} duplicates · {result.conflicts} conflicts · {result.examples} examples · {result.patterns} patterns
        </p>}
      </form>
    </section>
    {loaded && preview && <section className="ad-card">
      <div className="ad-content ad-vertical-form">
        <details className="ad-learning-details">
          <summary>Review the loaded sheets</summary>
          <label className="ad-learning-sheet-select">Job sheet
            <select value={preview.id} onChange={event => setPreviewId(event.target.value)}>
              {loaded.document.jobs.map(job => <option key={job.id} value={job.id}>{job.title}</option>)}
            </select>
          </label>
          <SheetDetails key={preview.id} job={preview} />
        </details>
      </div>
    </section>}
    <section className="ad-card">
      <div className="ad-card-heading"><h2>Imported job sheets</h2></div>
      <ViewState {...request}>{data && <>
        {data.cases.length ? <ul className="ad-overview-orders">{data.cases.map(sheet => <li key={sheet.id}>
          <div><button className="ad-text-button" type="button" aria-pressed={sheet.id === selectedId}
            onClick={() => setSelectedId(sheet.id)}>{sheet.title}</button><small>{sheet.id} · {adminDate(sheet.importedAt)}</small></div>
          <Status text={sheet.taskCount + (sheet.taskCount === 1 ? ' task' : ' tasks')} />
        </li>)}</ul> : <Empty title="No job sheets imported yet" />}
        {(data.page > 1 || data.total > data.pageSize) && <Pagination page={data.page}
          previous={data.page > 1 ? () => { setPaging({ page: data.page - 1 }); setSelectedId(undefined); } : undefined}
          next={data.page * data.pageSize < data.total ? () => { setPaging({ page: data.page + 1 }); setSelectedId(undefined); } : undefined} />}
      </>}</ViewState>
    </section>
    {selected && <section className="ad-card">
      <div className="ad-card-heading ad-learning-card-header">
        <div><h2>{selected.title}</h2><p>{selected.id}</p></div>
        {selected.request && !!selected.tasks?.length && <button className="ad-button ad-secondary" type="button"
          onClick={() => openSavedInSimulation(selected)}>Open in Simulation</button>}
      </div>
      <div className="ad-content"><SheetDetails key={selected.id} job={selected} /></div>
    </section>}
  </div>;
}

const casesPerPage = 15;
function SimulationResults({ result, source }: { result: LearningSimulationResult; source: string }) {
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string>();
  const selected = result.cases.find(row => row.id === selectedId);
  const pageRows = result.cases.slice((page - 1) * casesPerPage, page * casesPerPage);
  const movePage = (target: number) => { setPage(target); setSelectedId(undefined); };

  const metrics = [
      { value: result.totals.exactActions + ' / ' + result.totals.cases, label: 'Matched expected action order' },
      { value: result.totals.missingActions, label: 'Missing actions' },
      { value: result.totals.unexpectedActions, label: 'Unexpected actions' },
      { value: result.totals.ready + ' / ' + result.totals.cases, label: 'Ready for review' },
      ...(result.totals.validationChecks ? [{ value: `${result.totals.passedChecks ?? 0} / ${result.totals.validationChecks}`, label: 'Expected plan checks met' }] : []),
      ...(result.totals.replayedAnswers ? [{ value: result.totals.replayedAnswers, label: 'Follow-up answers replayed' }] : []),
  ];
  return <>
    <LearningStats metrics={metrics} />
    {result.baseline && <section className="ad-card">
      <div className="ad-card-heading"><div><h2>Action recognition comparison</h2>
        <p>Compares extracted actions with local rules alone and with the active classifier enabled.</p>
      </div></div>
      <div className="ad-table-scroll">
        <table className="ad-table ad-learning-table">
          <thead><tr><th scope="col">Measure</th><th scope="col">Rules only</th><th scope="col">Active planner</th></tr></thead>
          <tbody>
            <tr><td>Matched expected action order</td><td>{result.baseline.exactActions} / {result.totals.cases}</td><td>{result.totals.exactActions} / {result.totals.cases}</td></tr>
            <tr><td>Missing actions</td><td>{result.baseline.missingActions}</td><td>{result.totals.missingActions}</td></tr>
            <tr><td>Unexpected actions</td><td>{result.baseline.unexpectedActions}</td><td>{result.totals.unexpectedActions}</td></tr>
          </tbody>
        </table>
      </div>
    </section>}
    <section className="ad-card">
      <div className="ad-card-heading"><div>
        <h2>Simulation results</h2><p className="ad-learning-model-version">{source} · Model <code>{result.model.version}</code></p>
        <p>{[
          result.totals.fullyModeled !== undefined && result.totals.fullyModeled + ' cases with executable steps for every expected action',
          result.totals.classifierUsed !== undefined && result.totals.classifierUsed + ' cases used the classifier',
        ].filter(Boolean).join(' · ')}</p>
      </div></div>
      <div className="ad-table-scroll">
        <table className="ad-table ad-learning-table">
          <thead><tr><th scope="col">Case</th><th scope="col">Expected</th><th scope="col">Planner output</th><th scope="col">Status</th></tr></thead>
          <tbody>{pageRows.map(row => <tr key={row.id}>
            <th scope="row"><button className="ad-text-button" type="button" aria-pressed={selectedId === row.id}
              onClick={() => setSelectedId(row.id)}>{row.id}</button></th>
            <td>{row.expected.map(actionLabel).join(' → ') || 'No task'}</td>
            <td>{row.actual.map(actionLabel).join(' → ') || 'No task'}</td>
            <td><Status text={row.ready ? 'Ready for review' : 'Needs review'} tone={row.ready ? 'ok' : 'waiting'} />
              {!!row.validation?.differences.length && <p className="ad-muted">{row.validation.differences.length} plan differences</p>}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {result.cases.length > casesPerPage && <Pagination page={page}
        previous={page > 1 ? () => movePage(page - 1) : undefined}
        next={page * casesPerPage < result.cases.length ? () => movePage(page + 1) : undefined} />}
      {selected && <div className="ad-content">
        <h3>Case {selected.id}</h3>
        <dl className="ad-facts">
          <div><dt>Missing actions</dt><dd>{selected.missing.map(actionLabel).join(', ') || 'None'}</dd></div>
          <div><dt>Unexpected actions</dt><dd>{selected.unexpected.map(actionLabel).join(', ') || 'None'}</dd></div>
          {selected.baselineActions && <div><dt>Rules-only actions</dt><dd>{selected.baselineActions.map(actionLabel).join(' → ') || 'None'}</dd></div>}
          {selected.missingPlanSteps && <div><dt>Missing executable steps</dt><dd>{selected.missingPlanSteps.map(actionLabel).join(', ') || 'None'}</dd></div>}
          {selected.phaseCount !== undefined && <div><dt>Execution phases</dt><dd>{selected.phaseCount}</dd></div>}
          <div><dt>Open questions</dt><dd>{selected.questionIds.map(label).join(', ') || 'None'}</dd></div>
          {selected.askedQuestionIds && <div><dt>Questions asked</dt><dd>{selected.askedQuestionIds.map(label).join(', ') || 'None'}</dd></div>}
          {selected.answeredQuestionIds && <div><dt>Answers replayed</dt><dd>{selected.answeredQuestionIds.map(label).join(', ') || 'None'}</dd></div>}
          {!!selected.unusedFollowUpKeys?.length && <div><dt>Unused answers</dt><dd>{selected.unusedFollowUpKeys.map(label).join(', ')}</dd></div>}
          {!!selected.invalidFollowUpKeys?.length && <div><dt>Invalid follow-up keys</dt><dd>{selected.invalidFollowUpKeys.map(label).join(', ')}</dd></div>}
          <div><dt>Blockers</dt><dd>{selected.blockers.map(item => label(item.replaceAll('.', ' '))).join(', ') || 'None'}</dd></div>
          <div><dt>Planner time</dt><dd>{Math.round(selected.durationMs)} ms</dd></div>
          {selected.rounds !== undefined && <div><dt>Planner turns</dt><dd>{selected.rounds}</dd></div>}
          {selected.plan && <>
            <div><dt>Worker qualification</dt><dd>{selected.plan.qualification ? label(selected.plan.qualification) : 'Unavailable'}</dd></div>
            <div><dt>Minimum crew</dt><dd>{selected.plan.minimumCrew ?? 'Unavailable'}</dd></div>
            <div><dt>Route</dt><dd>{label(selected.plan.routeStage)} · {selected.plan.routeStopCount} stops</dd></div>
            {!!selected.plan.equipmentIds.length && <div><dt>Equipment</dt><dd>{selected.plan.equipmentIds.map(label).join(', ')}</dd></div>}
            {selected.plan.fulfillment && <div><dt>Fulfillment</dt><dd>{label(selected.plan.fulfillment)}</dd></div>}
          </>}
        </dl>
        {selected.validation && <div className="ad-learning-validation">
          <h3>Sheet compared with the planner</h3>
          <p>{selected.validation.passed} of {selected.validation.checks} checks met.</p>
          {!!selected.validation.differences.length && <div className="ad-table-scroll"><table className="ad-table ad-learning-table">
            <thead><tr><th scope="col">Check</th><th scope="col">Expected in sheet</th><th scope="col">Planner output</th></tr></thead>
            <tbody>{selected.validation.differences.map((difference, index) => <tr key={index}>
              <th scope="row">{label(difference.field.replaceAll('.', ' '))}</th>
              <td>{simulationValue(difference.expected)}</td><td>{simulationValue(difference.actual)}</td>
            </tr>)}</tbody>
          </table></div>}
          {!!selected.validation.unverified?.length && <p className="ad-muted">Could not verify {selected.validation.unverified.map(item => label(item.replaceAll('.', ' '))).join(', ')}.</p>}
        </div>}
      </div>}
    </section>
  </>;
}

function simulationValue(value: string | number | boolean | string[] | null): string {
  if (value === null || value === '') return 'Unavailable';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value)) return value.length ? value.map(label).join(', ') : 'None';
  return typeof value === 'string' ? label(value) : String(value);
}

function mergeSimulationResults(left: LearningSimulationResult, right: LearningSimulationResult): LearningSimulationResult {
  if (left.model.version !== right.model.version || left.model.trainingExamples !== right.model.trainingExamples) {
    throw new Error('The active model changed during simulation. Run the sheets again with the same model.');
  }
  const totals = { ...left.totals };
  for (const key of Object.keys(right.totals) as Array<keyof typeof totals>) {
    totals[key] = (totals[key] ?? 0) + (right.totals[key] ?? 0);
  }
  const baseline = left.baseline && right.baseline ? { kind: left.baseline.kind,
    exactActions: left.baseline.exactActions + right.baseline.exactActions,
    missingActions: left.baseline.missingActions + right.baseline.missingActions,
    unexpectedActions: left.baseline.unexpectedActions + right.baseline.unexpectedActions } : undefined;
  return { model: left.model, totals, baseline, cases: [...left.cases, ...right.cases] };
}

export function LearningSimulationPanel({ loaded, openSheets }: { loaded: LoadedJobSheets | null; openSheets: () => void }) {
  const [result, setResult] = useState<{ output: LearningSimulationResult; source: string; expectedCases?: number }>();
  const [run, setRun] = useState(0);
  const [progress, setProgress] = useState('');
  const action = useAdminAction();

  function simulate(document?: JobSheets) {
    setResult(undefined);
    setRun(current => current + 1);
    setProgress('');
    void action.run(async () => {
      if (!document) {
        setResult({ output: await adminApi.simulateLearning(), source: 'Built-in cases' });
        return;
      }
      const batches = jobSheetBatches(document, 60);
      let output: LearningSimulationResult | undefined;
      for (const batch of batches) {
        setProgress(`${output?.totals.cases ?? 0} of ${document.jobs.length} cases simulated`);
        const next = await adminApi.simulateLearning(batch);
        output = output ? mergeSimulationResults(output, next) : next;
        setResult({ output, source: 'Loaded job sheets', expectedCases: document.jobs.length });
      }
    });
  }

  return <div className="ad-learning-stack">
    <section className="ad-card">
      <div className="ad-content">
        <h3><FlaskConical aria-hidden="true" />Offline planner simulation</h3>
        <p className="ad-muted">The local planner replays supplied answers when their question is asked. Compare its actions, crew requirements and route with the job sheet.</p>
        <div className="ad-card-actions">
          <button className="ad-button ad-primary" type="button" disabled={action.busy} onClick={() => simulate()}>
            {action.busy ? 'Simulating…' : 'Run built-in cases'}
          </button>
          {loaded
            ? <button className="ad-button ad-secondary" type="button" disabled={action.busy}
              onClick={() => simulate(loaded.document)}>Run {loaded.document.jobs.length} loaded sheets</button>
            : <button className="ad-text-button" type="button" onClick={openSheets}>Load a job sheet file</button>}
        </div>
        {action.busy && progress && <p className="ad-muted" role="status">{progress}</p>}
        <AdminError text={action.error} />
      </div>
    </section>
    {result && <SimulationResults key={run} result={result.output} source={result.expectedCases && result.expectedCases !== result.output.totals.cases
      ? `${result.source} · ${result.output.totals.cases} of ${result.expectedCases} cases` : result.source} />}
  </div>;
}
