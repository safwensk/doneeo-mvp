import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, CalendarDays, CheckCircle2, HardHat, LockKeyhole, Plus, Trash2, Upload, UserRound } from 'lucide-react';
import { api } from '../lib/api';
import { days, documentLabels, matchingLocationDraft, profileUrl, roles, timeZones, toDraft, uploadDocument, workTypes,
  type Document, type Draft, type Hours, type Kind, type MatchingLocation, type Profile, type Setup, type Workspace } from '../lib/executor';

export function DocumentRows({ documents, kinds, accountId, demo, onChange, onUploadingChange, disabled = false }: {
  documents: Document[]; kinds: Kind[]; accountId: string; demo: boolean; onChange: (documents: Document[]) => void;
  onUploadingChange?: (isUploading: boolean) => void; disabled?: boolean;
}) {
  const [busy, setBusy] = useState<Kind | null>(null);
  const [error, setError] = useState<{ kind: Kind; message: string } | null>(null);
  const statusText = { READY:'Added', IN_REVIEW:'In review', VERIFIED:'Verified', NEEDS_UPDATE:'Needs update' };
  async function upload(kind: Kind, file?: File) {
    setBusy(kind);
    onUploadingChange?.(true);
    setError(null);
    try { onChange(await uploadDocument(accountId, kind, file)); }
    catch (problem) { setError({ kind, message: problem instanceof Error ? problem.message : 'The upload could not be saved.' }); }
    finally {
      setBusy(null);
      onUploadingChange?.(false);
    }
  }
  return <div className="worker-docs">
    {kinds.map(kind => {
      const document = documents.find(item => item.kind === kind);
      const label = documentLabels[kind];
      return <div className="worker-document" key={kind}>
        <div><strong>{label}</strong><span className={`worker-pill ${document?.status === 'NEEDS_UPDATE' ? 'is-warning' : ''}`}>{document ? statusText[document.status] : kind === 'photo' ? 'Optional' : 'Required'}</span></div>
        {document?.note && <p>{document.note}</p>}
        <p>{kind === 'photo' ? 'JPEG or PNG' : 'PDF, JPEG or PNG'} up to 2 MB.</p>
        <div className="worker-doc-actions">
          <label className="outlined worker-upload"><Upload size={17} aria-hidden="true" />{busy === kind ? 'Uploading…' : document ? `Replace ${label.toLowerCase()}` : `Upload ${label.toLowerCase()}`}
            <input type="file" accept={kind === 'photo' ? 'image/jpeg,image/png' : 'image/jpeg,image/png,application/pdf'} disabled={disabled || busy !== null}
              onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void upload(kind, file); }} />
          </label>
          {demo && kind !== 'photo' && !document && <button className="worker-link" type="button" disabled={disabled || busy !== null} onClick={() => void upload(kind)}>Use sample {label.toLowerCase()}</button>}
          {document?.hasFile && kind !== 'photo' && <a className="worker-link" href={`/api/executor/assets/${kind}`}>Download my file</a>}
        </div>
        {error?.kind === kind && <p role="alert" className="worker-error">{error.message}</p>}
      </div>;
    })}
  </div>;
}

const vehicleTypes = ['Car', 'SUV', 'Pickup', 'Cargo van', 'Truck', 'Other'];
const maxKitItems = 30;

function hasKitTool(kit: string[], name: string) {
  return kit.some(known => known.trim().toLowerCase() === name.toLowerCase());
}

export function kitWithPendingTool(kit: string[], item: string) {
  const name = item.trim();
  if (!name || hasKitTool(kit, name)) return kit;
  if (kit.length >= maxKitItems) throw new Error('Your kit already has 30 tools. Remove one before adding another.');
  return [...kit, name];
}

