import { Fragment, useCallback, useId, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, CalendarDays, MapPin, Package, Search } from 'lucide-react';
import { adminApi } from '../lib/admin-api';
import { api } from '../lib/api';
import { money } from '../lib/executor';
import { rentalBookingStatuses, rentalCategories, rentalDate, rentalIsoDate, type RentalBooking, type RentalListing, type RentalOverview, type RentalSupplier } from '../lib/rental-api';
import { AdminError, Empty, label, Status, useAdminAction, useAdminData, ViewState } from './AdminCommon';
import { RentalListings, RentalSuppliers, rentalSourceNames, rentalSourceType } from './AdminRentalCatalog';
import '../admin-rentals.css';

const base = '/api/admin/rentals';
const loadRentals = (caseId = '') => api<RentalOverview>(base + (caseId ? '?workCaseId=' + encodeURIComponent(caseId) : ''));
const bookingPath = (id: string) => base + '/bookings/' + encodeURIComponent(id);
const workOrderLink = (workCaseId: string) => '#orders?' + new URLSearchParams({ workCaseId });

type RentalMatch = {
  listing: RentalListing;
  availableQuantity: number;
  rateTotalCents: number;
  distanceKm: number | null;
  driveDistanceKm?: number | null;
  driveMinutes?: number | null;
  extraMinutes?: number | null;
  addedKm?: number | null;
  returnExtraMinutes?: number | null;
  returnAddedKm?: number | null;
  logisticsEstimateCents?: number | null;
  landedEstimateCents?: number | null;
};
type AvailabilityQuery = {
  name: string; category: string; quantity: number; pickupAt: string; returnAt: string;
  latitude?: number; longitude?: number; requiredSpecs?: string[];
};
type NearbyResults = {
  matches: RentalMatch[];
  routingStatus: 'complete' | 'partial' | 'unavailable' | 'no_matches';
  comparedCount: number;
  costComparedCount?: number;
};
type BookingAction = 'confirm' | 'pick_up' | 'return' | 'cancel';
const bookingActions: Record<BookingAction, string> = {
  confirm: 'Confirm reservation', pick_up: 'Record pickup', return: 'Record return', cancel: 'Cancel reservation',
};

function rentalLink(caseId: string, item?: string) {
  return '#equipment?' + new URLSearchParams({ view: 'reservations', order: caseId, ...(item ? { item } : {}) });
}

function BookingStatus({ booking }: { booking: RentalBooking }) {
  const overdue = booking.overdue || booking.status === 'picked_up' && Date.parse(booking.returnAt) < Date.now();
  const tone = overdue ? 'warning' : booking.status === 'confirmed' || booking.status === 'returned' ? 'ok'
    : booking.status === 'held' || booking.status === 'picked_up' ? 'waiting' : 'plain';
  return <Status text={overdue ? 'Return overdue' : rentalBookingStatuses[booking.status]} tone={tone} />;
}

function bookingSource(booking: RentalBooking) {
  return [booking.sourceName, booking.sourceType ? rentalSourceNames[booking.sourceType] : ''].filter(Boolean).join(' · ');
}

export function OrderRentals({ caseId }: { caseId: string }) {
  const load = useCallback(() => api<RentalBooking[]>(base + '/bookings?workCaseId=' + encodeURIComponent(caseId)), [caseId]);
  const { data, ...request } = useAdminData(load);
  return <section className="ad-card ad-content ad-section">
    <div className="ad-rental-inline-head"><h3><CalendarDays />Linked equipment reservations</h3>
      <a className="ad-button ad-secondary" href={rentalLink(caseId)}>Manage rentals <ArrowRight size={15} /></a>
    </div>
    <ViewState {...request}>
      {data?.length ? <ul className="ad-stacked-list">{data.map(booking => {
        const source = bookingSource(booking);
        return <li key={booking.id}>
          <div><strong>{booking.quantity} × {booking.itemName}</strong><small>{rentalDate(booking.pickupAt)} to {rentalDate(booking.returnAt)} · {booking.collector}</small>
            {source && <small>{source}</small>}</div>
          <div><BookingStatus booking={booking} /><small>{money(booking.rateTotalCents)} rental</small></div>
        </li>;
      })}</ul> : <p className="ad-muted">No reservations linked to this work order.</p>}
    </ViewState>
  </section>;
}

