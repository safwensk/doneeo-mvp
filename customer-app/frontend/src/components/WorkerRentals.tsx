import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CalendarDays, ChevronLeft, MapPin, Package, Plus, Trash2 } from 'lucide-react';
import { ApiError } from '../lib/api';
import { money } from '../lib/executor';
import { ownerRentalsApi, rentalBookingStatuses, rentalCategories, rentalConditions, rentalDate, rentalInputDate, rentalIsoDate,
  type RentalBooking, type RentalCondition, type RentalListing, type RentalListingInput, type RentalOverview, type RentalSourceType, type RentalWindow } from '../lib/rental-api';
import '../worker-rentals.css';

type WindowDraft = RentalWindow & { key: string };
type EditorSelection = { kind: 'new' } | { kind: 'kit'; name: string } | { kind: 'edit'; listing: RentalListing };
type Draft = Omit<RentalListingInput, 'rateCents' | 'depositCents' | 'latitude' | 'longitude' | 'blackouts'> & {
  rate: string;
  deposit: string;
  latitude: string;
  longitude: string;
  blackouts: WindowDraft[];
};

function listingDraft(listing?: RentalListing, name = ''): Draft {
  return {
    name: listing?.name ?? name, category: listing?.category ?? '', specs: listing?.specs ?? '',
    condition: listing?.condition ?? 'ready', quantity: listing?.quantity ?? 1,
    rate: listing ? String(listing.rateCents / 100) : '', rateUnit: listing?.rateUnit ?? 'day',
    deposit: listing ? String(listing.depositCents / 100) : '',
    pickupAddress: listing?.pickupAddress ?? '', pickupContact: listing?.pickupContact ?? '', area: listing?.area ?? '',
    latitude: listing?.latitude?.toString() ?? '', longitude: listing?.longitude?.toString() ?? '',
    availableFrom: rentalInputDate(listing?.availableFrom), availableUntil: rentalInputDate(listing?.availableUntil),
    blackouts: (listing?.blackouts ?? []).map(window => ({
      key: crypto.randomUUID(), start: rentalInputDate(window.start), end: rentalInputDate(window.end),
    })), active: listing?.active ?? false,
  };
}

function listingInput(draft: Draft): RentalListingInput {
  const availableFrom = rentalIsoDate(draft.availableFrom ?? '');
  const availableUntil = rentalIsoDate(draft.availableUntil ?? '');
  if (availableFrom && availableUntil && availableUntil <= availableFrom) {
    throw new Error('Set the available end time after the start time.');
  }
  const blackouts = draft.blackouts.map(window => {
    const start = rentalIsoDate(window.start);
    const end = rentalIsoDate(window.end);
    if (!start || !end || end <= start) throw new Error('Each blocked window needs an end time after its start time.');
    return { start, end };
  });
  if (Boolean(draft.latitude) !== Boolean(draft.longitude)) throw new Error('Enter both map coordinates or leave both blank.');
  return {
    name: draft.name.trim(), category: draft.category.trim(), specs: draft.specs.trim(),
    condition: draft.condition, quantity: draft.quantity, rateCents: Math.round(Number(draft.rate) * 100), rateUnit: draft.rateUnit,
    depositCents: Math.round(Number(draft.deposit) * 100), pickupAddress: draft.pickupAddress.trim(), pickupContact: draft.pickupContact?.trim(), area: draft.area.trim(),
    latitude: draft.latitude ? Number(draft.latitude) : null, longitude: draft.longitude ? Number(draft.longitude) : null,
    availableFrom, availableUntil, blackouts, active: draft.active,
  };
}