export function KitFields({ setup, toolName, onToolNameChange, onChange, onRentItem, savedTools, busy = false }: {
  setup: Pick<Setup, 'kit' | 'vehicle'>;
  toolName: string; onToolNameChange: (name: string) => void;
  onChange: (change: Partial<Pick<Setup, 'kit' | 'vehicle'>>) => void;
  onRentItem?: (name: string) => void; savedTools?: string[]; busy?: boolean;
}) {
  const name = toolName.trim();
  const duplicate = Boolean(name) && hasKitTool(setup.kit, name);
  const atLimit = setup.kit.length >= maxKitItems;
  function addItem() {
    if (!name || duplicate || atLimit || busy) return;
    onChange({ kit: kitWithPendingTool(setup.kit, toolName) });
    onToolNameChange('');
  }
  return <div className="worker-fields">
    <h2>Tools I bring</h2>
    <p className="worker-muted">List the tools you can bring to a job so Doneeo can plan around your kit.</p>
    {setup.kit.map(value => <div className="worker-kit-item worker-kit-action-row" key={value}>
      <CheckCircle2 size={19} aria-hidden="true" /><span>{value}</span>
      {onRentItem && (savedTools?.includes(value)
        ? <button className="worker-link worker-kit-rent-action" type="button" disabled={busy}
          aria-label={'Manage rental listing for ' + value} onClick={() => onRentItem(value)}>Rental listing</button>
        : <small className="worker-muted worker-kit-rent-action">Save to list for rent</small>)}
      <button className="worker-icon" type="button" disabled={busy} aria-label={`Remove ${value}`} onClick={() => onChange({ kit: setup.kit.filter(known => known !== value) })}><Trash2 size={17} aria-hidden="true" /></button>
    </div>)}
    <div className="worker-inline-field">
      <label>Equipment name<input value={toolName} disabled={busy} onChange={event => onToolNameChange(event.target.value)}
        maxLength={70} placeholder="e.g. Cordless drill and bits"
        onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); addItem(); } }} /></label>
      <button className="outlined" type="button" disabled={!name || duplicate || atLimit || busy} onClick={addItem}><Plus size={18} aria-hidden="true" /> Add equipment</button>
    </div>
    {duplicate && <p role="status" className="worker-muted">This tool is already in your kit.</p>}
    {atLimit && <p className="worker-muted">Your kit can hold 30 tools. Remove one before adding another.</p>}
    <p className="worker-note">{onRentItem
      ? 'Save your tools for job matching. Open Rental listing for a saved tool to set rates and pickup details.'
      : 'You can add optional rental listings in your workspace. Doneeo can source missing tools when a job needs them.'}</p>
    <h2>Vehicle</h2>
    <label>Vehicle type <small>Optional</small><select disabled={busy} value={setup.vehicle?.type ?? ''} onChange={event => onChange({ vehicle: event.target.value ? { type: event.target.value, cargo: setup.vehicle?.cargo ?? '' } : null })}>
      <option value="">No vehicle listed</option>
      {setup.vehicle?.type && !vehicleTypes.includes(setup.vehicle.type) && <option>{setup.vehicle.type}</option>}
      {vehicleTypes.map(type => <option key={type}>{type}</option>)}
    </select></label>
    {setup.vehicle && <label>Cargo space <small>Optional</small><input disabled={busy} value={setup.vehicle.cargo} maxLength={150} placeholder="Tools and small loads" onChange={event => onChange({ vehicle: { type: setup.vehicle!.type, cargo: event.target.value } })} /></label>}
  </div>;
}

export function MatchingLocationFields({ location, onChange }: {
  location: MatchingLocation; onChange: (location: MatchingLocation) => void;
}) {
  const { address, radiusKm, serviceArea } = location;
  return <div className="worker-fields">
    <h2>Matching address</h2>
    <p>Enter the exact address you normally work from.</p>
    <div className="worker-address">
      {([
        ['street','Street address','address-line1',150], ['unit','Unit (optional)','address-line2',35],
        ['city','City','address-level2',80], ['region','Province or state','address-level1',80],
        ['postalCode','Postal code','postal-code',24], ['country','Country','country-name',80],
      ] as const).map(([field, label, autocomplete, maxLength]) => <label key={field}>{label}
        <input autoComplete={autocomplete} required={field !== 'unit'} maxLength={maxLength} value={address[field]}
          onChange={event => onChange({ ...location, address: { ...address, [field]: event.target.value } })} />
      </label>)}
    </div>
    <p className="worker-note"><LockKeyhole size={17} aria-hidden="true" /> Your exact address stays private to you and authorized Doneeo staff.</p>
    <div className="worker-address">
      <label>Service area <small>Optional</small><input maxLength={150} value={serviceArea}
        placeholder={address.city || 'Cities or neighborhoods you serve'}
        onChange={event => onChange({ ...location, serviceArea: event.target.value })} /></label>
      <label>Travel radius (km)<input type="number" min={1} max={150} required value={radiusKm || ''}
        onChange={event => onChange({ ...location, radiusKm: Number(event.target.value) })} /></label>
    </div>
    <p className="worker-muted">List cities or neighborhoods for your public service area. Leave it blank to show your city.</p>
  </div>;
}