export function RentalsView({ params, rentalLink: legacyRentalLink, stock }: { params: URLSearchParams; rentalLink: boolean; stock: ReactNode }) {
  const [revision, setRevision] = useState(0);
  const caseId = params.get('order') || params.get('workCaseId') || '';
  const view = params.get('view');
  const active = view === 'listings' || view === 'suppliers' || view === 'stock' || view === 'reservations' ? view
    : caseId || legacyRentalLink ? 'reservations' : 'listings';
  const load = useCallback(() => active === 'stock' ? Promise.resolve(null) : loadRentals(caseId), [active, caseId, revision]);
  const { data, ...request } = useAdminData(load);
  const changed = () => {
    if (active === 'suppliers' && params.has('new')) {
      const next = new URLSearchParams(params);
      next.delete('new');
      window.location.hash = '#equipment?' + next;
      return;
    }
    setRevision(value => value + 1);
  };
  return <div>
    <nav className="ad-rental-tabs" aria-label="Equipment sections">
      {([['listings', 'Rental inventory'], ['suppliers', 'Pickup locations'], ['reservations', 'Rental dispatch'], ['stock', 'Stock records']] as const).map(([id, text]) => {
        const query = new URLSearchParams(params);
        query.delete('new');
        query.set('view', id);
        return <a key={id} href={'#equipment?' + query} aria-current={id === active ? 'page' : undefined}>{text}</a>;
      })}
    </nav>
    {active === 'stock' ? stock : <ViewState {...request}>
      {data && active === 'suppliers' && <RentalSuppliers suppliers={data.suppliers} startNew={params.has('new')} onChange={changed} />}
      {data && active === 'listings' && <RentalListings suppliers={data.suppliers} listings={data.listings}
        ownerId={params.get('owner') ?? ''} onChange={changed} />}
      {data && active === 'reservations' && <Reservations
        caseId={caseId} item={params.get('item') || ''} category={params.get('category') || ''}
        quantity={Number(params.get('quantity')) || 1}
        bookings={data.bookings} suppliers={data.suppliers} onChange={changed} />}
    </ViewState>}
  </div>;
}

function Reservations({ caseId, item, category, quantity, bookings, suppliers, onChange }: {
  caseId: string; item: string; category: string; quantity: number; bookings: RentalBooking[]; suppliers: RentalSupplier[]; onChange: () => void;
}) {
  const [status, setStatus] = useState('');
  const visible = bookings.filter(booking => (!caseId || booking.workCaseId === caseId) && (!status || booking.status === status));
  return <>
    <RentalFinder caseId={caseId} item={item} category={category} quantity={quantity} suppliers={suppliers} onBooked={onChange} />
    <section className="ad-card ad-section">
      <div className="ad-card-heading">
        <div><h2>{caseId ? 'Reservations for this order' : 'Reservation activity'}</h2><p>Track holds, handoffs and returns.</p></div>
        <select aria-label="Filter reservations by status" value={status} onChange={event => setStatus(event.target.value)}>
          <option value="">All statuses</option>{Object.entries(rentalBookingStatuses).map(([value, text]) => <option value={value} key={value}>{text}</option>)}
        </select>
      </div>
      {visible.length ? <div className="ad-rental-bookings">{visible.map(booking => <BookingCard key={booking.id + booking.status} booking={booking} onChange={onChange} />)}</div>
        : <Empty title="No reservations found">{status ? 'Choose a different status.' : 'Search for equipment and place a hold to start a reservation.'}</Empty>}
    </section>
  </>;
}