export default function WorkerRentals({ accountId, pickups = false, standalone = false, draftItem, timeZone, onCalendar, onSessionExpired }: {
  accountId: string;
  pickups?: boolean;
  standalone?: boolean;
  draftItem?: string;
  timeZone?: string;
  onCalendar?: (at: number) => void;
  onSessionExpired?: () => void;
}) {
  const [data, setData] = useState<RentalOverview>();
  const [editing, setEditing] = useState<EditorSelection | undefined>(() =>
    draftItem?.trim() ? { kind: 'kit', name: draftItem.trim() } : undefined);
  const [working, setWorking] = useState(false);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    void ownerRentalsApi.overview().then(result => {
      if (current) { setData(result); setLoading(false); }
    }).catch((caught: unknown) => {
      if (!current) return;
      if (caught instanceof ApiError && caught.status === 401) onSessionExpired?.();
      setError(caught instanceof Error ? caught.message : 'The rental workspace could not be loaded.');
      setLoading(false);
    });
    return () => { current = false; };
  }, [onSessionExpired, reload]);

  function retry() {
    setError('');
    setLoading(true);
    setReload(value => value + 1);
  }

  function openEditor(selection: EditorSelection) {
    setNotice('');
    setError('');
    setEditing(selection);
  }

  function applySaved(listing: RentalListing) {
    setData(value => {
      if (!value) return value;
      const exists = value.listings.some(item => item.id === listing.id);
      const listings = exists ? value.listings.map(item => item.id === listing.id ? listing : item) : [...value.listings, listing];
      return { ...value, listings };
    });
  }

  async function toggle(listing: RentalListing) {
    setWorking(true);
    setNotice('');
    setError('');
    try {
      const saved = await ownerRentalsApi.setActive(listing, !listing.active);
      applySaved(saved);
      setNotice(saved.active ? 'Rental listing published.' : 'Rental listing paused. Confirmed bookings are still shown below.');
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) onSessionExpired?.();
      setError(caught instanceof Error ? caught.message : 'The rental listing could not be updated.');
    } finally {
      setWorking(false);
    }
  }

  if (editing && data) {
    const kitName = editing.kind === 'kit' ? editing.name : '';
    const matches = kitName ? data.listings.filter(listing => listing.name.trim().toLowerCase() === kitName.toLowerCase()) : [];
    if (matches.length > 1) return <section className="worker-rentals" aria-labelledby="worker-rental-matches-title">
      <button type="button" className="worker-link worker-rental-back" onClick={() => setEditing(undefined)}>
        <ChevronLeft size={17} aria-hidden="true" /> Rental listings
      </button>
      <h2 id="worker-rental-matches-title">Existing listings for {kitName}</h2>
      <div className="worker-rental-grid">{matches.map(listing =>
        <ListingCard key={listing.id} listing={listing} working={working}
          onEdit={() => openEditor({ kind: 'edit', listing })} onToggle={() => void toggle(listing)} />)}</div>
      {notice && <p role="status" className="worker-note">{notice}</p>}
      {error && <p role="alert" className="worker-error">{error}</p>}
    </section>;
    const listing = editing.kind === 'edit' ? editing.listing : matches[0];
    return <RentalEditor key={listing?.id ?? 'new'} standalone={standalone} onSessionExpired={onSessionExpired}
      listing={listing} name={kitName} onCancel={() => setEditing(undefined)} onSave={saved => {
        applySaved(saved);
        setEditing(undefined);
        setNotice(saved.active ? 'Rental listing saved.' : 'Rental listing saved as paused.');
      }} />;
  }

  const owned = new Set(data?.listings.map(listing => listing.id));
  const ownerBookings = data?.bookings.filter(booking => owned.has(booking.listingId)) ?? [];
  const collectionBookings = data?.bookings.filter(booking => booking.collectorAccountId === accountId) ?? [];
  const requestState = <>
    {error && <p className="worker-error" role="alert">{error}</p>}
    {loading && <p role="status">Loading rental equipment…</p>}
    {!loading && !data && <button type="button" className="outlined" onClick={retry}>Retry</button>}
  </>;

  if (pickups) return <section className="worker-rentals" aria-labelledby="worker-rental-pickups-title">
    <div className="worker-rental-intro"><h2 id="worker-rental-pickups-title">Assigned pickups &amp; returns</h2>
      <p>Find the source, handoff instructions, and return time for equipment assigned to your work orders.</p>
      <p className="worker-muted">{timeZone ? `Times use your profile time zone (${timeZone.replaceAll('_', ' ')}).` : 'Times use this device’s time zone.'}</p>
    </div>
    {requestState}
    {data && <RentalBookings bookings={collectionBookings} accountId={accountId} assigned timeZone={timeZone} onCalendar={onCalendar} />}
  </section>;

  const Heading = standalone ? 'h1' : 'h2';
  return <section className="worker-rentals" aria-labelledby="worker-rentals-title">
    <div className="worker-heading-line">
      <div className="worker-rental-intro"><Heading id="worker-rentals-title">Equipment I rent out</Heading>
        <p>Set your rates and availability for Doneeo’s rental inventory. Doneeo coordinates collection and return when your equipment is booked.</p>
      </div>
      <button type="button" className="primary" onClick={() => openEditor({ kind: 'new' })} disabled={loading || !data || working}><Plus size={18} aria-hidden="true" /> Add rental listing</button>
    </div>
    {notice && <p role="status" className="worker-note">{notice}</p>}
    {requestState}
    {data && <>
      {data.listings.length === 0 ? <div className="worker-panel worker-empty">
        <Package size={28} aria-hidden="true" /><h3>No rental listings yet</h3><p>Add an item when you’re ready to make it available for rental.</p>
      </div> : <div className="worker-rental-grid">
        {data.listings.map(listing => <ListingCard key={listing.id} listing={listing} working={working}
          onEdit={() => openEditor({ kind: 'edit', listing })} onToggle={() => void toggle(listing)} />)}
      </div>}
      <RentalBookings bookings={ownerBookings} accountId={accountId} timeZone={timeZone} />
    </>}
  </section>;
}

