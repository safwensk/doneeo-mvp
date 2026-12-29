import { useCallback, useState } from 'react';
import { ArrowRight, BrainCircuit, Database, Workflow } from 'lucide-react';
import { adminApi, type LearningCase, type LearningTask, type PlanningAttempt } from '../lib/admin-api';
import { Empty, Pagination, Status, ViewState, adminDate, label, useAdminData } from './AdminCommon';

const actionNames: Partial<Record<string, string>> = {
  pickup: 'Pick up', delivery: 'Deliver', none: 'No task',
};
export const actionLabel = (action: string) => actionNames[action] ?? label(action);

export function LearningStats({ metrics }: { metrics: Array<{ value: number | string; label: string }> }) {
  return <div className="ad-stat-grid">{metrics.map(metric => <div className="ad-card ad-stat" key={metric.label}>
    <strong className="ad-learning-number">{metric.value}</strong><span>{metric.label}</span>
  </div>)}</div>;
}

export function LearningOverviewPanel({ openReview, openAttempts, openSheets }: {
  openReview: () => void; openAttempts: () => void; openSheets: () => void;
}) {
  const { data, ...request } = useAdminData(adminApi.learningOverview);
  return <ViewState {...request}>
    {data && <>
      <LearningStats metrics={[
        { value: data.funnel.attempted, label: 'Planning requests' },
        { value: data.funnel.confirmed, label: 'Confirmed plans' },
        { value: data.data.pending, label: 'Cases awaiting review' },
        { value: data.data.approvedExamples, label: 'Approved examples' },
      ]} />
      <div className="ad-detail-grid">
        <section className="ad-card">
          <div className="ad-content">
            <h3><Workflow aria-hidden="true" />Planning funnel</h3>
            <p className="ad-muted">Latest stage for each saved request.</p>
            <ul className="ad-learning-funnel">
              {[
                ['Needs information', data.funnel.needsInformation],
                ['Blocked', data.funnel.blocked],
                ['Ready for confirmation', data.funnel.ready],
                ['Confirmed', data.funnel.confirmed],
              ].map(([stage, count]) => <li key={stage}>
                <div><span>{stage}</span><strong>{count} / {data.funnel.attempted}</strong></div>
                <progress aria-label={String(stage)} value={Number(count)} max={Math.max(1, data.funnel.attempted)} />
              </li>)}
            </ul>
            <div className="ad-card-actions">
              <button className="ad-text-button ad-inline" type="button" onClick={openAttempts}>Review planning attempts <ArrowRight size={15} aria-hidden="true" /></button>
              <button className="ad-text-button ad-inline" type="button" onClick={openReview}>Open review queue <ArrowRight size={15} aria-hidden="true" /></button>
            </div>
          </div>
        </section>
        <section className="ad-card">
          <div className="ad-content">
            <h3><Database aria-hidden="true" />Data coverage</h3>
            <dl className="ad-facts">
              <div><dt>Approved cases</dt><dd>{data.data.approved}</dd></div>
              <div><dt>Rejected cases</dt><dd>{data.data.rejected}</dd></div>
              <div><dt>Confirmed job sheets</dt><dd>{data.data.confirmedSheets}</dd></div>
              <div><dt>Tasks in job sheets</dt><dd>{data.data.sheetTasks}</dd></div>
              <div><dt>Reusable templates</dt><dd>{data.data.templates}</dd></div>
              <div><dt>Demo completions</dt><dd>{data.data.demoCompletions}</dd></div>
              <div><dt>Recorded completions</dt><dd>{data.data.recordedCompletions}</dd></div>
            </dl>
            <button className="ad-text-button ad-inline" type="button" onClick={openSheets}>View job sheets <ArrowRight size={15} aria-hidden="true" /></button>
          </div>
        </section>
        <section className="ad-card">
          <div className="ad-content">
            <h3>Work domains in captured cases</h3>
            {data.data.domains.length ? <dl className="ad-facts">
              {data.data.domains.map(({ domain, count }) => <div key={domain}><dt>{label(domain)}</dt><dd>{count}</dd></div>)}
            </dl> : <p className="ad-muted">Domain counts will appear after Doneeo captures plans.</p>}
          </div>
        </section>
        <section className="ad-card">
          <div className="ad-content">
            <h3><BrainCircuit aria-hidden="true" />Active model</h3>
            <p className="ad-learning-model-version"><code>{data.model.version}</code></p>
            <p className="ad-muted">{data.model.trainingExamples} examples in the current model.</p>
          </div>
        </section>
      </div>
    </>}
  </ViewState>;
}

