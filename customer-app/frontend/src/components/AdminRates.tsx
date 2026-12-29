import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { dateKey, money } from '../lib/executor';
import { AdminError, Empty, useAdminAction, useAdminData, ViewState } from './AdminCommon';

type RateKind = 'labor_default' | 'customer_benchmark' | 'worker_wage' | 'rental_benchmark';

type Rate = {
  id: string;
  version: string;
  kind: RateKind;
  category: string;
  label: string;
  region: string;
  currency: 'CAD';
  unit: 'hour' | 'day' | 'week' | 'weekend' | 'visit';
  lowCents: number;
  highCents: number;
  minimumMinutes: number | null;
  sourceName: string | null;
  sourceUrl: string | null;
  observedOn: string;
  notes: string;
};
type RateUnit = Rate['unit'];
type Editor = { kind: RateKind; rate?: Rate };

const ratesPath = '/api/admin/rates';
const unitsByKind: Record<RateKind, readonly RateUnit[]> = {
  labor_default: ['hour', 'visit'],
  customer_benchmark: ['hour', 'visit'],
  worker_wage: ['hour'],
  rental_benchmark: ['hour', 'day', 'week', 'weekend'],
};

const sections = [
  { kind: 'labor_default', title: 'Job-type and labour rates', description: 'Pilot customer estimate rates.' },
  { kind: 'customer_benchmark', title: 'Published customer prices', description: 'Compare posted starting prices and service minimums.' },
  { kind: 'worker_wage', title: 'Worker wage benchmarks', description: 'Published employee wages for comparing worker pay.' },
  { kind: 'rental_benchmark', title: 'Equipment rental rates', description: 'Supplier and reference prices. Confirm availability and the full cost with the supplier.' },
] as const;

const loadRates = () => api<Rate[]>(ratesPath);

const observedDate = new Intl.DateTimeFormat('en-CA', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});

function displayRate(rate: Rate) {
  const low = money(rate.lowCents);
  const price = rate.lowCents === rate.highCents ? low : `${low}–${money(rate.highCents)}`;
  const unit = rate.kind === 'labor_default' && rate.unit === 'visit' ? 'job or visit' : rate.unit;
  return `${price} / ${unit}`;
}

function rateDraft(kind: RateKind, rate?: Rate) {
  return {
    label: rate?.label ?? '', category: rate?.category ?? '', region: rate?.region ?? 'Montréal',
    unit: String(rate?.unit ?? (kind === 'rental_benchmark' ? 'day' : 'hour')),
    low: rate ? (rate.lowCents / 100).toFixed(2) : '',
    high: rate && rate.highCents !== rate.lowCents ? (rate.highCents / 100).toFixed(2) : '',
    minimum: rate?.minimumMinutes?.toString() ?? '', sourceName: rate?.sourceName ?? '', sourceUrl: rate?.sourceUrl ?? '',
    observedOn: rate?.observedOn ?? dateKey(Date.now(), 'America/Toronto'), notes: rate?.notes ?? '',
  };
}

type RateDraft = ReturnType<typeof rateDraft>;

function dollarsToCents(value: string) {
  const amount = value.trim().replace(',', '.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || Number(amount) > 100_000) {
    throw new Error('Enter a rate between $0 and $100,000 with up to two decimal places.');
  }
  return Math.round(Number(amount) * 100);
}