function RentalFinder({ caseId, item, category, quantity, suppliers, onBooked }: {
  caseId: string; item: string; category: string; quantity: number; suppliers: RentalSupplier[]; onBooked: () => void;
}) {
  const loadOrder = useCallback(() => caseId ? adminApi.order(caseId) : Promise.resolve(null), [caseId]);
  const order = useAdminData(loadOrder);
  const [draft, setDraft] = useState({
    name: item, category, quantity, pickup: '', returns: '', latitude: '', longitude: '', startAddress: '',
    specs: '', returnStartAddress: '', returnEndAddress: '', extraKmDollars: '', extraMinuteDollars: '',
  });
  const [destinationOverride, setDestinationOverride] = useState<string | null>(null);
  const [result, setResult] = useState<{
    query: AvailabilityQuery; matches: RentalMatch[]; route?: NearbyResults; rankByDetour?: boolean;
  } | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const categoryOptions = useId();
  const action = useAdminAction();
  const firstStop = order.data?.stops[0]?.location.trim() ?? '';
  const suggestedDestination = firstStop.length >= 5 ? firstStop : '';
  const destinationAddress = destinationOverride ?? suggestedDestination;
  const lastStop = order.data?.stops.at(-1)?.location.trim() ?? '';
  const returnStartAddress = draft.returnStartAddress || lastStop;
  const siteById = new Map(suppliers.map(site => [site.id, site]));

  const clearResults = () => {
    setResult(null);
    setSelectedId('');
  };

  const change = <K extends keyof typeof draft,>(key: K, value: (typeof draft)[K]) => {
    setDraft(previous => ({ ...previous, [key]: value }));
    clearResults();
  };

  function search(event: FormEvent) {
    event.preventDefault();
    clearResults();
    void action.run(async () => {
      const pickupAt = rentalIsoDate(draft.pickup), returnAt = rentalIsoDate(draft.returns);
      if (!pickupAt || !returnAt || pickupAt >= returnAt) throw new Error('Choose a pickup time and a later return time.');
      const query: AvailabilityQuery = {
        name: draft.name.trim(), category: draft.category.trim(), quantity: draft.quantity, pickupAt, returnAt,
        requiredSpecs: draft.specs.split(',').map(value => value.trim()).filter(Boolean),
      };
      const startAddress = draft.startAddress.trim();
      if (startAddress) {
        const destination = destinationAddress.trim();
        const compareCost = draft.extraKmDollars !== '' || draft.extraMinuteDollars !== '';
        const route = await api<NearbyResults>(base + '/search-nearby', {
          ...query, startAddress, destinationAddress: destination || null,
          ...(compareCost ? {
            returnStartAddress: returnStartAddress.trim(), returnEndAddress: draft.returnEndAddress.trim(),
            extraKmRateCents: draft.extraKmDollars === '' ? null : Math.round(Number(draft.extraKmDollars) * 100),
            extraMinuteRateCents: draft.extraMinuteDollars === '' ? null : Math.round(Number(draft.extraMinuteDollars) * 100),
          } : {}),
        });
        setResult({ query, route, matches: route.matches, rankByDetour: Boolean(destination) });
        return;
      }
      if (draft.latitude || draft.longitude) {
        if (!draft.latitude || !draft.longitude) throw new Error('Enter both coordinates for the starting location.');
        query.latitude = Number(draft.latitude);
        query.longitude = Number(draft.longitude);
      }
      setResult({ query, matches: await api<RentalMatch[]>(base + '/search', query) });
    });
  }

  return <section className="ad-card">
    <div className="ad-card-heading"><div><h2>Find available equipment</h2>
      <p>{caseId ? order.data?.reference || order.data?.title || 'Linked to the current work order' : 'Check stock across all sources for the full pickup-to-return window.'}</p></div>
      {caseId && <a className="ad-button ad-secondary" href={workOrderLink(caseId)}>Open linked work order <ArrowRight size={16} /></a>}
    </div>
    <div className="ad-content ad-rental-finder">
      <AdminError text={order.error} />
      <form onSubmit={search}><fieldset className="ad-form-grid ad-rental-search-fields" disabled={action.busy}>
        <label>Equipment or specification<input maxLength={120} value={draft.name} onChange={event => change('name', event.target.value)} /></label>
        <label>Required specs (optional)<input maxLength={420} placeholder="Separate specs with commas" value={draft.specs}
          onChange={event => change('specs', event.target.value)} /></label>
        <label>Category (optional)<input maxLength={80} list={categoryOptions} value={draft.category} onChange={event => change('category', event.target.value)} /></label>
        <datalist id={categoryOptions}>{rentalCategories.map(name => <option key={name} value={name} />)}</datalist>
        <label>Number of units<input type="number" min="1" max="10000" required value={draft.quantity} onChange={event => change('quantity', Number(event.target.value))} /></label>
        <p className="ad-rental-timezone ad-muted">Times use {Intl.DateTimeFormat().resolvedOptions().timeZone}.</p>
        <label>Pickup time<input type="datetime-local" required value={draft.pickup} onChange={event => change('pickup', event.target.value)} /></label>
        <label>Return time<input type="datetime-local" required value={draft.returns} onChange={event => change('returns', event.target.value)} /></label>
        <fieldset className="ad-form-wide ad-rental-window">
          <legend>Pickup route</legend>
          <p className="ad-muted">Enter a starting address to compare driving distance. Add the first job stop to compare the pickup detour.</p>
          <div className="ad-form-grid">
            <label>Collector’s starting address<input maxLength={250} minLength={5} value={draft.startAddress}
              onChange={event => change('startAddress', event.target.value)} /></label>
            <label>First job stop address (optional)<input maxLength={250} minLength={5} value={destinationAddress} disabled={!draft.startAddress.trim()}
              onChange={event => { setDestinationOverride(event.target.value); clearResults(); }} /></label>
          </div>
          {draft.startAddress.trim() && <details className="ad-rental-coordinates">
            <summary>Compare pickup and return cost</summary>
            <p className="ad-muted">Use the agreed logistics rates to estimate the full cost. Include the collector’s usual route after the last job stop.</p>
            <div className="ad-form-grid">
              <label>Return route starts at<input maxLength={250} value={returnStartAddress}
                onChange={event => change('returnStartAddress', event.target.value)} /></label>
              <label>Destination after the return<input maxLength={250} value={draft.returnEndAddress}
                onChange={event => change('returnEndAddress', event.target.value)} /></label>
              <label>Cost per added kilometre (CAD)<input type="number" min="0" max="1000" step="0.01" value={draft.extraKmDollars}
                onChange={event => change('extraKmDollars', event.target.value)} /></label>
              <label>Cost per added minute (CAD)<input type="number" min="0" max="1000" step="0.01" value={draft.extraMinuteDollars}
                onChange={event => change('extraMinuteDollars', event.target.value)} /></label>
            </div>
          </details>}
        </fieldset>
        {!draft.startAddress.trim() && <details className="ad-form-wide ad-rental-coordinates"><summary>Use starting coordinates</summary>
          <p className="ad-muted">Coordinates compare straight-line distances where pickup coordinates are available.</p>
          <div className="ad-form-grid">
            <label>Latitude<input type="number" min="-90" max="90" step="any" value={draft.latitude} onChange={event => change('latitude', event.target.value)} /></label>
            <label>Longitude<input type="number" min="-180" max="180" step="any" value={draft.longitude} onChange={event => change('longitude', event.target.value)} /></label>
          </div>
        </details>}
        <div className="ad-form-wide"><AdminError text={action.error} />
          <button className="ad-button ad-primary" disabled={action.busy}><Search size={16} />{action.busy ? 'Checking availability…' : 'Search available equipment'}</button>
        </div>
      </fieldset></form>
      {result && <div className="ad-section">
        {result.matches.length ? <>
          <h3><Package />{result.matches.length} {result.matches.length === 1 ? 'match' : 'matches'} for this window</h3>
          <RoutingStatus route={result.route} rankByDetour={result.rankByDetour} />
          <div className="ad-rental-matches">{result.matches.map(match => {
            const { listing } = match;
            const supplier = listing.supplierId ? siteById.get(listing.supplierId) : undefined;
            const chosen = selectedId === listing.id;
            return <Fragment key={listing.id}>
              <article className="ad-rental-match" data-selected={chosen}>
                <div><strong>{listing.name}</strong>
                  <p>{listing.ownerName} · {rentalSourceNames[rentalSourceType(listing, supplier)]}{listing.area && ' · ' + listing.area}</p>
                  {listing.specs && <p>{listing.specs}</p>}
                  {listing.pickupAddress && <span><MapPin size={14} />{listing.pickupAddress}</span>}
                  {supplier?.hours && <p>Pickup and return hours · {supplier.hours}</p>}
                </div>
                <div><strong>{match.landedEstimateCents == null ? `${money(match.rateTotalCents)} estimated rental`
                  : `${money(match.landedEstimateCents)} estimated with pickup and return`}</strong>
                  {match.logisticsEstimateCents != null && <p>{money(match.rateTotalCents)} rental · {money(match.logisticsEstimateCents)} logistics</p>}
                  <p>{match.availableQuantity} available · {money(listing.depositCents * result.query.quantity)} deposit</p>
                  {match.extraMinutes != null && match.addedKm != null && <p>Pickup detour · {match.extraMinutes} min, {match.addedKm} km</p>}
                  {match.returnExtraMinutes != null && match.returnAddedKm != null && <p>Return detour · {match.returnExtraMinutes} min, {match.returnAddedKm} km</p>}
                  {match.driveDistanceKm != null && match.driveMinutes != null && <p>Drive to pickup · {match.driveMinutes} min, {match.driveDistanceKm} km</p>}
                  {result.route ? (result.rankByDetour ? match.extraMinutes == null : match.driveDistanceKm == null) && <p>Route estimate unavailable</p>
                    : match.distanceKm != null && <p>{match.distanceKm} km straight-line distance</p>}
                </div>
                <button className="ad-button ad-secondary" aria-label={(chosen ? 'Close hold form for ' : 'Choose ') + listing.name + ' from ' + listing.ownerName}
                  aria-expanded={chosen} onClick={() => setSelectedId(chosen ? '' : listing.id)}>{chosen ? 'Close hold form' : 'Choose equipment'}</button>
              </article>
              {chosen && (caseId && !order.data?.reference
                ? <div className="ad-rental-hold">
                  {order.busy ? <p role="status">Loading the linked work order…</p>
                    : <p>This request needs a work-order reference before you can place a hold.</p>}
                </div>
                : <HoldForm caseId={caseId} reference={order.data?.reference ?? ''} match={match} query={result.query}
                  onBooked={() => { clearResults(); onBooked(); }} />)}
            </Fragment>;
          })}</div>
        </> : <Empty title="No equipment available for that window">Try a different item, quantity, or pickup and return time.</Empty>}
      </div>}
    </div>
  </section>;
}