type RequestedAction = NonNullable<LearningCase['features']['actions']>[number];
export function PlanActionComparison({ expected, planned, missing = [], issues = [], questionIds = [] }: {
  expected: RequestedAction[]; planned: LearningTask[]; missing?: RequestedAction[]; issues?: string[]; questionIds?: string[];
}) {
  return <>
    <div className="ad-learning-columns ad-learning-comparison">
      <section className="ad-card ad-content">
        <h3>Recognized request</h3>
        {expected.length ? <ol>{expected.map((item, index) => <li key={index}>
          <strong>{actionLabel(item.action)}</strong>
          {item.itemIds.length > 0 && <small>{item.itemIds.map(label).join(', ')}</small>}
          {item.afterPrevious && <small>After the previous action</small>}
        </li>)}</ol> : <p className="ad-muted">No recognized action recorded.</p>}
      </section>
      <section className="ad-card ad-content">
        <h3>Planner output</h3>
        {planned.length ? <ol>{planned.map((task, index) => <li key={index}>
          <strong>{task.domain ? label(task.domain) : 'Task'}</strong>
          {task.phaseActions?.length ? <small>{task.phaseActions.map(actionLabel).join(' → ')}</small> : null}
          <small>{[
            task.minimumCrew && (task.minimumCrew + (task.minimumCrew === 1 ? ' worker minimum' : ' workers minimum')),
            task.qualification && label(task.qualification),
            task.handoffRequired && 'Handoff required',
            task.estimatedMinutes !== undefined && task.estimatedMinutes !== null ? task.estimatedMinutes + ' min estimated' : '',
          ].filter(Boolean).join(' · ')}</small>
        </li>)}</ol> : <p className="ad-muted">No planned tasks recorded.</p>}
      </section>
    </div>
    {(missing.length > 0 || issues.length > 0 || questionIds.length > 0) && <div className="ad-learning-columns ad-learning-comparison">
      <section className="ad-card ad-content">
        <h3>Planning findings</h3>
        <ul>
          {missing.map((action, index) => <li key={'missing-' + index}>
            Missing executable step · {actionLabel(action.action)}{action.itemIds.length > 0 && ' · ' + action.itemIds.map(label).join(', ')}
          </li>)}
          {issues.map((issue, index) => <li key={'issue-' + index}>{label(issue.replaceAll('.', ' '))}</li>)}
          {!missing.length && !issues.length && <li>None recorded.</li>}
        </ul>
      </section>
      <section className="ad-card ad-content">
        <h3>Open questions</h3>
        {questionIds.length ? <ul>{questionIds.map((question, index) => <li key={index}>{label(question)}</li>)}</ul>
          : <p className="ad-muted">None recorded.</p>}
      </section>
    </div>}
  </>;
}

const stages: Record<PlanningAttempt['stage'], { title: string; tone: 'plain' | 'waiting' | 'warning' | 'ok' }> = {
  needs_information: { title: 'Needs information', tone: 'waiting' },
  blocked: { title: 'Blocked', tone: 'warning' },
  ready: { title: 'Ready for confirmation', tone: 'plain' },
  confirmed: { title: 'Confirmed', tone: 'ok' },
};