export function CalendarFields({ profile, onChange }: { profile: Draft; onChange: (change: Partial<Draft>) => void }) {
  const [blocked, setBlocked] = useState('');
  function updateHours(day: Hours['day'], hours: Hours | null) {
    const others = profile.availability.filter(item => item.day !== day);
    onChange({ availability: hours ? [...others, hours] : others });
  }
  function blockDate() {
    if (blocked && !profile.setup.blockedDates.includes(blocked) && profile.setup.blockedDates.length < 100) {
      onChange({ setup: { ...profile.setup, blockedDates: [...profile.setup.blockedDates, blocked].sort() } });
      setBlocked('');
    }
  }
  return <div className="worker-fields">
    <h2>Weekly availability</h2>
    <p className="worker-muted">Doneeo matches you only when your calendar shows the entire job window is free.</p>
    <label>Time zone<select value={profile.timeZone} onChange={event => onChange({ timeZone: event.target.value })}>
      {!timeZones.includes(profile.timeZone) && <option value={profile.timeZone}>{profile.timeZone}</option>}
      {timeZones.map(zone => <option key={zone} value={zone}>{zone.replaceAll('_', ' ')}</option>)}
    </select></label>
    <div className="worker-week">
      {days.map(day => {
        const hours = profile.availability.find(item => item.day === day);
        const label = day[0]+day.slice(1).toLowerCase();
        return <div className="worker-day" key={day}>
          <label className="worker-check"><input type="checkbox" checked={Boolean(hours)} onChange={event => updateHours(day, event.target.checked ? { day, start:'09:00', end:'17:00' } : null)} /> {label}</label>
          {hours && <div className="worker-time-pair">
            <label>Start<span className="sr-only"> time for {label}</span><input type="time" required value={hours.start} onChange={event => updateHours(day,{...hours,start:event.target.value})} /></label>
            <label>End<span className="sr-only"> time for {label}</span><input type="time" required value={hours.end} onChange={event => updateHours(day,{...hours,end:event.target.value})} /></label>
          </div>}
        </div>;
      })}
    </div>
    <div className="worker-inline-field">
      <label>Block a date<input type="date" value={blocked} onChange={event => setBlocked(event.target.value)} /></label>
      <button className="outlined" type="button" disabled={!blocked} onClick={blockDate}><CalendarDays size={17} aria-hidden="true" /> Block date</button>
    </div>
    {profile.setup.blockedDates.map(date => <div className="worker-kit-item" key={date}><span>{date}</span><button className="worker-icon" type="button" aria-label={`Unblock ${date}`} onClick={() => onChange({setup:{...profile.setup,blockedDates:profile.setup.blockedDates.filter(s=>s!==date)}})}><Trash2 size={17} aria-hidden="true" /></button></div>)}
  </div>;
}

const steps = ['role','location','skills','kit','verification'] as const;
const headings = ['Choose your role','Work location','Types of work','Equipment & availability','Verification'];
const documentList = new Intl.ListFormat('en-CA', { type: 'conjunction' });

