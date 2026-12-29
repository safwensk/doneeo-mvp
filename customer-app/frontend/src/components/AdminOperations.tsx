import { useCallback, useState, type FormEvent } from 'react';
import { ArrowUpRight, CalendarDays, ClipboardList, MapPin, Package, Plus, ReceiptText, Users } from 'lucide-react';
import { adminApi, type Activity, type Equipment, type EquipmentFields, type QueueStatus, type WorkOrderDetail } from '../lib/admin-api';
import { money } from '../lib/executor';
import { adminDate, AdminError, DetailHeading, Empty, label, Pagination, SearchField, Status, useAdminAction, useAdminData, ViewState } from './AdminCommon';
import { OrderRentals } from './AdminRentals';
import { AdminPurchases } from './AdminPurchases';

const queueNames: Record<QueueStatus, string> = { open: 'Open', needs_attention: 'Needs attention', resolved: 'Resolved' };
const queueTones = { open: 'plain', needs_attention: 'warning', resolved: 'ok' } as const;
const orderPageSize = 200;
export const QueueStatusBadge = ({ status }: { status: QueueStatus }) => <Status text={queueNames[status]} tone={queueTones[status]} />;
const recordedExecution: Record<string, string> = {
  not_recorded: 'Execution not recorded', assignment_pending: 'Assignment pending', completed: 'Completion recorded',
};

