import { useCallback, useState, type FormEvent } from 'react';
import { ArrowUpRight, CalendarDays, ClipboardCheck, MapPin, ShieldCheck, Truck } from 'lucide-react';
import { adminApi, type Provider, type ProviderDetail, type Verification } from '../lib/admin-api';
import { documentLabels } from '../lib/executor';
import { adminDate, AdminError, DetailHeading, Empty, label, Pagination, SearchField, Status, useAdminAction, useAdminData, ViewState } from './AdminCommon';
import { ProviderEquipment } from './AdminProviderEquipment';
import { ProviderProximity } from './AdminProviderProximity';

const verificationText: Record<Verification, string> = {
  draft: 'Draft', pending: 'In review', needs_update: 'Needs update', verified: 'Verified',
};
const verificationTone = {
  draft: 'plain', pending: 'waiting', needs_update: 'warning', verified: 'ok',
} as const;
const roleName = (role: Provider['role']) => role === 'professional' ? 'Doneeo Pro' : role === 'helper' ? 'Doneeo Helper' : 'Role pending';
const pageSize = 20;

function ProviderStatus({ provider }: { provider: Provider }) {
  return <Status text={verificationText[provider.verificationStatus]} tone={verificationTone[provider.verificationStatus]} />;
}

export function PeopleView() {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [comparison, setComparison] = useState<Provider[]>([]);
  const [revision, setRevision] = useState(0);
  const load = useCallback(() => adminApi.providers(new URLSearchParams({
    q: search, role, status, page: String(page), limit: String(pageSize),
  })), [search, role, status, page, revision]);
  const { data, ...request } = useAdminData(load);
  const items = data?.items ?? [];

  function toggleComparison(provider: Provider) {
    setComparison(current => current.some(entry => entry.accountId === provider.accountId)
      ? current.filter(entry => entry.accountId !== provider.accountId)
      : current.length < 3 ? [...current, provider] : current);
  }

  if (selected) return <ProviderPanel key={selected} providerId={selected}
    onBack={() => { setSelected(null); setRevision(value => value + 1); }} />;

  return <section className="ad-card" aria-label="Provider directory">
    <div className="ad-card-heading">
      <div><h2>Provider directory</h2><p>Find helpers and pros by name, skill or service area.</p></div>
      <button type="button" className="ad-button ad-secondary" aria-expanded={compareOpen} onClick={() => setCompareOpen(open => !open)}>
        <MapPin size={16} aria-hidden="true" /> {compareOpen ? 'Close travel comparison' : 'Compare travel to a job'}
      </button>
    </div>
    {compareOpen && <ProviderProximity selected={comparison}
      onRemove={id => setComparison(current => current.filter(entry => entry.accountId !== id))}
      onOpen={setSelected} />}
    <form className="ad-filters" onSubmit={event => { event.preventDefault(); setSearch(q.trim()); setPage(1); }}>
      <SearchField value={q} onChange={setQ} placeholder="Search providers" />
      <select aria-label="Provider role" value={role} onChange={event => { setRole(event.target.value); setPage(1); }}>
        <option value="">All roles</option><option value="helper">Helpers</option><option value="professional">Pros</option>
      </select>
      <select aria-label="Verification status" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
        <option value="">All verification states</option>
        {Object.entries(verificationText).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
      <button className="ad-button ad-secondary">Search</button>
    </form>
    <ViewState {...request}>
      {items.length ? <>
        <div className="ad-table-scroll"><table className="ad-table">
          <thead><tr>{compareOpen && <th scope="col">Compare</th>}<th>Provider</th><th>Role and area</th><th>Verification</th><th>Matching</th><th className="ad-number">Active jobs</th><th><span className="ad-sr">Open profile</span></th></tr></thead>
          <tbody>{items.map(provider => <tr key={provider.accountId}>
            {compareOpen && <td><input className="ad-proximity-checkbox" type="checkbox" aria-label={'Compare ' + provider.name}
              checked={comparison.some(entry => entry.accountId === provider.accountId)}
              disabled={comparison.length >= 3 && !comparison.some(entry => entry.accountId === provider.accountId)}
              onChange={() => toggleComparison(provider)} /></td>}
            <td><button type="button" className="ad-text-button" onClick={() => setSelected(provider.accountId)}>{provider.name}</button><small>{provider.email}</small></td>
            <td>{roleName(provider.role)}
              <small>{[provider.serviceArea || 'Service area pending', provider.travelRadiusKm ? provider.travelRadiusKm + ' km' : ''].filter(Boolean).join(' · ')}</small>
              {provider.vehicleType && <small>{provider.vehicleType}</small>}
            </td>
            <td><ProviderStatus provider={provider} />{provider.pendingDocuments > 0 && <small>{provider.pendingDocuments} to review</small>}</td>
            <td><Status text={provider.suspended ? 'Paused' : provider.matchingReady ? 'Eligible' : 'Pending'} tone={provider.suspended ? 'warning' : provider.matchingReady ? 'ok' : 'plain'} /></td>
            <td className="ad-number">{provider.activeJobs}</td>
            <td className="ad-number"><button type="button" className="ad-icon-button" aria-label={'Open profile for ' + provider.name} onClick={() => setSelected(provider.accountId)}><ArrowUpRight size={17} /></button></td>
          </tr>)}</tbody>
        </table></div>
        <Pagination page={page} description={data?.total + (data?.total === 1 ? ' provider' : ' providers')}
          previous={page > 1 ? () => setPage(value => value - 1) : undefined}
          next={data && page * data.limit < data.total ? () => setPage(value => value + 1) : undefined} />
      </> : <Empty title="No providers found">{search || role || status ? 'Try a different search or filter.' : 'Profiles appear here when a helper or pro starts onboarding.'}</Empty>}
    </ViewState>
  </section>;
}

function ProviderPanel({ providerId, onBack }: { providerId: string; onBack: () => void }) {
  const load = useCallback(() => adminApi.provider(providerId), [providerId]);
  const { data, ...request } = useAdminData(load);
  const [updated, setUpdated] = useState<ProviderDetail | null>(null);
  const detail = updated ?? data;
  const profile = detail?.profile;
  const provider = detail?.summary;

  return <div>
    <DetailHeading title={provider?.name ?? 'Provider profile'}
      caption={provider && [roleName(provider.role), provider.serviceArea, provider.email].filter(Boolean).join(' · ')}
      onBack={onBack} backLabel="Provider directory" />
    <ViewState {...request}>
      {detail && provider && <>
        <div className="ad-tag-row"><ProviderStatus provider={provider} />
          <Status text={provider.suspended ? 'Matching paused' : provider.matchingReady ? 'Eligible for matching' : 'Matching eligibility pending'}
            tone={provider.matchingReady ? 'ok' : provider.suspended ? 'warning' : 'plain'} />
          <span>{provider.activeJobs} active · {provider.completedJobs} completed</span>
        </div>
        <div className="ad-detail-grid">
          <section className="ad-card ad-content">
            <h3><ClipboardCheck />Profile and qualifications</h3>
            {profile?.qualifications && <p><strong>{profile.qualifications.trade}</strong> · {profile.qualifications.region}</p>}
            {profile?.setup?.about && <p>{profile.setup.about}</p>}
            {profile?.setup?.workTypes?.length ? <ul className="ad-tags">{profile.setup.workTypes.map(skill => <li key={skill.label}>{skill.label} · {label(skill.level)}</li>)}</ul> : <p>{profile?.skills || 'No skills listed.'}</p>}
          </section>
          <MatchingLocation profile={profile} serviceArea={provider.serviceArea} />
          <section className="ad-card ad-content">
            <h3><CalendarDays />Availability</h3>
            {profile?.availability?.length ? <>
              <p className="ad-muted">{profile.timeZone}</p>
              <ul className="ad-stacked-list">{profile.availability.map(slot => <li key={[slot.day, slot.start, slot.end].join('-')}><strong>{label(slot.day)}</strong><span>{slot.start}–{slot.end}</span></li>)}</ul>
            </> : <p className="ad-muted">No availability entered.</p>}
            {!!profile?.setup?.blockedDates?.length && <p className="ad-muted">Blocked dates · {profile.setup.blockedDates.join(', ')}</p>}
          </section>
          <VehicleDetails profile={profile} documents={detail.documents} />
        </div>
        <ProviderEquipment accountId={provider.accountId} kit={profile?.setup?.kit}
          fallbackEquipment={profile?.equipment} submitted={provider.submitted} />
        <div className="ad-section"><MatchingForm key={String(provider.suspended)} detail={detail} onUpdate={setUpdated} /></div>
        <section className="ad-card ad-content ad-section">
          <h3><ShieldCheck />Credential review</h3>
          {detail.documents.filter(doc => doc.kind !== 'photo').map(doc =>
            <DocumentReview key={doc.kind + doc.revision + doc.status} providerId={providerId} document={doc} onUpdate={setUpdated} />)}
          {!detail.documents.some(doc => doc.kind !== 'photo') && <Empty title="No credential documents uploaded" />}
        </section>
        <section className="ad-card ad-content ad-section">
          <h3><CalendarDays />Assigned jobs</h3>
          {detail.jobs.length ? <ul className="ad-stacked-list">{detail.jobs.map(job => <li key={job.id}>
            <div><strong>{job.title}</strong><small>{adminDate(job.start)}{job.demo ? ' · Sample job' : ''}</small></div>
            <div><Status text={label(job.status)} /> {job.equipmentHold && <Status text="Equipment hold" tone="warning" />}</div>
          </li>)}</ul> : <Empty title="No assignments recorded" />}
        </section>
      </>}
    </ViewState>
  </div>;
}

function MatchingLocation({ profile, serviceArea }: { profile?: ProviderDetail['profile']; serviceArea: string }) {
  const setup = profile?.setup;
  const address = setup?.address;
  const line1 = [address?.street, address?.unit ? 'Unit ' + address.unit : ''].filter(Boolean).join(' · ');
  const line2 = [address?.city, address?.region, address?.postalCode, address?.country].filter(Boolean).join(' · ');
  return <section className="ad-card ad-content">
    <h3><MapPin />Service area and matching address</h3>
    <dl className="ad-facts">
      <div><dt>Service area</dt><dd>{serviceArea || 'Pending'}</dd></div>
      <div><dt>Travel radius</dt><dd>{setup?.radiusKm ? setup.radiusKm + ' km' : 'Pending'}</dd></div>
      <div><dt>Exact matching address</dt><dd>{line1 ? <address className="ad-matching-address">{line1}{line2 && <><br />{line2}</>}</address> : 'Address pending'}</dd></div>
    </dl>
    <p className="ad-muted">Only staff can see this address in the directory. It is used to compare travel to a job.</p>
  </section>;
}

function VehicleDetails({ profile, documents }: { profile?: ProviderDetail['profile']; documents: ProviderDetail['documents'] }) {
  const transport = profile?.setup?.vehicle;
  const driving = profile?.setup?.driverLicensed;
  const licence = documents.find(document => document.kind === 'driver');
  return <section className="ad-card ad-content">
    <h3><Truck />Vehicle and driving</h3>
    <dl className="ad-facts">
      <div><dt>Vehicle</dt><dd>{transport?.type || 'None listed'}</dd></div>
      <div><dt>Cargo capacity</dt><dd>{transport?.cargo || 'Not provided'}</dd></div>
      <div><dt>Driver’s licence</dt><dd>{driving ? licence ? label(licence.status) : 'Document pending' : driving === false ? 'Not listed' : 'Not provided'}</dd></div>
    </dl>
  </section>;
}

function MatchingForm({ detail, onUpdate }: { detail: ProviderDetail; onUpdate: (updated: ProviderDetail) => void }) {
  const [reason, setReason] = useState('');
  const action = useAdminAction();
  const provider = detail.summary;
  const text = provider.suspended ? 'Resume matching' : 'Pause matching';
  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => onUpdate(await adminApi.matching(provider.accountId, !provider.suspended, reason.trim())));
  }
  return <section className="ad-card ad-content">
    <h3><ShieldCheck />Matching controls</h3>
    <p>Pausing stops new matches. Existing assignments can continue.</p>
    {detail.matchingNote && <p className="ad-notice">{detail.matchingNote}</p>}
    {provider.submitted && <form className="ad-vertical-form" onSubmit={submit}>
      <label>{provider.suspended ? 'Reason (optional)' : 'Reason shown to the provider'}<input value={reason} maxLength={230}
        required={!provider.suspended} onChange={event => setReason(event.target.value)} /></label>
      <AdminError text={action.error} />
      <button type="submit" className="ad-button ad-secondary" disabled={action.busy || !provider.suspended && !reason.trim()}>{action.busy ? 'Saving…' : text}</button>
    </form>}
  </section>;
}