export default function ExecutorOnboarding({ accountId, initial, workspace, onDocuments, onFinish, onPause, editing }: {
  accountId: string; initial: Profile | null; workspace: Workspace; onDocuments: (value: Document[]) => void;
  onFinish: (profile: Profile) => void; onPause: () => void; editing: boolean;
}) {
  const [profile, setProfile] = useState(() => {
    const draft = toDraft(initial);
    return { ...draft, serviceArea: matchingLocationDraft(draft).serviceArea };
  });
  const [index, setIndex] = useState(initial?.role && !editing ? initial.setup?.address.street ? 2 : 1 : 0);
  const [extraSkill, setExtraSkill] = useState('');
  const [toolName, setToolName] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const step = steps[index];
  const { setup } = profile;
  const skillOptions = [...new Set([...workTypes,...setup.workTypes.map(skill=>skill.label)])];
  const documentKinds: Kind[] = ['identity', ...(profile.role === 'professional' ? ['trade' as const] : []), ...(setup.driverLicensed === true ? ['driver' as const] : [])];
  const missingDocuments = documentKinds.filter(kind => !workspace.documents.some(document => document.kind === kind));
  const uploadsReady = setup.driverLicensed !== null && missingDocuments.length === 0;
  const actionPending = busy || uploading;

  useEffect(() => { heading.current?.focus(); }, [index]);

  function change(value: Partial<Draft>) { setProfile(current => ({ ...current, ...value })); }
  function updateSetup(value: Partial<Setup>) { setProfile(current => ({ ...current, setup: { ...current.setup, ...value } })); }
  function go(next: number) { setError(''); setIndex(next); }

  async function save(draft: boolean) {
    setBusy(true);
    setError('');
    try {
      const kit = kitWithPendingTool(setup.kit, toolName);
      const saved = await api<Profile>(draft ? `${profileUrl}/draft` : profileUrl, { accountId, profile: { ...profile, setup: { ...setup, kit } } });
      if (draft) onPause(); else onFinish(saved);
    } catch (problem) { setError(problem instanceof Error ? problem.message : 'Your profile could not be saved.'); }
    finally { setBusy(false); }
  }

  function addSkill() {
    const value = extraSkill.trim();
    if (value && setup.workTypes.length < 24 && !setup.workTypes.some(skill => skill.label.toLowerCase() === value.toLowerCase())) {
      updateSetup({ workTypes:[...setup.workTypes,{ label:value, level:'assist' }] });
      setExtraSkill('');
    }
  }

  function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (actionPending) return;
    if (step === 'skills' && setup.workTypes.length === 0) { setError('Choose at least one skill or add your own.'); return; }
    if (step === 'kit') {
      if (profile.availability.some(hours => hours.start >= hours.end)) {
        setError('Set an end time after the start time for each available day.');
        return;
      }
      try {
        updateSetup({ kit: kitWithPendingTool(setup.kit, toolName) });
        setToolName('');
      } catch (problem) {
        setError(problem instanceof Error ? problem.message : 'Your kit could not be saved.');
        return;
      }
    }
    if (step === 'verification') { if (uploadsReady) void save(false); return; }
    go(index + 1);
  }

  return <section className="worker-onboarding">
    <div className="worker-step-header">
      <nav aria-label="Profile setup" className="worker-steps">
        {headings.map((label, i) => <button key={label} type="button" disabled={i > index || actionPending} aria-current={i === index ? 'step' : undefined} onClick={() => go(i)}>{label}</button>)}
      </nav>
      <button type="button" className="worker-link" disabled={actionPending} onClick={() => void save(true)}>Save and finish later</button>
    </div>
    <h1 ref={heading} tabIndex={-1}>{headings[index]}</h1>
    <form className="worker-fields" onSubmit={next}>
      {step === 'role' && <div className="worker-panel worker-fields">
        <p>How would you like to work with Doneeo?</p>
        {roles.map(option => <label className="worker-role-option" key={option.value}>
          <input type="radio" name="worker-role" required checked={profile.role === option.value} onChange={() => change({ role:option.value })} />
          {option.value === 'helper' ? <UserRound aria-hidden="true" /> : <HardHat aria-hidden="true" />}
          <span><strong>{option.label}</strong><span>{option.description}</span></span>
        </label>)}
      </div>}

      {step === 'location' && <div className="worker-panel">
        <MatchingLocationFields location={{ serviceArea: profile.serviceArea, address: setup.address, radiusKm: setup.radiusKm }}
          onChange={({ serviceArea, address, radiusKm }) => setProfile(current => ({
            ...current, serviceArea, setup: { ...current.setup, address, radiusKm },
          }))} />
      </div>}

      {step === 'skills' && <div className="worker-panel worker-fields">
        <p>Select the work you can do and set a level for each skill.</p>
        <div className="worker-skill-grid">
          {skillOptions.map(label => {
            const chosen = setup.workTypes.find(skill => skill.label === label);
            return <div className="worker-skill" key={label}>
              <label className="worker-check"><input type="checkbox" checked={Boolean(chosen)} disabled={!chosen && setup.workTypes.length >= 24}
                onChange={event => updateSetup({workTypes:event.target.checked ? [...setup.workTypes,{ label, level:'assist' }] : setup.workTypes.filter(skill=>skill.label!==label)})} /> {label}</label>
              {chosen && <label>Ability level <span className="sr-only">for {label}</span><select value={chosen.level} onChange={event => {
                const level = event.target.value === 'assist' ? 'assist' : 'independent';
                updateSetup({workTypes:setup.workTypes.map(skill=>skill.label===label ? {...skill,level} : skill)});
              }}><option value="assist">Can assist</option><option value="independent">Can do independently</option></select></label>}
            </div>;
          })}
        </div>
        <div className="worker-inline-field"><label>Another skill<input value={extraSkill} maxLength={70} onChange={event=>setExtraSkill(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();addSkill();}}} /></label>
          <button type="button" className="outlined" onClick={addSkill} disabled={!extraSkill.trim() || setup.workTypes.length >= 24}><Plus size={17} aria-hidden="true" /> Add skill</button></div>
        <label>About you <small>Optional</small><textarea rows={3} maxLength={600} value={setup.about} onChange={event=>updateSetup({about:event.target.value})} /></label>
      </div>}

      {step === 'kit' && <div className="worker-grid">
        <div className="worker-panel"><KitFields setup={setup} toolName={toolName} onToolNameChange={setToolName}
          onChange={updateSetup} busy={busy} /></div>
        <div className="worker-panel"><CalendarFields profile={profile} onChange={change} /></div>
      </div>}

      {step === 'verification' && <div className="worker-panel worker-fields">
        <p className="worker-note"><LockKeyhole size={17} aria-hidden="true" /> Your documents are private.</p>
        {workspace.demo && <p className="worker-note">Use sample documents or test files in this preview.</p>}
        {profile.role === 'professional' && <div className="worker-address">
          <label>Licensed trade<input required maxLength={120} value={profile.qualifications?.trade ?? ''} onChange={event=>change({qualifications:{trade:event.target.value,region:profile.qualifications?.region ?? ''}})} /></label>
          <label>Licensing region<input required maxLength={120} value={profile.qualifications?.region ?? ''} onChange={event=>change({qualifications:{trade:profile.qualifications?.trade ?? '',region:event.target.value}})} /></label>
        </div>}
        <fieldset className="worker-driver"><legend>Do you have a driver’s licence?</legend>
          {[true,false].map(value=><label className="worker-check" key={String(value)}><input type="radio" name="driver-licence" required checked={setup.driverLicensed===value} onChange={()=>updateSetup({driverLicensed:value})} />{value ? 'Yes' : 'No'}</label>)}
        </fieldset>
        <DocumentRows documents={workspace.documents} kinds={documentKinds} accountId={accountId} demo={workspace.demo} onChange={onDocuments} onUploadingChange={setUploading} disabled={busy} />
        {!uploadsReady && <div className="worker-fields" role="status">
          {setup.driverLicensed === null && <p>Select Yes or No for the driver’s licence question.</p>}
          {missingDocuments.length > 0 && <p>Upload the required {documentList.format(missingDocuments.map(kind => documentLabels[kind].toLowerCase()))} before submitting.</p>}
        </div>}
      </div>}

      {error && <p className="worker-error" role="alert">{error}</p>}
      <div className="worker-actions">
        {index > 0 ? <button className="worker-link" type="button" disabled={actionPending} onClick={()=>go(index-1)}><ArrowLeft size={18} aria-hidden="true" /> Back</button> : editing ? <button className="worker-link" type="button" onClick={onPause}>Back to workspace</button> : <a className="worker-link" href="/executors">Work with Doneeo</a>}
        <button className="primary" type="submit" disabled={actionPending || (step === 'verification' && !uploadsReady)}>
          {busy ? 'Saving…' : step === 'verification' ? 'Submit for review' : step === 'kit' ? 'Continue to verification' : 'Continue'} <ArrowRight size={18} aria-hidden="true" />
        </button>
      </div>
    </form>
  </section>;
}