export function OrdersView() {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [queue, setQueue] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(() => new URLSearchParams(window.location.hash.split('?')[1]).get('workCaseId'));
  const [revision, setRevision] = useState(0);
  const load = useCallback(() => adminApi.orders(new URLSearchParams({ q: search, queue, offset: String((page - 1) * orderPageSize) })),
    [search, queue, page, revision]);
  const { data, ...request } = useAdminData(load);
  const items = data ?? [];

  if (selected) return <OrderPanel key={selected} caseId={selected} onBack={() => {
    if (window.location.hash.includes('?')) window.location.hash = '#orders';
    setSelected(null);
    setRevision(value => value + 1);
  }} />;

  return <section className="ad-card" aria-label="Work order queue">
    <div className="ad-card-heading"><div><h2>Work order queue</h2><p>Follow requests from planning through completion and flag orders that need attention.</p></div></div>
    <form className="ad-filters" onSubmit={event => { event.preventDefault(); setSearch(q.trim()); setPage(1); }}>
      <SearchField value={q} onChange={setQ} placeholder="Search customer or reference" />
      <select aria-label="Support status" value={queue} onChange={event => { setQueue(event.target.value); setPage(1); }}>
        <option value="">All support statuses</option>
        {Object.entries(queueNames).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
      <button className="ad-button ad-secondary">Search</button>
    </form>
    <ViewState {...request}>
      {items.length ? <div className="ad-table-scroll"><table className="ad-table">
        <thead><tr><th>Job</th><th>Customer</th><th>Planning</th><th>Execution</th><th>Support</th><th>Updated</th><th><span className="ad-sr">Open work order</span></th></tr></thead>
        <tbody>{items.map(order => <tr key={order.workCaseId}>
          <td><button className="ad-text-button ad-request-title" onClick={() => setSelected(order.workCaseId)}>{order.title}</button><small>{order.reference || 'Request in planning'}</small></td>
          <td>{order.customerName}</td><td>{label(order.state)}</td>
          <td>{order.reference ? recordedExecution[order.executionStatus] ?? label(order.executionStatus) : '—'}</td>
          <td><QueueStatusBadge status={order.queueStatus} /></td>
          <td>{adminDate(order.updatedAt)}</td>
          <td><button className="ad-icon-button" aria-label={'Open order ' + (order.reference || order.title)} onClick={() => setSelected(order.workCaseId)}><ArrowUpRight size={17} /></button></td>
        </tr>)}</tbody>
      </table></div> : <Empty title="No work orders found">{search || queue ? 'Try a different search or filter.' : 'New customer requests will appear here.'}</Empty>}
      {data && (page > 1 || data.length === orderPageSize) && <Pagination page={page}
        previous={page > 1 ? () => setPage(value => value - 1) : undefined}
        next={data.length === orderPageSize ? () => setPage(value => value + 1) : undefined} />}
    </ViewState>
  </section>;
}

function OrderPanel({ caseId, onBack }: { caseId: string; onBack: () => void }) {
  const load = useCallback(() => adminApi.order(caseId), [caseId]);
  const { data, ...request } = useAdminData(load);
  const [updated, setUpdated] = useState<WorkOrderDetail | null>(null);
  const order = updated ?? data;
  return <div>
    <DetailHeading title={order?.title ?? 'Work order'} caption={order && [order.reference, order.customerName].filter(Boolean).join(' · ') || undefined}
      onBack={onBack} backLabel="Work order queue" />
    <ViewState {...request}>
      {order && <>
        <div className="ad-tag-row">
          <Status text={'Planning · ' + label(order.state)} />
          {order.reference && <Status text={recordedExecution[order.executionStatus] ?? label(order.executionStatus)} tone={order.executionStatus === 'completed' ? 'ok' : 'plain'} />}
          <QueueStatusBadge status={order.queueStatus} />
          {order.completedAt && <span>{adminDate(order.completedAt)}</span>}
        </div>
        <div className="ad-order-grid">
          <section className="ad-card ad-content">
            <h3><CalendarDays />Schedule and next action</h3>
            <p>{nextOrderAction(order)}</p>
            <dl className="ad-facts">
              <div><dt>Requested arrival</dt><dd>{order.schedule || 'Not recorded'}</dd></div>
              <div><dt>Completion deadline</dt><dd>{order.deadline || 'Not recorded'}</dd></div>
              <div><dt>Accepted schedule</dt><dd>Not recorded</dd></div>
              {order.estimatedMinutes !== null && <div><dt>Estimated duration</dt><dd>{order.estimatedMinutes} min</dd></div>}
              {order.teamSize !== null && <div><dt>Proposed crew size</dt><dd>{order.teamSize}</dd></div>}
              {order.vehicle && <div><dt>Vehicle requirement</dt><dd>{order.vehicle}</dd></div>}
            </dl>
          </section>
          <OrderSupport order={order} onUpdate={setUpdated} />
        </div>
        <div className="ad-detail-grid ad-section">
          <section className="ad-card ad-content">
            <h3><ClipboardList />{order.reference ? 'Work order scope' : 'Draft work plan'}</h3>
            {order.tasks.length ? <ol className="ad-task-list">{order.tasks.map((task, index) => <li key={index}>
              <strong>{task.title}</strong>
              <div className="ad-muted">{[
                task.assignedRole || (task.qualification && label(task.qualification)),
                task.minimumCrew !== null ? task.minimumCrew + ' minimum crew' : '',
                task.minutes !== null ? task.minutes + ' min estimated' : '',
              ].filter(Boolean).join(' · ')}</div>
              {task.completionGate && <div className="ad-muted">{task.completionGate}</div>}
              {task.steps.length > 0 && <ul>{task.steps.map((step, stepIndex) => <li key={stepIndex}>{step}</li>)}</ul>}
            </li>)}</ol> : <p className="ad-muted">The plan is still being prepared.</p>}
            {order.participation && <p><strong>Customer participation</strong><br />{order.participation}</p>}
            {order.timeline.length > 0 && <details className="ad-section">
              <summary>Planned execution and checkpoints ({order.timeline.length})</summary>
              <ol className="ad-task-list">{order.timeline.map((step, index) => <li key={index}>
                <strong>{step.title}</strong> {step.checkpoint && <Status text="Checkpoint" />}
                <div className="ad-muted">{[step.taskSequence === null ? '' : 'Task ' + step.taskSequence, step.minutes === null ? '' : step.minutes + ' min'].filter(Boolean).join(' · ')}</div>
                {step.description && <div>{step.description}</div>}
              </li>)}</ol>
            </details>}
          </section>
          <section className="ad-card ad-content">
            <h3><MapPin />Service locations and access</h3>
            {order.stops.length ? <ol className="ad-task-list">{order.stops.map((stop, index) => <li key={index}>
              <strong>{stop.location}</strong>
              {stop.actions.length > 0 && <ul>{stop.actions.map((action, actionIndex) => <li key={actionIndex}>{action}</li>)}</ul>}
              <div className="ad-muted">{[stop.floor, stop.elevator === null ? '' : stop.elevator ? 'Elevator available' : 'No elevator', stop.vehicleAccess].filter(Boolean).join(' · ')}</div>
              {stop.contactName && <div>Stop contact · {stop.contactName}</div>}
            </li>)}</ol> : <p className="ad-muted">No service location was saved for this request.</p>}
          </section>
        </div>
        <div className="ad-detail-grid ad-section">
          <section className="ad-card ad-content">
            <h3><Users />Proposed team</h3>
            {order.selectedTeam && <p><strong>{order.selectedTeam}</strong>{order.sampleTeam && ' · Sample proposal'}</p>}
            {order.team.length ? <ul className="ad-stacked-list">{order.team.map((person, index) => <li key={index}><strong>{person.name}</strong><span>{person.role}</span></li>)}</ul> : <p className="ad-muted">No proposal was saved on this request.</p>}
            {order.services.length > 0 && <ul className="ad-stacked-list">{order.services.map((service, index) => <li key={index}><div>
              <strong>{service.title}</strong>
              {[service.executors, service.tasks, service.arrival, service.departure, service.handoff].filter(Boolean).map((line, lineIndex) => <small key={lineIndex}>{line}</small>)}
            </div></li>)}</ul>}
            <p className="ad-muted ad-section">Accepted assignment · Not recorded</p>
          </section>
          <section className="ad-card ad-content">
            <h3><Package />Equipment and rentals</h3>
            {order.reference && <a className="ad-button ad-primary" href={rentalOrderLink(order.workCaseId)}>Manage order rentals <ArrowUpRight size={17} /></a>}
            {order.equipment.length ? <ul className="ad-stacked-list">{order.equipment.map((item, index) => <li key={index}>
              <div><strong>{item.name}</strong><small>{[
                item.customerSupplied ? 'Customer supplied' : item.source,
                item.quantity === null ? 'Quantity not recorded' : 'Qty ' + item.quantity,
                item.cost === null ? '' : 'Estimate ' + money(Math.round(item.cost * 100)),
              ].filter(Boolean).join(' · ')}</small>{item.status && <small>{item.status.includes('_') ? label(item.status) : item.status}</small>}</div>
              {order.reference && canFindRental(item) &&
                <a className="ad-button ad-secondary" href={rentalOrderLink(order.workCaseId, item.name, item.quantity)}>Find rental <ArrowUpRight size={16} /></a>}
            </li>)}</ul> : <p className="ad-muted">No equipment was saved for this request.</p>}
          </section>
        </div>
        <div className="ad-detail-grid ad-section">
          <section className="ad-card ad-content">
            <h3><ReceiptText />Charges</h3>
            {order.charges ? <>
              <p>Quote total · <strong>{order.charges.currency === 'CAD' ? money(Math.round(order.charges.total * 100)) : order.charges.total + ' ' + order.charges.currency}</strong></p>
              {!!order.charges.breakdown.length && <ul className="ad-stacked-list">{order.charges.breakdown.map((line, index) => <li key={index}>{line}</li>)}</ul>}
            </> : <p className="ad-muted">A quote total was not recorded on this work order.</p>}
            <p className="ad-muted">Payment status · Not recorded</p>
          </section>
        </div>
        {order.reference && <OrderRentals caseId={order.workCaseId} />}
        {order.reference && <AdminPurchases reference={order.reference} equipment={order.equipment}
          closed={['completed', 'closed', 'cancelled'].includes(order.executionStatus)} />}
      </>}
    </ViewState>
  </div>;
}

function nextOrderAction(order: WorkOrderDetail) {
  if (order.queueStatus === 'needs_attention') return 'Review the support notes and resolve the open issue.';
  if (order.executionStatus === 'completed') return 'Completion is recorded. Review any remaining support or rental follow-up.';
  if (!order.reference) return 'Review the request in planning before coordinating an order.';
  if (order.equipment.some(item => canFindRental(item))) return 'Review equipment coverage and linked reservations for the requested window.';
  return 'Confirm assignment and scheduling details when the team accepts.';
}

function canFindRental(item: WorkOrderDetail['equipment'][number]) {
  const source = item.source.trim().toLowerCase();
  return !item.customerSupplied && (source === 'rental' || !source);
}

function rentalOrderLink(order: string, item = '', quantity?: number | null) {
  const query = new URLSearchParams({ view: 'reservations', order });
  if (item) query.set('item', item);
  if (quantity && quantity > 0) query.set('quantity', String(quantity));
  return '#equipment?' + query;
}

function OrderSupport({ order, onUpdate }: { order: WorkOrderDetail; onUpdate: (updated: WorkOrderDetail) => void }) {
  const [queue, setQueue] = useState(order.queueStatus);
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  const action = useAdminAction();
  const changed = queue !== order.queueStatus || !!note.trim();
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!changed) return;
    setSaved(false);
    void action.run(async () => {
      onUpdate(await adminApi.updateOrder(order.workCaseId, queue, note.trim()));
      setNote('');
      setSaved(true);
    });
  }
  return <section className="ad-card ad-content">
    <h3>Support follow-up</h3>
    <form className="ad-vertical-form" onSubmit={submit}>
      <label>Support status<select value={queue} onChange={event => { setQueue(event.target.value as QueueStatus); setSaved(false); }}>
        {Object.entries(queueNames).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select></label>
      <label>Internal note<textarea value={note} rows={3} maxLength={800} onChange={event => { setNote(event.target.value); setSaved(false); }} /></label>
      <AdminError text={action.error} />
      {saved && <p className="ad-success" role="status">Support update saved.</p>}
      <button className="ad-button ad-primary" disabled={!changed || action.busy}>{action.busy ? 'Saving…' : 'Save support update'}</button>
    </form>
    {order.notes.length > 0 && <div className="ad-notes"><h4>Internal notes</h4>
      <ul>{order.notes.map((entry, index) => <li key={index}><small>{adminDate(entry.createdAt)}</small><p>{entry.text}</p></li>)}</ul>
    </div>}
  </section>;
}