function RoutingStatus({ route, rankByDetour }: { route?: NearbyResults; rankByDetour?: boolean }) {
  if (!route) return null;
  if (route.costComparedCount) return <p className="ad-rental-route-note ad-muted" role="status">
    {route.costComparedCount === route.matches.length ? 'Sorted by estimated total with pickup and return.'
      : `${route.costComparedCount} of ${route.matches.length} matches have pickup and return estimates. Other matches appear below.`}
  </p>;
  const order = route.costComparedCount ? 'estimated total with pickup and return' : rankByDetour ? 'smallest pickup detour' : 'shortest drive to pickup';
  if (route.routingStatus === 'unavailable') return <p className="ad-rental-route-note ad-muted" role="status">
    Driving estimates are unavailable. Available equipment is shown without a route ranking.
  </p>;
  if (route.routingStatus === 'partial') return <p className="ad-rental-route-note ad-muted" role="status">
    {route.comparedCount} of {route.matches.length} matches ranked by {order}. Listings without a route estimate appear below them.
  </p>;
  if (route.routingStatus === 'complete') return <p className="ad-rental-route-note ad-muted" role="status">Sorted by {order}.</p>;
  return null;
}

function HoldForm({ caseId, reference, match, query, onBooked }: {
  caseId: string; reference: string; match: RentalMatch; query: AvailabilityQuery; onBooked: () => void;
}) {
  const [manualReference, setReference] = useState('');
  const [collector, setCollector] = useState('');
  const [collectorAccountId, setCollectorAccountId] = useState('');
  const [search, setSearch] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');
  const orderSuggestions = useId();
  const load = useCallback(() => adminApi.providers(new URLSearchParams({ q: submittedSearch, limit: '100' })), [submittedSearch]);
  const loadOrders = useCallback(() => caseId ? Promise.resolve([]) : adminApi.orders(), [caseId]);
  const directory = useAdminData(load);
  const orders = useAdminData(loadOrders);
  const action = useAdminAction();
  const workOrderReference = caseId ? reference : manualReference;
  const [lineId, setLineId] = useState('');
  const loadLines = useCallback(() => workOrderReference.trim()
    ? api<Array<{ id: string; name: string; quantity: number; estimateCents: number }>>(
      base + '/lines?reference=' + encodeURIComponent(workOrderReference.trim()))
    : Promise.resolve([]), [workOrderReference]);
  const lines = useAdminData(loadLines);
  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      const profile = directory.data?.items.find(person => person.accountId === collectorAccountId);
      await api<RentalBooking>(base + '/bookings', {
        equipmentItemId: lineId, compatibilityVerified: true, workCaseId: caseId || null, workOrderReference: workOrderReference.trim() || null,
        listingId: match.listing.id, quantity: query.quantity, pickupAt: query.pickupAt, returnAt: query.returnAt,
        collector: profile?.name || collector.trim(), collectorAccountId: collectorAccountId || null,
      });
      onBooked();
    });
  }
  return <section className="ad-rental-hold">
    <h3>Place a hold for {match.listing.name}</h3>
    <p>{query.quantity} {query.quantity === 1 ? 'unit' : 'units'} · {rentalDate(query.pickupAt)} to {rentalDate(query.returnAt)} · {money(match.rateTotalCents)} estimated rental</p>
    <p className="ad-muted">Check pickup and return hours with the source before confirming the reservation.</p>
    <form className="ad-form-grid" onSubmit={event => { event.preventDefault(); setCollectorAccountId(''); setSubmittedSearch(search.trim()); }}>
      <label>Find a registered collector<input maxLength={120} value={search} onChange={event => setSearch(event.target.value)} /></label>
      <div className="ad-rental-align"><button className="ad-button ad-secondary" disabled={directory.busy}>Search directory</button></div>
      <AdminError text={directory.error} />
    </form>
    <form className="ad-form-grid" onSubmit={submit}>
      <label>Work order reference<input required readOnly={Boolean(caseId)} list={caseId ? undefined : orderSuggestions}
        placeholder="Search or enter a reference"
        value={workOrderReference} onChange={event => { setReference(event.target.value); setLineId(''); }} /></label>
      <label>Approved rental on this order
        <select required value={lineId} onChange={event => setLineId(event.target.value)}>
          <option value="">Select the matching item</option>
          {lines.data?.map(line => <option key={line.id} value={line.id} disabled={line.quantity !== query.quantity}>
            {line.quantity} × {line.name} · {money(line.estimateCents)} estimate
          </option>)}
        </select>
      </label>
      {workOrderReference && !lines.data?.length && <p>Check the order reference and approved rental items.</p>}
      <label><input type="checkbox" required /> I verified item compatibility, pickup and return hours.</label>
      {!caseId && <datalist id={orderSuggestions}>{orders.data?.map(order => order.reference &&
        <option key={order.workCaseId} value={order.reference}>{order.title}</option>)}</datalist>}
      <label>Registered collector<select value={collectorAccountId} onChange={event => setCollectorAccountId(event.target.value)}>
        <option value="">Enter a name manually</option>{directory.data?.items.filter(person => person.submitted).map(person =>
          <option key={person.accountId} value={person.accountId}>{person.name} · {person.serviceArea || person.email}</option>)}
      </select></label>
      {!collectorAccountId && <label>Collector’s name<input required maxLength={120} value={collector} onChange={event => setCollector(event.target.value)} /></label>}
      <div className="ad-form-wide"><AdminError text={action.error} />
        <button className="ad-button ad-primary" disabled={action.busy}>{action.busy ? 'Placing hold…' : 'Place equipment hold'}</button>
      </div>
    </form>
  </section>;
}