function DocumentReview({ providerId, document, onUpdate }: {
  providerId: string; document: ProviderDetail['documents'][number]; onUpdate: (updated: ProviderDetail) => void;
}) {
  const [decision, setDecision] = useState<'VERIFIED' | 'NEEDS_UPDATE'>('VERIFIED');
  const [note, setNote] = useState('');
  const action = useAdminAction();
  const name = documentLabels[document.kind as keyof typeof documentLabels] ?? label(document.kind);
  const reviewable = document.hasFile && document.status === 'IN_REVIEW';

  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => onUpdate(await adminApi.review(providerId, document.kind, document.revision, decision, note.trim())));
  }

  return <div className="ad-document">
    <div className="ad-document-heading"><div><strong>{name}</strong><p>{document.note || (document.hasFile ? 'File on record' : 'No file available for review')}</p></div>
      <Status text={label(document.status)} tone={document.status === 'VERIFIED' ? 'ok' : document.status === 'NEEDS_UPDATE' ? 'warning' : 'waiting'} />
      {document.hasFile && <a className="ad-button ad-secondary" href={adminApi.document(providerId, document.kind)} target="_blank" rel="noreferrer">Open file <ArrowUpRight size={15} /></a>}
    </div>
    {reviewable && <form className="ad-review-form" onSubmit={submit}>
      <label>Decision<select value={decision} onChange={event => setDecision(event.target.value as typeof decision)}>
        <option value="VERIFIED">Verify document</option><option value="NEEDS_UPDATE">Request an update</option>
      </select></label>
      <label>{decision === 'NEEDS_UPDATE' ? 'Update needed' : 'Review note (optional)'}<input value={note} maxLength={400}
        required={decision === 'NEEDS_UPDATE'} onChange={event => setNote(event.target.value)} /></label>
      <button className="ad-button ad-primary" disabled={action.busy || decision === 'NEEDS_UPDATE' && !note.trim()}>{action.busy ? 'Saving…' : 'Save decision'}</button>
      <AdminError text={action.error} />
    </form>}
  </div>;
}