export function EquipmentView() {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const [scope, setScope] = useState('active');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<Equipment | 'new' | null>(null);
  const [revision, setRevision] = useState(0);
  const load = useCallback(() => adminApi.equipment(new URLSearchParams({
    q: search, source, scope, offset: String((page - 1) * orderPageSize),
  })), [search, source, scope, page, revision]);
  const { data, ...request } = useAdminData(load);
  const items = data ?? [];

  if (editor) return <EquipmentEditor key={editor === 'new' ? 'new' : editor.id}
    item={editor === 'new' ? undefined : editor} onBack={() => setEditor(null)}
    onSave={() => { setEditor(null); setRevision(value => value + 1); }} />;

  return <section className="ad-card" aria-label="Stock records">
    <div className="ad-card-heading"><div><h2>Stock records</h2><p>Track internal stock and supplier references. Create a rental listing to reserve dated availability.</p></div>
      <div className="ad-card-actions">
        <a className="ad-button ad-secondary" href="#equipment?view=listings">Rental inventory <ArrowUpRight size={16} /></a>
        <button className="ad-button ad-primary" onClick={() => setEditor('new')}><Plus size={18} />Add equipment</button>
      </div>
    </div>
    <form className="ad-filters" onSubmit={event => { event.preventDefault(); setSearch(query.trim()); setPage(1); }}>
      <SearchField value={query} onChange={setQuery} placeholder="Search equipment or partner" />
      <select aria-label="Equipment source" value={source} onChange={event => { setSource(event.target.value); setPage(1); }}>
        <option value="">All sources</option><option value="owned">Owned</option><option value="rental">Rental</option>
      </select>
      <select aria-label="Inventory status" value={scope} onChange={event => { setScope(event.target.value); setPage(1); }}>
        <option value="active">Active</option><option value="archived">Archived</option><option value="all">All statuses</option>
      </select>
      <button className="ad-button ad-secondary">Search</button>
    </form>
    <ViewState {...request}>
      {items.length ? <div className="ad-table-scroll"><table className="ad-table">
        <thead><tr><th>Equipment</th><th>Source</th><th className="ad-number">Recorded quantity</th><th className="ad-number">Daily rate</th><th>Status</th><th><span className="ad-sr">Edit equipment</span></th></tr></thead>
        <tbody>{items.map(item => <tr key={item.id}>
          <td><button className="ad-text-button" onClick={() => setEditor(item)}>{item.name}</button><small>{item.category}</small></td>
          <td>{label(item.source)}{item.partner && <small>{item.partner}</small>}</td><td className="ad-number">{item.quantity}</td>
          <td className="ad-number">{item.source === 'rental' ? money(item.dailyRateCents) : '—'}</td>
          <td><Status text={item.active ? item.quantity === 0 ? 'Out of stock' : 'Active' : 'Archived'} tone={!item.active ? 'plain' : item.quantity ? 'ok' : 'warning'} /></td>
          <td className="ad-number"><button className="ad-icon-button" aria-label={'Edit ' + item.name} onClick={() => setEditor(item)}><ArrowUpRight size={17} /></button></td>
        </tr>)}</tbody>
      </table></div> : <Empty title="No equipment found">{search || source || scope === 'archived' ? 'Try a different search or filter.' : 'Add an owned item or a rental partner’s equipment to start your catalog.'}</Empty>}
      {page > 1 || items.length === orderPageSize ? <Pagination page={page}
        previous={page > 1 ? () => setPage(value => value - 1) : undefined}
        next={items.length === orderPageSize ? () => setPage(value => value + 1) : undefined} /> : null}
    </ViewState>
  </section>;
}