function RateEditor({ editor, close, saved, refreshed }: {
  editor: Editor; close: () => void; saved: (rate: Rate) => void; refreshed: (rate: Rate) => void;
}) {
  const { kind } = editor;
  const rental = kind === 'rental_benchmark';
  const [baseline, setBaseline] = useState(editor.rate);
  const [draft, setDraft] = useState(() => rateDraft(kind, editor.rate));
  const [operationId] = useState(() => editor.rate ? undefined : crypto.randomUUID());
  const [conflict, setConflict] = useState(false);
  const [status, setStatus] = useState('');
  const labelInput = useRef<HTMLInputElement>(null);
  const action = useAdminAction();
  const units = new Set([...unitsByKind[kind], ...(baseline ? [baseline.unit] : [])]);

  useEffect(() => { labelInput.current?.focus(); }, []);

  function set(field: keyof RateDraft, value: string) {
    setDraft(current => ({ ...current, [field]: value }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (action.busy || conflict) return;
    setStatus('');
    void action.run(async () => {
      const lowCents = dollarsToCents(draft.low);
      const highCents = draft.high.trim() ? dollarsToCents(draft.high) : null;
      if (highCents !== null && highCents < lowCents) throw new Error('The upper rate must be at least the base rate.');
      const sourceUrl = draft.sourceUrl.trim();
      if (sourceUrl && !sourceUrl.toLowerCase().startsWith('https://')) throw new Error('Enter a secure source link beginning with https://.');

      try {
        const result = await api<Rate>(baseline ? `${ratesPath}/${encodeURIComponent(baseline.id)}` : ratesPath, {
          version: baseline?.version, operationId, kind, category: draft.category.trim(), label: draft.label.trim(),
          region: draft.region.trim(), unit: draft.unit, lowCents, highCents,
          minimumMinutes: draft.minimum ? Number(draft.minimum) : null,
          sourceName: draft.sourceName.trim(), sourceUrl, observedOn: draft.observedOn, notes: draft.notes.trim(),
        });
        saved(result);
      } catch (error) {
        if (baseline && error instanceof ApiError && error.status === 409) setConflict(true);
        throw error;
      }
    });
  }

  function reloadVersion() {
    if (!baseline) return;
    void action.run(async () => {
      const latest = (await loadRates()).find(rate => rate.id === baseline.id);
      if (!latest) throw new Error('This rate is no longer in the catalog.');
      const previous = rateDraft(kind, baseline);
      const next = rateDraft(kind, latest);
      for (const field of Object.keys(draft) as (keyof RateDraft)[]) {
        if (draft[field] !== previous[field]) next[field] = draft[field];
      }
      setDraft(next);
      setBaseline(latest);
      refreshed(latest);
      setConflict(false);
      setStatus('Latest version loaded. Review your edits before saving.');
    });
  }

  return <section className="ad-card ad-content ad-section ad-rate-editor" aria-labelledby="ad-rate-editor-heading">
    <h2 id="ad-rate-editor-heading">{baseline ? 'Edit rate' : rental ? 'Add equipment rate' : 'Add job-type rate'}</h2>
    <form onSubmit={submit}>
      <fieldset className="ad-form-grid" disabled={action.busy}>
        <label>{rental ? 'Equipment name or model' : kind === 'labor_default' ? 'Job type' : 'Role or service'}
          <input ref={labelInput} required maxLength={180} value={draft.label} onChange={event => set('label', event.target.value)} />
        </label>
        <label>Category<input required maxLength={100} value={draft.category} onChange={event => set('category', event.target.value)} /></label>
        <label>Region<input required maxLength={120} value={draft.region} onChange={event => set('region', event.target.value)} /></label>
        <label>Billing interval<select value={draft.unit} onChange={event => set('unit', event.target.value)}>
          {[...units].map(unit => <option value={unit} key={unit}>{unit === 'visit' && kind === 'labor_default' ? 'Per job or visit' : `Per ${unit}`}</option>)}
        </select></label>
        <label>Base rate (CAD)<input required inputMode="decimal" maxLength={12} value={draft.low} onChange={event => set('low', event.target.value)} /></label>
        <label>Upper rate (CAD, optional)<input inputMode="decimal" maxLength={12} value={draft.high} onChange={event => set('high', event.target.value)} /></label>
        <label>Minimum minutes (optional)<input type="number" min="1" step="1" value={draft.minimum} onChange={event => set('minimum', event.target.value)} /></label>
        <label>Rate date<input type="date" required value={draft.observedOn} onChange={event => set('observedOn', event.target.value)} /></label>
        <label>{rental ? 'Supplier or source (optional)' : 'Source name (optional)'}
          <input maxLength={140} value={draft.sourceName} onChange={event => set('sourceName', event.target.value)} />
        </label>
        <label>Source link (optional)<input type="url" maxLength={600} value={draft.sourceUrl} onChange={event => set('sourceUrl', event.target.value)} /></label>
        <label className="ad-form-wide">Notes (optional)<textarea rows={2} maxLength={600} value={draft.notes} onChange={event => set('notes', event.target.value)} /></label>
        {status && <p className="ad-notice ad-form-wide" role="status">{status}</p>}
        {action.error && <div className="ad-form-wide"><AdminError text={action.error} /></div>}
        <div className="ad-card-actions ad-form-wide">
          {conflict && <button type="button" className="ad-button ad-secondary" onClick={reloadVersion}>Load latest rate</button>}
          <button type="submit" className="ad-button ad-primary" disabled={conflict}>{action.busy ? 'Saving…' : 'Save rate'}</button>
          <button type="button" className="ad-button ad-secondary" onClick={close}>Cancel</button>
        </div>
      </fieldset>
    </form>
  </section>;
}

export function RatesView() {
  const { data, ...request } = useAdminData(loadRates);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [committed, setCommitted] = useState<Rate[]>([]);
  const [message, setMessage] = useState('');
  const editorTrigger = useRef<HTMLButtonElement>(null);
  const ratesById = new Map(data?.map(rate => [rate.id, rate]));
  for (const rate of committed) ratesById.set(rate.id, rate);
  const rows = [...ratesById.values()];

  function open(next: Editor, trigger: HTMLButtonElement) {
    editorTrigger.current = trigger;
    setMessage('');
    setEditor(next);
  }

  function close() {
    setEditor(null);
    requestAnimationFrame(() => editorTrigger.current?.focus());
  }

  function applyRate(rate: Rate) {
    setCommitted(current => [...current.filter(value => value.id !== rate.id), rate]);
  }

  return <ViewState {...request}>
    <div className="ad-card-actions">
      <button type="button" className="ad-button ad-primary" disabled={Boolean(editor)} onClick={event => open({ kind: 'labor_default' }, event.currentTarget)}>
        <Plus size={16} aria-hidden="true" />Add job-type rate
      </button>
      <button type="button" className="ad-button ad-secondary" disabled={Boolean(editor)} onClick={event => open({ kind: 'rental_benchmark' }, event.currentTarget)}>
        <Plus size={16} aria-hidden="true" />Add equipment rate
      </button>
    </div>
    {editor && <RateEditor key={editor.rate?.id ?? editor.kind} editor={editor} close={close} refreshed={applyRate} saved={rate => {
      applyRate(rate);
      setMessage(`Saved ${rate.label}.`);
      close();
    }} />}
    {message && <p className="ad-success ad-section" role="status">{message}</p>}
    {rows.length ? sections.map(({ kind, title, description }) => {
      const rates = rows.filter(rate => rate.kind === kind);
      if (!rates.length) return null;
      const titleId = `ad-rates-${kind}`;
      return <section className="ad-card ad-section" aria-labelledby={titleId} key={kind}>
        <div className="ad-card-heading"><div><h2 id={titleId}>{title}</h2><p>{description}</p></div></div>
        <div className="ad-table-scroll" tabIndex={0} role="region" aria-labelledby={titleId}>
          <table className="ad-table">
            <thead><tr>
              <th scope="col">Role or equipment</th>
              <th scope="col" className="ad-number">Rate (CAD)</th>
              <th scope="col">Source and date</th>
              <th scope="col">Conditions</th>
              <th scope="col">Actions</th>
            </tr></thead>
            <tbody>{rates.map(rate => <tr key={rate.id}>
              <td><strong>{rate.label}</strong><small>{rate.category} · {rate.region}</small></td>
              <td className="ad-number"><strong>{displayRate(rate)}</strong></td>
              <td>
                {rate.sourceUrl?.toLowerCase().startsWith('https://')
                  ? <a className="ad-text-button" href={rate.sourceUrl} target="_blank" rel="noreferrer">{rate.sourceName || 'Source'}</a>
                  : rate.sourceName && <strong>{rate.sourceName}</strong>}
                <small><time dateTime={rate.observedOn}>{observedDate.format(new Date(rate.observedOn))}</time></small>
              </td>
              <td>
                {rate.minimumMinutes && <strong>{rate.minimumMinutes}-minute minimum</strong>}
                {rate.notes && <small>{rate.notes}</small>}
              </td>
              <td><button type="button" className="ad-button ad-secondary" aria-label={`Edit ${rate.label}`} disabled={Boolean(editor)}
                onClick={event => open({ kind, rate }, event.currentTarget)}>Edit</button></td>
            </tr>)}</tbody>
          </table>
        </div>
      </section>;
    }) : <Empty title="No rates in the catalog" />}
  </ViewState>;
}
