import { useCallback, useRef, useState, type FormEvent } from 'react';
import { BookOpenCheck, BrainCircuit, Download, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { adminApi, learningActions, type LearningAction, type LearningCase, type LearningExample, type LearningStatus } from '../lib/admin-api';
import { ApiError } from '../lib/api';
import { AdminError, Empty, Pagination, Status, ViewState, adminDate, label, useAdminAction, useAdminData } from './AdminCommon';
import { actionLabel, LearningAttemptPanel, LearningOverviewPanel, PlanActionComparison } from './AdminLearningPanels';
import { downloadLearningFile, LearningSheetsPanel, LearningSimulationPanel, type LoadedJobSheets } from './AdminLearningTools';
import './AdminLearningWorkbench.css';

const filters = [
  { status: 'pending', title: 'Needs review' },
  { status: 'approved', title: 'Approved' },
  { status: 'rejected', title: 'Rejected' },
] as const;

function completionLabel(record: LearningCase) {
  if (record.completionSource === 'sample_checkpoints') return 'Demo completion';
  if (record.completedAt) return 'Completion recorded';
  return 'Plan confirmed';
}

function caseSummary(record: LearningCase) {
  const actions = record.features.actions?.map(({ action, itemIds }) =>
    [actionLabel(action), itemIds.map(label).join(', ')].filter(Boolean).join(' · ')) ?? [];
  if (actions.length > 0) return actions.join(' → ');
  return record.features.tasks?.flatMap(task => task.domain ? [label(task.domain)] : []).join(', ') || 'Planning case';
}

type DraftExample = { id: number; text: string; action: LearningAction | '' };

function LearningReview({ record, onReviewed }: { record: LearningCase; onReviewed: (decision: LearningStatus) => void }) {
  const action = useAdminAction();
  const nextId = useRef(1);
  const [examples, setExamples] = useState<DraftExample[]>([{ id: 0, text: '', action: '' }]);
  const ready = examples.every(row => row.text.trim().length >= 4 && row.action !== '');

  function updateExample(id: number, updated: Partial<Omit<DraftExample, 'id'>>) {
    setExamples(rows => rows.map(row => row.id === id ? { ...row, ...updated } : row));
  }

  function review(decision: 'approved' | 'rejected') {
    const approved = examples.flatMap<LearningExample>(row => row.action && row.text.trim()
      ? [{ action: row.action, text: row.text.trim() }] : []);
    if (decision === 'approved' && !ready) return;
    void action.run(async () => {
      await adminApi.reviewLearningCase(record.caseId, decision, decision === 'approved' ? approved : []);
      onReviewed(decision);
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    review('approved');
  }

  if (record.reviewStatus !== 'pending') {
    return <div className="ad-content ad-vertical-form">
      {!!record.examples?.length && <>
        <h3>Reviewed examples</h3>
        <ul className="ad-stacked-list">
          {record.examples.map((row, index) => <li key={index}><span>{row.text}</span><Status text={actionLabel(row.action)} /></li>)}
        </ul>
      </>}
      <AdminError text={action.error} />
      <button type="button" className="ad-button ad-secondary" disabled={action.busy} onClick={() => void action.run(async () => {
        await adminApi.reopenLearningCase(record.caseId);
        onReviewed('pending');
      })}><RotateCcw size={16} aria-hidden="true" />{action.busy ? 'Reopening…' : 'Reopen for review'}</button>
    </div>;
  }

  return <form className="ad-content ad-vertical-form" onSubmit={submit}>
    <h3><BookOpenCheck aria-hidden="true" />Add training examples</h3>
    <p className="ad-muted">Write a short, anonymized phrase for each outcome you verified. Use general descriptions and omit names, addresses, contact details and access codes.</p>
    {examples.map((row, index) => <div className="ad-document ad-vertical-form" key={row.id}>
      <label>Example {index + 1}
        <textarea value={row.text} onChange={event => updateExample(row.id, { text: event.target.value })}
          maxLength={500} minLength={4} rows={2} required placeholder="I need the flat-pack shelf put together." />
      </label>
      <label>Correct action
        <select value={row.action} required onChange={event => updateExample(row.id, { action: event.target.value as DraftExample['action'] })}>
          <option value="">Choose an action</option>
          {learningActions.map(value => <option key={value} value={value}>{actionLabel(value)}</option>)}
        </select>
      </label>
      {examples.length > 1 && <div className="ad-card-actions"><button className="ad-button ad-secondary" type="button"
        onClick={() => setExamples(rows => rows.filter(candidate => candidate.id !== row.id))}>
        <Trash2 size={15} aria-hidden="true" />Remove example {index + 1}
      </button></div>}
    </div>)}
    <AdminError text={action.error} />
    <div className="ad-card-actions">
      <button className="ad-button ad-primary" type="submit" disabled={!ready || action.busy}>
        {action.busy ? 'Saving review…' : 'Approve examples'}
      </button>
      <button className="ad-button ad-secondary" type="button" disabled={examples.length >= 8 || action.busy}
        onClick={() => {
          const row: DraftExample = { id: nextId.current++, text: '', action: '' };
          setExamples(rows => [...rows, row]);
        }}><Plus size={16} aria-hidden="true" />Add another example</button>
      <button className="ad-button ad-secondary" type="button" disabled={action.busy}
        onClick={() => review('rejected')}>Reject case</button>
    </div>
  </form>;
}

function LearningCaseReview({ onCasesChanged }: { onCasesChanged: () => void }) {
  const [query, setQuery] = useState<{status: LearningStatus; page: number}>({ status: 'pending', page: 1 });
  const { status } = query;
  const [selectedId, setSelectedId] = useState<string>();
  const [notice, setNotice] = useState('');
  const exportAction = useAdminAction();
  const importAction = useAdminAction();
  const load = useCallback(async () => {
    try {
      return await adminApi.learningQueue(query.status, query.page);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        throw new Error('This Doneeo server does not have the Learning update. Restart the updated Doneeo services and then reopen Learning.');
      }
      throw error;
    }
  }, [query]);
  const { data, ...request } = useAdminData(load);
  const selected = data?.cases.find(row => row.caseId === selectedId);

  function handleReviewed(decision: LearningStatus) {
    setSelectedId(undefined);
    setNotice(decision === 'pending' ? 'Case reopened for review.'
      : decision === 'approved' ? 'Examples approved for the next training run.' : 'Case excluded from training.');
    setQuery(current => decision === 'pending' ? { status: 'pending', page: 1 } : { ...current });
    onCasesChanged();
  }

  function backfillCases() {
    void importAction.run(async () => {
      const { imported, more } = await adminApi.backfillLearningCases();
      setNotice(imported
        ? imported + (imported === 1 ? ' older plan added to review.' : ' older plans added to review.')
          + (more ? ' Import another batch to find more older plans.' : '')
        : 'No older confirmed plans to import.');
      setQuery({ status: 'pending', page: 1 });
      setSelectedId(undefined);
      onCasesChanged();
    });
  }

  function exportExamples() {
    void exportAction.run(async () => {
      const parts: string[] = [];
      let count = 0;
      let cursor: string | undefined;
      do {
        const page = await adminApi.exportLearningExamples(cursor);
        if (cursor && cursor === page.nextCursor) throw new Error('The export could not advance. Try again.');
        if (page.examples.length) parts.push(page.examples.map(row => JSON.stringify(row)).join('\n') + '\n');
        count += page.examples.length;
        cursor = page.nextCursor;
      } while (cursor);
      if (!count) {
        setNotice('Approve examples before exporting a training file.');
        return;
      }
      downloadLearningFile(parts, 'doneeo-reviewed-actions.jsonl', 'application/x-ndjson');
      setNotice(count + (count === 1 ? ' approved example exported.' : ' approved examples exported.'));
    });
  }

  return <ViewState {...request}>
    {data && <div className="ad-learning-stack">
      <div className="ad-order-grid">
        <section className="ad-card" aria-label="Learning case queue">
          <div className="ad-card-heading"><h2>Learning cases</h2></div>
          <div className="ad-filters">
            <select aria-label="Review status" value={status} onChange={event => {
              setQuery({ status: event.target.value as LearningStatus, page: 1 });
              setSelectedId(undefined);
            }}>{filters.map(filter => <option key={filter.status} value={filter.status}>{filter.title} ({data.counts[filter.status]})</option>)}</select>
            <button type="button" className="ad-button ad-secondary" disabled={importAction.busy} onClick={backfillCases}>
              {importAction.busy ? 'Importing…' : 'Import older plans'}
            </button>
          </div>
          {importAction.error && <div className="ad-content"><AdminError text={importAction.error} /></div>}
          {data.cases.length ? <ul className="ad-overview-orders">
            {data.cases.map(record => <li key={record.caseId}>
              <div>
                <button type="button" className="ad-text-button" aria-pressed={record.caseId === selectedId}
                  onClick={() => setSelectedId(record.caseId)}>{caseSummary(record)}</button>
                <small>{adminDate(record.confirmedAt)}{record.features.recurrence?.recurring ? ' · Recurring' : ''}</small>
              </div>
              <Status text={completionLabel(record)} tone={record.completionSource === 'sample_checkpoints' ? 'waiting' : 'plain'} />
            </li>)}
          </ul> : <Empty title="No cases here">Newly confirmed plans appear under Needs review.</Empty>}
          {(data.page > 1 || data.total > data.pageSize) && <Pagination page={data.page}
            previous={data.page > 1 ? () => { setQuery({ status, page: data.page - 1 }); setSelectedId(undefined); } : undefined}
            next={data.page * data.pageSize < data.total ? () => { setQuery({ status, page: data.page + 1 }); setSelectedId(undefined); } : undefined} />}
        </section>
        <section className="ad-card" aria-label="Model training">
          <div className="ad-content">
            <h3><BrainCircuit aria-hidden="true" />Training export</h3>
            <p className="ad-learning-model-version">Active model <code>{data.model.version}</code></p>
            <p className="ad-muted">Export reviewed examples for local training. Compare the candidate with the active model before adopting it.</p>
            <button type="button" className="ad-button ad-secondary"
              disabled={exportAction.busy || (data.counts.approved === 0 && !data.approvedSheetExamples)}
              onClick={exportExamples}><Download size={16} aria-hidden="true" />{exportAction.busy ? 'Exporting…' : 'Export approved examples'}</button>
            <AdminError text={exportAction.error} />
            {notice && <p role="status" className="ad-muted">{notice}</p>}
          </div>
        </section>
      </div>
      {selected && <section className="ad-card" aria-label="Selected learning case">
          <div className="ad-card-heading">
            <div><h2>{caseSummary(selected)}</h2><p>Case {selected.caseId.slice(0, 12)}</p></div>
            <Status text={completionLabel(selected)} tone={selected.completionSource === 'sample_checkpoints' ? 'waiting' : 'plain'} />
          </div>
          <PlanActionComparison expected={selected.features.actions ?? []} planned={selected.features.tasks ?? []} />
          <LearningReview key={selected.caseId} record={selected} onReviewed={handleReviewed} />
      </section>}
    </div>}
  </ViewState>;
}

const panels = [
  { key: 'overview', title: 'Overview' },
  { key: 'review', title: 'Case review' },
  { key: 'sheets', title: 'Job sheets' },
  { key: 'simulation', title: 'Simulation' },
] as const;
type Panel = typeof panels[number]['key'];

export function LearningView() {
  const [panel, setPanel] = useState<Panel>('overview');
  const [opened, setOpened] = useState<Panel[]>(['overview']);
  const [reviewMode, setReviewMode] = useState<'queue' | 'attempts'>('queue');
  const [overviewRevision, setOverviewRevision] = useState(0);
  const [loaded, setLoaded] = useState<LoadedJobSheets | null>(null);
  const refreshOverview = () => setOverviewRevision(value => value + 1);
  const navigate = (next: Panel) => {
    setPanel(next);
    setOpened(current => current.includes(next) ? current : [...current, next]);
  };
  const openReview = (mode: 'queue' | 'attempts') => {
    setReviewMode(mode);
    navigate('review');
  };
  return <>
    <nav className="ad-card ad-learning-nav" aria-label="Learning workspace">
      {panels.map(item => <button type="button" className="ad-button ad-secondary" key={item.key}
        aria-pressed={panel === item.key} onClick={() => navigate(item.key)}>{item.title}</button>)}
    </nav>
    <div hidden={panel !== 'overview'}>
      <LearningOverviewPanel key={overviewRevision} openReview={() => openReview('queue')}
        openAttempts={() => openReview('attempts')} openSheets={() => navigate('sheets')} />
    </div>
    {opened.includes('review') && <div hidden={panel !== 'review'}>
      <nav className="ad-learning-nav" aria-label="Review views">
        <button className="ad-button ad-secondary" type="button" aria-pressed={reviewMode === 'queue'}
          onClick={() => setReviewMode('queue')}>Review queue</button>
        <button className="ad-button ad-secondary" type="button" aria-pressed={reviewMode === 'attempts'}
          onClick={() => setReviewMode('attempts')}>Planning attempts</button>
      </nav>
      {reviewMode === 'queue' ? <LearningCaseReview onCasesChanged={refreshOverview} /> : <LearningAttemptPanel />}
    </div>}
    {opened.includes('sheets') && <div hidden={panel !== 'sheets'}>
      <LearningSheetsPanel loaded={loaded} setLoaded={setLoaded} openSimulation={() => navigate('simulation')}
        onImported={refreshOverview} />
    </div>}
    {opened.includes('simulation') && <div hidden={panel !== 'simulation'}>
      <LearningSimulationPanel loaded={loaded} openSheets={() => navigate('sheets')} />
    </div>}
  </>;
}