function ListingCard({ listing, working, onEdit, onToggle }: {
  listing: RentalListing; working: boolean; onEdit: () => void; onToggle: () => void;
}) {
  const now = Date.now();
  const blocked = listing.blackouts.filter(window => Date.parse(window.end) > now);
  const state = listingState(listing, blocked, now);
  return <section className="worker-panel worker-rental-card">
    <div className="worker-heading-line"><div><h3>{listing.name}</h3><p>{listing.category}</p></div>
      <span className={'worker-pill' + (state === 'Paused' ? ' worker-rental-neutral' : state === 'Listed' ? '' : ' is-warning')}>{state}</span></div>
    <div className="worker-rental-facts">
      {listing.area && <span><MapPin size={17} aria-hidden="true" /> Pickup in {listing.area}</span>}
      <span><Package size={17} aria-hidden="true" /> {listing.quantity} {listing.quantity === 1 ? 'unit' : 'units'} listed · {rentalConditions[listing.condition]}</span>
      <span><CalendarDays size={17} aria-hidden="true" /> {availabilityLabel(listing)}
        {blocked.length > 0 && ' · ' + blocked.length + (blocked.length === 1 ? ' blocked window' : ' blocked windows')}</span>
    </div>
    <p className="worker-rental-rate"><strong>{money(listing.rateCents)} / {listing.rateUnit} per unit</strong>
      {listing.depositCents > 0 && <span>{money(listing.depositCents)} deposit per unit</span>}</p>
    <div className="worker-actions">
      <button type="button" className="outlined" aria-label={'Edit listing for ' + listing.name} onClick={onEdit} disabled={working}>Edit listing</button>
      <button type="button" className="worker-link" onClick={onToggle} disabled={working}>{listing.active ? 'Pause listing' : 'Publish listing'}</button>
    </div>
  </section>;
}

function listingState(listing: RentalListing, blocked: RentalWindow[], now: number): string {
  if (!listing.active) return 'Paused';
  if (listing.condition !== 'ready' || listing.quantity === 0) return 'Unavailable';
  if (listing.availableUntil && Date.parse(listing.availableUntil) <= now) return 'Window ended';
  if (listing.availableFrom && Date.parse(listing.availableFrom) > now) return 'Scheduled';
  return blocked.some(window => Date.parse(window.start) <= now) ? 'Blocked now' : 'Listed';
}

function availabilityLabel(listing: RentalListing): string {
  if (listing.availableFrom && listing.availableUntil) return `${rentalDate(listing.availableFrom)} – ${rentalDate(listing.availableUntil)}`;
  if (listing.availableFrom) return 'From ' + rentalDate(listing.availableFrom);
  if (listing.availableUntil) return 'Through ' + rentalDate(listing.availableUntil);
  return 'Open-ended availability';
}