export function LearningAttemptPanel() {
  const [page, setPage] = useState(1);
  const [stage, setStage] = useState<PlanningAttempt['stage']>();
  const [selectedId, setSelectedId] = useState<string>();
  const load = useCallback(() => adminApi.learningAttempts(page, stage), [page, stage]);
  const { data, ...request } = useAdminData(load);
  const selected = data?.cases.find(record => record.caseId === selectedId);
  const movePage = (next: number) => { setPage(next); setSelectedId(undefined); };
  return <ViewState {...request}>
    {data && <div className="ad-learning-stack">
      <section className="ad-card">
        <div className="ad-card-heading"><div><h2>Planning attempts</h2><p>Review incomplete and confirmed plans without customer details.</p></div>
          <select aria-label="Planning stage" value={stage ?? ''} onChange={event => {
            setStage(event.target.value ? event.target.value as PlanningAttempt['stage'] : undefined);
            movePage(1);
          }}>
            <option value="">All stages</option>
            {(Object.keys(stages) as PlanningAttempt['stage'][]).map(value => <option key={value} value={value}>{stages[value].title}</option>)}
          </select>
        </div>
        {data.cases.length ? <ul className="ad-overview-orders">{data.cases.map(record => <li key={record.caseId}>
          <div className="ad-learning-row-heading">
            <button className="ad-text-button" type="button" aria-pressed={selectedId === record.caseId}
              onClick={() => setSelectedId(record.caseId)}>
              {record.expected.map(({ action }) => actionLabel(action)).join(' → ') || 'Planning request'}
            </button>
            <small>{adminDate(record.updatedAt)}{record.questionIds.length > 0 ? ' · ' + record.questionIds.length + ' open questions' : ''}</small>
          </div>
          <Status text={stages[record.stage].title} tone={stages[record.stage].tone} />
        </li>)}</ul> : <Empty title="No planning attempts yet" />}
        {(data.page > 1 || data.total > data.pageSize) && <Pagination page={data.page}
          previous={data.page > 1 ? () => movePage(data.page - 1) : undefined}
          next={data.page * data.pageSize < data.total ? () => movePage(data.page + 1) : undefined} />}
      </section>
      {selected && <section className="ad-card">
        <div className="ad-card-heading">
          <div><h2>Attempt details</h2><p>Case {selected.caseId.slice(0, 12)}</p></div>
          <Status text={stages[selected.stage].title} tone={stages[selected.stage].tone} />
        </div>
        <PlanActionComparison expected={selected.expected} planned={selected.planned}
          missing={selected.missing} issues={selected.issues} questionIds={selected.questionIds} />
        {selected.details && <div className="ad-content">
          <details className="ad-learning-details">
            <summary>Attempt diagnostics</summary>
            <dl className="ad-facts">
              <div><dt>Scope coverage</dt><dd>{selected.details.coverageAssessed
                ? selected.details.expectedCount - selected.details.missingCount + ' / ' + selected.details.expectedCount
                : 'Pending'}</dd></div>
              <div><dt>Incomplete tasks</dt><dd>{selected.details.incompleteTaskCount}</dd></div>
              <div><dt>Required questions</dt><dd>{selected.details.requiredQuestionCount}</dd></div>
              <div><dt>Questions answered</dt><dd>{selected.details.answeredQuestionIds.map(label).join(', ') || 'None recorded'}</dd></div>
              <div><dt>Route stops</dt><dd>{selected.details.routeStopCount}</dd></div>
              <div><dt>Schedule provided</dt><dd>{selected.details.scheduleProvided ? 'Yes' : 'No'}</dd></div>
              {selected.details.risk && <div><dt>Risk level</dt><dd>{label(selected.details.risk)}</dd></div>}
              {selected.details.architect && <div><dt>Architect result</dt><dd>{label(selected.details.architect)}</dd></div>}
              {selected.details.modelVersion && <div><dt>Classifier version</dt><dd>{selected.details.modelVersion}</dd></div>}
            </dl>
          </details>
        </div>}
      </section>}
    </div>}
  </ViewState>;
}