function BookingCard({ booking, onChange }: { booking: RentalBooking; onChange: () => void }) {
  const [event, setEvent] = useState<BookingAction | null>(null);
  const [condition, setCondition] = useState('');
  const [note, setNote] = useState('');
  const [inspectionRequired, setInspectionRequired] = useState(false);
  const action = useAdminAction();
  const source = bookingSource(booking);
  const transitions: BookingAction[] = booking.status === 'held' ? (booking.customerApproved ? ['confirm', 'cancel'] : ['cancel'])
    : booking.status === 'confirmed' ? ['pick_up', 'cancel']
    : booking.status === 'picked_up' ? ['return'] : [];
  const conditionRequired = event === 'pick_up' || event === 'return';
  function submit(formEvent: FormEvent) {
    formEvent.preventDefault();
    if (!event) return;
    void action.run(async () => {
      await api<RentalBooking>(bookingPath(booking.id), { action: event, condition: condition.trim(), note: note.trim(), inspectionRequired });
      onChange();
    });
  }
  return <article className="ad-booking-card">
    <div className="ad-rental-inline-head">
      <div><h3>{booking.quantity} × {booking.itemName}</h3>
        <a className="ad-text-button" href={workOrderLink(booking.workCaseId)}>{booking.workOrderReference}</a></div>
      <BookingStatus booking={booking} />
      {booking.status === 'held' && <span>{booking.customerApproved ? 'Customer approved' : 'Awaiting customer approval'}</span>}
    </div>
    <dl className="ad-booking-facts">
      <div><dt>Pickup</dt><dd>{rentalDate(booking.pickupAt)}</dd></div>
      <div><dt>Return due</dt><dd>{rentalDate(booking.returnAt)}</dd></div>
      {booking.pickedUpAt && <div><dt>Picked up at</dt><dd>{rentalDate(booking.pickedUpAt)}</dd></div>}
      {booking.returnedAt && <div><dt>Returned at</dt><dd>{rentalDate(booking.returnedAt)}</dd></div>}
      {source && <div><dt>Source</dt><dd>{source}</dd></div>}
      <div><dt>Collector</dt><dd>{booking.collector}</dd></div>
      <div><dt>Quoted rental and deposit</dt><dd>{money(booking.rateTotalCents)} rental · {money(booking.depositTotalCents)} deposit</dd></div>
      {booking.holdExpiresAt && booking.status === 'held' && <div><dt>Hold expires</dt><dd>{rentalDate(booking.holdExpiresAt)}</dd></div>}
      {booking.pickupAddress && <div><dt>Pickup location</dt><dd>{booking.pickupAddress}</dd></div>}
      {booking.pickupContact && <div><dt>Handoff contact</dt><dd>{booking.pickupContact}</dd></div>}
      {booking.pickupCondition && <div><dt>Pickup condition</dt><dd>{booking.pickupCondition}</dd></div>}
      {booking.returnCondition && <div><dt>Return condition</dt><dd>{booking.returnCondition}</dd></div>}
      {booking.note && <div><dt>Handoff note</dt><dd>{booking.note}</dd></div>}
    </dl>
    {!event && transitions.length > 0 && <div className="ad-rental-actions">{transitions.map(next =>
      <button key={next} className="ad-button ad-secondary" onClick={() => { setEvent(next); setCondition(''); setNote(''); setInspectionRequired(false); }}>{bookingActions[next]}</button>)}</div>}
    {event && <form className="ad-form-grid ad-rental-hold" onSubmit={submit}>
      {event === 'confirm' && <p className="ad-form-wide">Confirm pickup and return timing with the source. {booking.collectorAccountId
        ? 'The assigned collector will get an in-app notification.'
        : 'Share the handoff details with the collector.'}</p>}
      {conditionRequired && <label className="ad-form-wide">{label(event) + ' condition'}
        <textarea rows={2} required maxLength={500} value={condition} onChange={change => setCondition(change.target.value)} /></label>}
      {event === 'return' && <label className="ad-form-wide ad-rental-check"><input type="checkbox" checked={inspectionRequired}
        onChange={change => setInspectionRequired(change.target.checked)} />Pause this listing for inspection</label>}
      <label className="ad-form-wide">Note (optional)<input maxLength={500} value={note} onChange={change => setNote(change.target.value)} /></label>
      <div className="ad-form-wide"><AdminError text={action.error} /><div className="ad-rental-actions">
        <button className="ad-button ad-primary" disabled={action.busy}>{action.busy ? 'Saving…' : bookingActions[event]}</button>
        <button className="ad-button ad-secondary" type="button" disabled={action.busy} onClick={() => setEvent(null)}>Back</button>
      </div></div>
    </form>}
  </article>;
}