function RentalEditor({ listing, name, standalone, onSessionExpired, onCancel, onSave }: {
  listing?: RentalListing;
  name: string;
  standalone: boolean;
  onSessionExpired?: () => void;
  onCancel: () => void;
  onSave: (item: RentalListing) => void;
}) {
  const [draft, setDraft] = useState(() => listingDraft(listing, name));
  const [categoryChoice, setCategoryChoice] = useState(() => {
    if (!listing) return '';
    return rentalCategories.includes(listing.category) ? listing.category : 'custom';
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const Heading = standalone ? 'h1' : 'h2';
  useEffect(() => { heading.current?.focus(); }, []);

  function field<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft(current => ({ ...current, [key]: value }));
  }
  function updateWindow(key: string, edge: 'start' | 'end', value: string) {
    setDraft(current => ({ ...current, blackouts: current.blackouts.map(window => window.key === key ? { ...window, [edge]: value } : window) }));
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try { onSave(await ownerRentalsApi.save(listingInput(draft), listing?.id)); }
    catch (caught) {
      if (caught instanceof ApiError && caught.status === 401) onSessionExpired?.();
      setError(caught instanceof Error ? caught.message : 'The rental listing could not be saved.');
    }
    finally { setBusy(false); }
  }
  return <section className="worker-rentals" aria-labelledby="worker-rental-editor-title">
    <button type="button" className="worker-link worker-rental-back" disabled={busy} onClick={onCancel}>
      <ChevronLeft size={17} aria-hidden="true" /> Rental listings
    </button>
    <Heading ref={heading} tabIndex={-1} id="worker-rental-editor-title">{listing ? 'Edit rental listing' : 'Add rental equipment'}</Heading>
    {name && !listing && <p className="worker-muted">Set a pickup location and rental availability for this item from your job kit.</p>}
    <form className="worker-panel worker-fields worker-rental-editor" onSubmit={event => void save(event)}>
      <fieldset>
        <legend>Item details</legend>
        <div className="worker-rental-fields-grid">
          <label>Equipment name<input required maxLength={120} value={draft.name} onChange={event => field('name', event.target.value)} /></label>
          <label>Category<select required value={categoryChoice} onChange={event => {
            const value = event.target.value;
            setCategoryChoice(value);
            field('category', value === 'custom' ? '' : value);
          }}>
            <option value="">Choose a category</option>
            {rentalCategories.map(category => <option key={category} value={category}>{category}</option>)}
            <option value="custom">Other category</option>
          </select></label>
          {categoryChoice === 'custom' && <label className="worker-rental-full">Category name<input required maxLength={80} value={draft.category} onChange={event => field('category', event.target.value)} /></label>}
          <label className="worker-rental-full">Specifications and included accessories<textarea maxLength={1200} rows={3} value={draft.specs} onChange={event => field('specs', event.target.value)} /></label>
          <label>Condition<select value={draft.condition} onChange={event => field('condition', event.target.value as RentalCondition)}>
            {Object.entries(rentalConditions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Units listed<input required type="number" min={0} max={100000} step={1} value={draft.quantity} onChange={event => field('quantity', event.target.valueAsNumber || 0)} /></label>
        </div>
      </fieldset>
      <fieldset>
        <legend>Price per unit</legend>
        <div className="worker-rental-fields-grid">
          <label>Rental rate (CAD)<input required type="number" min={0} step="0.01" max={100000} value={draft.rate} onChange={event => field('rate', event.target.value)} /></label>
          <label>Billing period<select value={draft.rateUnit} onChange={event => field('rateUnit', event.target.value === 'hour' ? 'hour' : 'day')}>
            <option value="day">Per day</option><option value="hour">Per hour</option>
          </select></label>
          <label>Deposit (CAD)<input type="number" min={0} step="0.01" max={100000} value={draft.deposit} onChange={event => field('deposit', event.target.value)} /></label>
        </div>
      </fieldset>
      <fieldset>
        <legend>Pickup location</legend>
        <p className="worker-muted">Doneeo uses your exact address to plan collection. Your pickup details are shared with the person assigned to a confirmed pickup.</p>
        <div className="worker-rental-fields-grid">
          <label>Neighborhood or service area<input required maxLength={120} value={draft.area} onChange={event => field('area', event.target.value)} /></label>
          <label>Private pickup address<input required maxLength={250} placeholder="Street, unit, city, province and postal code" value={draft.pickupAddress} onChange={event => field('pickupAddress', event.target.value)} /></label>
          <label className="worker-rental-full">Pickup contact or instructions (optional)<textarea maxLength={250} rows={2} value={draft.pickupContact ?? ''} onChange={event => field('pickupContact', event.target.value)} /></label>
        </div>
        <details className="worker-rental-coordinates"><summary>Map coordinates (optional)</summary>
          <div className="worker-rental-fields-grid">
            <label>Latitude<input type="number" min={-90} max={90} step="any" value={draft.latitude} onChange={event => field('latitude', event.target.value)} /></label>
            <label>Longitude<input type="number" min={-180} max={180} step="any" value={draft.longitude} onChange={event => field('longitude', event.target.value)} /></label>
          </div>
        </details>
      </fieldset>
      <fieldset>
        <legend>Rental availability</legend>
        <p className="worker-muted">Times use this device’s time zone. Leave dates empty to keep the listing open-ended.</p>
        <div className="worker-rental-fields-grid">
          <label>Available from<input type="datetime-local" value={draft.availableFrom ?? ''} onChange={event => field('availableFrom', event.target.value)} /></label>
          <label>Available until<input type="datetime-local" value={draft.availableUntil ?? ''} onChange={event => field('availableUntil', event.target.value)} /></label>
        </div>
        {draft.blackouts.map((window, index) => <div className="worker-rental-blackout" key={window.key}>
          <label>Blocked from<input required type="datetime-local" value={window.start} onChange={event => updateWindow(window.key, 'start', event.target.value)} /></label>
          <label>Blocked until<input required type="datetime-local" value={window.end} onChange={event => updateWindow(window.key, 'end', event.target.value)} /></label>
          <button type="button" className="worker-icon" aria-label={'Remove blocked window ' + (index + 1)} onClick={() => field('blackouts', draft.blackouts.filter(current => current.key !== window.key))}>
            <Trash2 size={17} aria-hidden="true" />
          </button>
        </div>)}
        <button type="button" className="outlined worker-rental-add-window" onClick={() => field('blackouts', [...draft.blackouts, { key: crypto.randomUUID(), start: '', end: '' }])}>
          <Plus size={17} aria-hidden="true" /> Add blocked window
        </button>
      </fieldset>
      <label className="worker-check"><input type="checkbox" checked={draft.active} onChange={event => field('active', event.target.checked)} /> Publish this rental listing</label>
      {error && <p className="worker-error" role="alert">{error}</p>}
      <div className="worker-actions">
        <button type="submit" className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save rental listing'}</button>
        <button type="button" className="outlined" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  </section>;
}

const sourceKind: Record<RentalSourceType, string> = {
  individual: 'Individual owner', partner: 'Rental partner', owned: 'Doneeo storage',
};

function bookingIsOpen({ status }: RentalBooking): boolean {
  return status === 'held' || status === 'confirmed' || status === 'picked_up';
}

function nextHandoff(booking: RentalBooking): number {
  return Date.parse(booking.status === 'picked_up' ? booking.returnAt : booking.pickupAt);
}

function RentalBookings({ bookings, accountId, assigned = false, timeZone, onCalendar }: {
  bookings: RentalBooking[]; accountId: string; assigned?: boolean; timeZone?: string; onCalendar?: (at: number) => void;
}) {
  const headingId = assigned ? 'worker-rental-assigned-title' : 'worker-rental-bookings-title';
  const open = bookings.filter(bookingIsOpen).sort((left, right) =>
    Number(right.overdue) - Number(left.overdue) || nextHandoff(left) - nextHandoff(right));
  const past = bookings.filter(booking => !bookingIsOpen(booking));
  const cards = (items: RentalBooking[]) => items.map(booking =>
    <RentalBookingCard key={booking.id} booking={booking} accountId={accountId} assigned={assigned} timeZone={timeZone} onCalendar={onCalendar} />);
  return <section className="worker-rental-bookings" aria-labelledby={headingId}>
    <h3 id={headingId}>{assigned ? 'Open pickups and returns' : 'Bookings for my equipment'}</h3>
    {open.length === 0 ? <p className="worker-muted">{assigned ? 'You have no open equipment assignments.' : 'You have no open rental bookings.'}</p>
      : <div className="worker-stack">{cards(open)}</div>}
    {past.length > 0 && <details className="worker-panel worker-rental-history">
      <summary>{assigned ? 'Pickup history' : 'Rental booking history'} ({past.length})</summary>
      <div className="worker-stack">{cards(past)}</div>
    </details>}
  </section>;
}

function RentalBookingCard({ booking, accountId, assigned, timeZone, onCalendar }: {
  booking: RentalBooking; accountId: string; assigned: boolean; timeZone?: string; onCalendar?: (at: number) => void;
}) {
  const source = booking.sourceType ? sourceKind[booking.sourceType] : '';
  const pickup = booking.collectorAccountId === accountId && (booking.status === 'confirmed' || booking.status === 'picked_up');
  const nextAt = nextHandoff(booking);
  return <article className="worker-panel worker-rental-card">
    <div className="worker-heading-line"><div><h4>{booking.itemName}</h4>
      <p>{booking.workOrderReference} · {booking.quantity} {booking.quantity === 1 ? 'unit' : 'units'}</p></div>
      <span className={'worker-pill' + (booking.overdue || booking.status === 'held' ? ' is-warning' : '')}>
        {booking.overdue ? 'Return overdue' : rentalBookingStatuses[booking.status]}
      </span></div>
    <dl className="worker-rental-booking-details">
      <div><dt>Pickup time</dt><dd>{rentalDate(booking.pickupAt, timeZone)}</dd></div>
      <div><dt>Return due</dt><dd>{rentalDate(booking.returnAt, timeZone)}</dd></div>
      {assigned && (source || booking.sourceName) && <div><dt>{source || 'Equipment source'}</dt><dd>{booking.sourceName || 'Pickup source'}</dd></div>}
      {booking.status === 'held' && booking.holdExpiresAt && <div><dt>Hold expires</dt><dd>{rentalDate(booking.holdExpiresAt, timeZone)}</dd></div>}
      {!assigned && booking.collector && booking.status !== 'held' && <div><dt>Collector</dt><dd>{booking.collector}</dd></div>}
      {booking.pickedUpAt && <div><dt>Picked up</dt><dd>{rentalDate(booking.pickedUpAt, timeZone)}</dd></div>}
      {booking.returnedAt && <div><dt>Returned</dt><dd>{rentalDate(booking.returnedAt, timeZone)}</dd></div>}
      {!assigned && <div><dt>Rental quote</dt><dd>{money(booking.rateTotalCents)}</dd></div>}
      {!assigned && booking.depositTotalCents > 0 && <div><dt>Deposit</dt><dd>{money(booking.depositTotalCents)}</dd></div>}
    </dl>
    {assigned && booking.status === 'held' && <p className="worker-muted">Pickup details will appear after Doneeo confirms the reservation.</p>}
    {pickup && (booking.pickupAddress || booking.pickupContact) && <div className="worker-rental-handoff">
      {booking.pickupAddress && <p><strong>Pickup address</strong>{booking.pickupAddress}</p>}
      {booking.pickupContact && <p><strong>Pickup contact or instructions</strong>{booking.pickupContact}</p>}
    </div>}
    {booking.note && booking.status !== 'held' && <p>{booking.note}</p>}
    {(booking.pickupCondition || booking.returnCondition) && <dl className="worker-rental-booking-details">
      {booking.pickupCondition && <div><dt>Pickup condition</dt><dd>{booking.pickupCondition}</dd></div>}
      {booking.returnCondition && <div><dt>Return condition</dt><dd>{booking.returnCondition}</dd></div>}
    </dl>}
    {assigned && pickup && onCalendar && Number.isFinite(nextAt) && <div className="worker-actions">
      <button className="worker-link" type="button" onClick={() => onCalendar(nextAt)}>
        {booking.status === 'picked_up' ? 'View return in Calendar' : 'View pickup in Calendar'}
      </button>
    </div>}
  </article>;
}