function EquipmentEditor({ item, onBack, onSave }: { item?: Equipment; onBack: () => void; onSave: () => void }) {
  const [draft, setDraft] = useState<EquipmentFields>(item ?? {
    name: '', category: '', source: 'owned', partner: '', quantity: 1, dailyRateCents: 0, notes: '', active: true,
  });
  const [rate, setRate] = useState(item ? String(item.dailyRateCents / 100) : '0');
  const action = useAdminAction();
  function set<K extends keyof EquipmentFields>(field: K, value: EquipmentFields[K]) {
    setDraft(previous => ({ ...previous, [field]: value }));
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const rental = draft.source === 'rental';
    void action.run(async () => {
      await adminApi.saveEquipment(item?.id, {
        ...draft, name: draft.name.trim(), category: draft.category.trim(), notes: draft.notes.trim(),
        partner: rental ? draft.partner.trim() : '', dailyRateCents: rental ? Math.round(Number(rate) * 100) : 0,
      });
      onSave();
    });
  }
  return <div>
    <DetailHeading title={item ? 'Edit ' + item.name : 'Add equipment'} onBack={onBack} backLabel="Stock records" />
    <section className="ad-card ad-content ad-equipment-form">
      <h3><Package />Inventory record</h3>
      <form className="ad-form-grid" onSubmit={submit}>
        <label>Equipment name<input value={draft.name} maxLength={100} required onChange={event => set('name', event.target.value)} /></label>
        <label>Category<input value={draft.category} maxLength={80} required onChange={event => set('category', event.target.value)} /></label>
        <label>Source<select value={draft.source} onChange={event => set('source', event.target.value as EquipmentFields['source'])}>
          <option value="owned">Owned inventory</option><option value="rental">Rental partner</option>
        </select></label>
        <label>Available quantity<input type="number" min="0" max="100000" step="1" value={draft.quantity} required onChange={event => set('quantity', Number(event.target.value))} /></label>
        {draft.source === 'rental' && <>
          <label>Rental partner<input value={draft.partner} maxLength={120} required onChange={event => set('partner', event.target.value)} /></label>
          <label>Daily rate (CAD)<input type="number" min="0" step="0.01" value={rate} required onChange={event => setRate(event.target.value)} /></label>
        </>}
        <label className="ad-form-wide">Internal notes<textarea value={draft.notes} rows={3} maxLength={800} onChange={event => set('notes', event.target.value)} /></label>
        {item && <label className="ad-check ad-form-wide"><input type="checkbox" checked={draft.active} onChange={event => set('active', event.target.checked)} />Active in the catalog</label>}
        <div className="ad-form-wide">
          <AdminError text={action.error} />
          <button className="ad-button ad-primary" disabled={action.busy || !draft.name.trim() || !draft.category.trim()}>{action.busy ? 'Saving…' : 'Save inventory record'}</button>
        </div>
      </form>
    </section>
  </div>;
}

export function ActivityList({ events }: { events: Activity[] }) {
  return events.length ? <ul className="ad-activity">{events.map(event => <li key={event.id}>
    <span className="ad-activity-mark" aria-hidden="true" />
    <div><strong>{label(event.action)}</strong><span>{event.targetLabel}</span>{event.detail && <p>{event.detail}</p>}{event.actor && <p>{event.actor}</p>}</div>
    <time dateTime={event.createdAt}>{adminDate(event.createdAt)}</time>
  </li>)}</ul> : <Empty title="No admin activity yet">Changes made from this workspace will be recorded here.</Empty>;
}

export function ActivityView() {
  const { data, ...request } = useAdminData(adminApi.activity);
  return <section className="ad-card" aria-label="Admin activity">
    <div className="ad-card-heading"><div><h2>Activity log</h2><p>Review recent inventory, provider, and support changes.</p></div></div>
    <ViewState {...request}><ActivityList events={data ?? []} /></ViewState>
  </section>;
}
