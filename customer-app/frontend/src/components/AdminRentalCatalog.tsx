import { useId, useState, type FormEvent } from 'react';
import { ArrowRight, ArrowUpRight, Plus, Search, Wrench } from 'lucide-react';
import { api } from '../lib/api';
import { money } from '../lib/executor';
import { rentalCategories, rentalConditions, rentalDate, rentalInputDate, rentalIsoDate, type RentalListing, type RentalListingInput, type RentalSupplier } from '../lib/rental-api';
import { AdminError, DetailHeading, Empty, SearchField, Status, useAdminAction } from './AdminCommon';

const base = '/api/admin/rentals';
const timestampZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
export const rentalSourceNames = {
  individual: 'Individual owner', partner: 'Rental partner', owned: 'Doneeo storage',
} as const;
type RentalSourceType = keyof typeof rentalSourceNames;

export function rentalSourceType(listing: RentalListing, supplier?: RentalSupplier): RentalSourceType {
  return listing.ownerAccountId ? 'individual' : supplier?.type ?? 'partner';
}

export function dispatchLink(listing?: Pick<RentalListing, 'name' | 'category'>) {
  return '#equipment?' + new URLSearchParams({ view: 'reservations',
    ...(listing ? { item: listing.name, category: listing.category } : {}),
  });
}

export function listingStatus(listing: RentalListing, supplier: RentalSupplier | undefined, now: number) {
  if (!listing.active) return { text: 'Listing paused', tone: 'plain' } as const;
  if (supplier?.active === false) return { text: 'Pickup location paused', tone: 'plain' } as const;
  if (listing.condition !== 'ready') return { text: rentalConditions[listing.condition], tone: 'warning' } as const;
  if (listing.quantity < 1) return { text: 'Out of stock', tone: 'warning' } as const;
  if (listing.availableUntil && Date.parse(listing.availableUntil) <= now) return { text: 'Window ended', tone: 'plain' } as const;
  if (listing.availableFrom && Date.parse(listing.availableFrom) > now) return { text: 'Opens later', tone: 'waiting' } as const;
  if (listing.blackouts.some(window => Date.parse(window.start) <= now && now < Date.parse(window.end))) {
    return { text: 'Blocked now', tone: 'waiting' } as const;
  }
  return { text: 'Listing active', tone: 'ok' } as const;
}

export function listingWindow({ availableFrom, availableUntil }: RentalListing) {
  if (availableFrom && availableUntil) return `${rentalDate(availableFrom)} to ${rentalDate(availableUntil)}`;
  if (availableFrom) return `From ${rentalDate(availableFrom)}`;
  if (availableUntil) return `Until ${rentalDate(availableUntil)}`;
  return 'No date limits';
}

function NumericCoordinates({ latitude, longitude, onChange }: {
  latitude: string; longitude: string; onChange: (latitude: string, longitude: string) => void;
}) {
  return <details className="ad-form-wide ad-rental-coordinates">
    <summary>Map position (optional)</summary>
    <div className="ad-form-grid">
      <label>Latitude<input type="number" min="-90" max="90" step="any" value={latitude} onChange={event => onChange(event.target.value, longitude)} /></label>
      <label>Longitude<input type="number" min="-180" max="180" step="any" value={longitude} onChange={event => onChange(latitude, event.target.value)} /></label>
    </div>
  </details>;
}

export function RentalSuppliers({ suppliers, startNew, onChange }: { suppliers: RentalSupplier[]; startNew: boolean; onChange: () => void }) {
  const [editing, setEditing] = useState<RentalSupplier | 'new' | null>(startNew ? 'new' : null);
  if (editing) return <SupplierForm supplier={editing === 'new' ? undefined : editing} onBack={() => setEditing(null)} onSaved={() => {
    setEditing(null);
    onChange();
  }} />;
  return <section className="ad-card">
    <div className="ad-card-heading"><div><h2>Pickup locations</h2><p>Add a local rental partner branch or a Doneeo storage location. Individual owners provide the pickup address for each listing.</p></div>
      <button className="ad-button ad-primary" onClick={() => setEditing('new')}><Plus size={17} />Add pickup location</button>
    </div>
    {suppliers.length ? <div className="ad-table-scroll"><table className="ad-table">
      <thead><tr><th>Name</th><th>Type</th><th>Pickup location</th><th>Pickup and return hours</th><th>Status</th><th><span className="ad-sr">Open supplier site</span></th></tr></thead>
      <tbody>{suppliers.map(site => <tr key={site.id}>
        <td><button className="ad-text-button" onClick={() => setEditing(site)}>{site.name}</button><small>{site.contact}</small></td>
        <td>{rentalSourceNames[site.type]}</td>
        <td>{site.area}<small>{site.address}</small></td><td>{site.hours || 'Confirm with supplier'}</td>
        <td><Status text={site.active ? 'Active' : 'Paused'} tone={site.active ? 'ok' : 'plain'} /></td>
        <td><button className="ad-icon-button" aria-label={'Edit ' + site.name} onClick={() => setEditing(site)}><ArrowUpRight size={17} /></button></td>
      </tr>)}</tbody>
    </table></div> : <Empty title="No pickup locations yet">Add a rental partner branch or a Doneeo storage location to list its equipment.</Empty>}
  </section>;
}

function SupplierForm({ supplier, onBack, onSaved }: { supplier?: RentalSupplier; onBack: () => void; onSaved: () => void }) {
  const [draft, setDraft] = useState(() => ({
    name: supplier?.name ?? '', type: supplier?.type ?? 'partner', address: supplier?.address ?? '',
    area: supplier?.area ?? '', contact: supplier?.contact ?? '', hours: supplier?.hours ?? '',
    latitude: supplier?.latitude?.toString() ?? '', longitude: supplier?.longitude?.toString() ?? '',
    active: supplier?.active ?? true,
  }));
  const action = useAdminAction();
  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      await api<RentalSupplier>(base + '/suppliers' + (supplier ? '/' + encodeURIComponent(supplier.id) : ''), {
        ...draft, latitude: draft.latitude === '' ? null : Number(draft.latitude), longitude: draft.longitude === '' ? null : Number(draft.longitude),
      });
      onSaved();
    });
  }
  return <div>
    <DetailHeading title={supplier ? 'Edit pickup location' : 'Add pickup location'} onBack={onBack} backLabel="Pickup locations" />
    <section className="ad-card ad-content ad-equipment-form">
      <form className="ad-form-grid" onSubmit={submit}>
        <label>Site or branch name<input value={draft.name} required maxLength={120} onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
        <label>Source type<select value={draft.type} onChange={event => setDraft({ ...draft, type: event.target.value as RentalSupplier['type'] })}>
          <option value="partner">Rental partner</option><option value="owned">Doneeo storage</option>
        </select></label>
        <label>Pickup address<input value={draft.address} required maxLength={250} onChange={event => setDraft({ ...draft, address: event.target.value })} /></label>
        <label>City or neighborhood<input value={draft.area} required maxLength={120} onChange={event => setDraft({ ...draft, area: event.target.value })} /></label>
        <label>Handoff contact<input value={draft.contact} maxLength={250} onChange={event => setDraft({ ...draft, contact: event.target.value })} /></label>
        <label>Pickup and return hours<input value={draft.hours} maxLength={400} placeholder="e.g. Mon–Fri, 8 am to 5 pm" onChange={event => setDraft({ ...draft, hours: event.target.value })} /></label>
        <NumericCoordinates latitude={draft.latitude} longitude={draft.longitude} onChange={(latitude, longitude) => setDraft({ ...draft, latitude, longitude })} />
        <label className="ad-check ad-form-wide"><input type="checkbox" checked={draft.active} onChange={event => setDraft({ ...draft, active: event.target.checked })} />Accepting new rental reservations</label>
        <div className="ad-form-wide">
          <AdminError text={action.error} />
          <button className="ad-button ad-primary" disabled={action.busy}>{action.busy ? 'Saving…' : 'Save pickup location'}</button>
        </div>
      </form>
    </section>
  </div>;
}

export function RentalListings({ suppliers, listings, ownerId, onChange }: {
  suppliers: RentalSupplier[]; listings: RentalListing[]; ownerId: string; onChange: () => void;
}) {
  const [search, setSearch] = useState('');
  const [source, setSource] = useState<RentalSourceType | ''>('');
  const [category, setCategory] = useState('');
  const [editing, setEditing] = useState<RentalListing | 'new' | null>(null);
  const siteById = new Map(suppliers.map(site => [site.id, site]));
  const inventory = ownerId ? listings.filter(item => item.ownerAccountId === ownerId) : listings;
  const rows = inventory.map(item => {
    const site = item.supplierId ? siteById.get(item.supplierId) : undefined;
    return { item, site, type: rentalSourceType(item, site) };
  });
  const sources = (Object.entries(rentalSourceNames) as Array<[RentalSourceType, string]>).map(([type, name]) => ({
    type, name, count: rows.filter(row => row.type === type).length,
  }));
  const categories = [...new Set(inventory.map(item => item.category))].sort((left, right) => left.localeCompare(right));
  const term = search.trim().toLowerCase();
  const visible = rows.filter(({ item, type }) => (!source || type === source) && (!category || item.category === category) &&
    [item.name, item.ownerName, item.category, item.area, item.pickupAddress, item.specs].some(field => field.toLowerCase().includes(term)));
  const hasSites = suppliers.some(site => site.active);
  const now = Date.now();
  if (editing) return <ListingForm supplierSites={suppliers} listing={editing === 'new' ? undefined : editing}
    onBack={() => setEditing(null)} onSaved={() => { setEditing(null); onChange(); }} />;

  return <section className="ad-card ad-rental-inventory">
    <div className="ad-card-heading"><div><h2>Rental inventory</h2><p>{ownerId
      ? inventory[0] ? 'Listings from ' + inventory[0].ownerName : 'Listings associated with this provider'
      : 'Equipment from individual owners, local rental partners and Doneeo storage.'}</p></div>
      <div className="ad-rental-actions">
        {ownerId && <a className="ad-button ad-secondary" href="#equipment?view=listings">Show all inventory</a>}
        <a className="ad-button ad-secondary" href={dispatchLink()}><Search size={16} aria-hidden="true" />Find for a job</a>
        {!ownerId && (hasSites ? <button className="ad-button ad-primary" onClick={() => setEditing('new')}><Plus size={17} aria-hidden="true" />Add listing</button>
          : <a className="ad-button ad-primary" href="#equipment?view=suppliers&new=1"><Plus size={17} aria-hidden="true" />Add pickup location</a>)}
      </div>
    </div>
    <div className="ad-filters">
      <SearchField value={search} onChange={setSearch} placeholder="Search equipment, owner or pickup area" />
      {!ownerId && <select aria-label="Filter rental inventory by source" value={source} onChange={event => setSource(event.target.value as RentalSourceType | '')}>
        <option value="">All sources ({inventory.length})</option>
        {sources.map(({ type, name, count }) => <option key={type} value={type}>{name} ({count})</option>)}
      </select>}
      <select aria-label="Filter rental inventory by category" value={category} onChange={event => setCategory(event.target.value)}>
        <option value="">All categories</option>{categories.map(name => <option key={name}>{name}</option>)}
      </select>
    </div>
    {visible.length ? <>
      <div className="ad-table-scroll"><table className="ad-table ad-rental-inventory-table">
        <thead><tr><th scope="col">Equipment</th><th scope="col">Source and pickup</th><th scope="col">Stock</th><th scope="col">Availability</th><th scope="col" className="ad-number">Unit rate</th></tr></thead>
        <tbody>{visible.map(({ item, site, type }) => <tr key={item.id}>
          <td><button className="ad-text-button" onClick={() => setEditing(item)}>{item.name}</button><small>{item.category}</small></td>
          <td>{item.ownerName}<small>{rentalSourceNames[type]}{item.area && ` · ${item.area}`}</small>
            {item.pickupAddress && <small>{item.pickupAddress}</small>}</td>
          <td>{item.quantity} {item.quantity === 1 ? 'unit' : 'units'}<small>{rentalConditions[item.condition]}</small></td>
          <td><Status {...listingStatus(item, site, now)} /><small>{listingWindow(item)}</small></td>
          <td className="ad-number">{money(item.rateCents)} / {item.rateUnit}</td>
        </tr>)}</tbody>
      </table></div>
      <p className="ad-rental-inventory-note ad-muted">Use Find for a job to check bookable quantities for specific pickup and return dates.</p>
    </> : <Empty title="No rental listings found">{term || source || category ? 'Try a different search or filter.'
      : ownerId ? 'Create a rental draft from the provider profile to add equipment to this inventory.'
      : 'Add a listing for a pickup location. Individual owners can list equipment from their Doneeo accounts.'}</Empty>}
  </section>;
}

function ListingForm({ supplierSites, listing, onBack, onSaved }: {
  supplierSites: RentalSupplier[]; listing?: RentalListing; onBack: () => void; onSaved: () => void;
}) {
  const originalSite = supplierSites.find(site => site.id === listing?.supplierId);
  const inheritsCoordinates = originalSite?.latitude === listing?.latitude && originalSite?.longitude === listing?.longitude;
  const [draft, setDraft] = useState(() => ({
    supplierId: listing?.supplierId ?? '',
    name: listing?.name ?? '', category: listing?.category ?? '', specs: listing?.specs ?? '',
    condition: listing?.condition ?? 'inspection_due', quantity: listing?.quantity ?? 1,
    rate: String((listing?.rateCents ?? 0) / 100), rateUnit: listing?.rateUnit ?? 'day',
    deposit: String((listing?.depositCents ?? 0) / 100), pickupAddress: listing?.pickupAddress === originalSite?.address ? '' : listing?.pickupAddress ?? '',
    pickupContact: listing?.pickupContact === originalSite?.contact ? '' : listing?.pickupContact ?? '',
    area: listing?.area === originalSite?.area ? '' : listing?.area ?? '',
    latitude: inheritsCoordinates ? '' : listing?.latitude?.toString() ?? '', longitude: inheritsCoordinates ? '' : listing?.longitude?.toString() ?? '',
    availableFrom: rentalInputDate(listing?.availableFrom), availableUntil: rentalInputDate(listing?.availableUntil),
    blackouts: listing?.blackouts.map(window => ({ start: rentalInputDate(window.start), end: rentalInputDate(window.end) })) ?? [],
    active: listing?.active ?? true,
  }));
  const categoryOptions = useId();
  const action = useAdminAction();
  const individualOwned = Boolean(listing?.ownerAccountId);
  const sites = listing ? supplierSites.filter(site => site.id === listing.supplierId)
    : supplierSites.filter(site => site.active);
  const set = <K extends keyof typeof draft,>(key: K, value: (typeof draft)[K]) => setDraft(previous => ({ ...previous, [key]: value }));

  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      const blackouts = draft.blackouts.map(window => {
        const start = rentalIsoDate(window.start), end = rentalIsoDate(window.end);
        if (!start || !end || start >= end) throw new Error('Enter a valid start and end for every blocked period.');
        return { start, end };
      });
      const data: RentalListingInput = {
        name: draft.name, category: draft.category, specs: draft.specs, condition: draft.condition,
        supplierId: draft.supplierId || null, quantity: draft.quantity, rateUnit: draft.rateUnit,
        rateCents: Math.round(Number(draft.rate) * 100), depositCents: Math.round(Number(draft.deposit) * 100),
        pickupAddress: draft.pickupAddress, pickupContact: draft.pickupContact, area: draft.area, latitude: draft.latitude ? Number(draft.latitude) : null,
        longitude: draft.longitude ? Number(draft.longitude) : null, availableFrom: rentalIsoDate(draft.availableFrom),
        availableUntil: rentalIsoDate(draft.availableUntil), blackouts, active: draft.active,
      };
      await api<RentalListing>(base + '/listings' + (listing ? '/' + encodeURIComponent(listing.id) : ''), data);
      onSaved();
    });
  }

  return <div>
    <DetailHeading title={listing ? listing.name : 'Add equipment listing'}
      caption={listing ? listing.ownerName + ' · ' + rentalSourceNames[rentalSourceType(listing, originalSite)] : undefined}
      onBack={onBack} backLabel="Rental inventory" />
    <section className="ad-card ad-content ad-equipment-form">
      {individualOwned && listing ? <>
        <div className="ad-rental-inline-head"><h3><Wrench />Equipment details</h3><Status {...listingStatus(listing, undefined, Date.now())} /></div>
        <dl className="ad-facts">
          <div><dt>Category</dt><dd>{listing.category}</dd></div>
          <div><dt>Condition</dt><dd>{rentalConditions[listing.condition]}</dd></div>
          <div><dt>Units listed</dt><dd>{listing.quantity}</dd></div>
          <div><dt>Pickup</dt><dd>{listing.pickupAddress || listing.area}</dd></div>
          {listing.pickupContact && <div><dt>Handoff contact</dt><dd>{listing.pickupContact}</dd></div>}
          <div><dt>Rental rate</dt><dd>{money(listing.rateCents)} / {listing.rateUnit}</dd></div>
          <div><dt>Refundable deposit</dt><dd>{money(listing.depositCents)} per unit</dd></div>
          <div><dt>Listing window</dt><dd>{listingWindow(listing)}</dd></div>
        </dl>
        {listing.specs && <div className="ad-section"><h3>Specifications and accessories</h3><p>{listing.specs}</p></div>}
        {listing.blackouts.length > 0 && <ul className="ad-stacked-list">{listing.blackouts.map(window =>
          <li key={window.start + window.end}><strong>Blocked</strong><span>{rentalDate(window.start)} to {rentalDate(window.end)}</span></li>)}</ul>}
        <IndividualStockForm listing={listing} onSaved={onSaved} />
      </> : <>
        <h3><Wrench />Rental listing</h3>
        {!sites.length && <p>Add a pickup location before creating a listing. <a className="ad-text-button" href="#equipment?view=suppliers&new=1">Add pickup location</a></p>}
        <form className="ad-form-grid" onSubmit={submit}>
          <label className="ad-form-wide">Pickup location<select required disabled={Boolean(listing)} value={draft.supplierId} onChange={event => set('supplierId', event.target.value)}>
            <option value="">Select a pickup location</option>{sites.map(site => <option value={site.id} key={site.id}>{site.name} · {rentalSourceNames[site.type]} · {site.area}</option>)}
          </select>{listing && <small>To stock a different location, create a separate listing.</small>}</label>
          <label>Equipment name<input required maxLength={120} value={draft.name} onChange={event => set('name', event.target.value)} /></label>
          <label>Category<input required maxLength={80} list={categoryOptions} value={draft.category} onChange={event => set('category', event.target.value)} /></label>
          <datalist id={categoryOptions}>{rentalCategories.map(name => <option key={name} value={name} />)}</datalist>
          <label className="ad-form-wide">Specifications and included accessories<textarea rows={2} maxLength={1200} value={draft.specs} onChange={event => set('specs', event.target.value)} /></label>
          <label>Condition<select value={draft.condition} onChange={event => set('condition', event.target.value as RentalListing['condition'])}>
            {Object.entries(rentalConditions).map(([value, text]) => <option value={value} key={value}>{text}</option>)}
          </select></label>
          <label>Units in this condition<input type="number" min="0" max="100000" step="1" required value={draft.quantity} onChange={event => set('quantity', Number(event.target.value))} /></label>
          <label>Rental rate per unit (CAD)<input type="number" min="0" max="100000" step=".01" required value={draft.rate} onChange={event => set('rate', event.target.value)} /></label>
          <label>Billing interval<select value={draft.rateUnit} onChange={event => set('rateUnit', event.target.value as RentalListing['rateUnit'])}>
            <option value="day">Per day</option><option value="hour">Per hour</option>
          </select></label>
          <label>Refundable deposit per unit (CAD)<input type="number" min="0" max="100000" step=".01" required value={draft.deposit} onChange={event => set('deposit', event.target.value)} /></label>
          <label>Pickup address override<input value={draft.pickupAddress} placeholder="Use pickup location address" maxLength={250} onChange={event => set('pickupAddress', event.target.value)} /></label>
          <label>Pickup area override<input value={draft.area} placeholder="Use pickup location area" maxLength={120} onChange={event => set('area', event.target.value)} /></label>
          <label>Handoff contact override<input value={draft.pickupContact} placeholder="Use pickup location contact" maxLength={250} onChange={event => set('pickupContact', event.target.value)} /></label>
          <NumericCoordinates latitude={draft.latitude} longitude={draft.longitude} onChange={(latitude, longitude) => setDraft({ ...draft, latitude, longitude })} />
          <fieldset className="ad-form-wide ad-rental-window">
            <legend>Availability window</legend><p className="ad-muted">Times use {timestampZone}. Leave a bound empty to leave that end open.</p>
            <div className="ad-form-grid">
              <label>Available from<input type="datetime-local" value={draft.availableFrom} onChange={event => set('availableFrom', event.target.value)} /></label>
              <label>Available until<input type="datetime-local" value={draft.availableUntil} onChange={event => set('availableUntil', event.target.value)} /></label>
            </div>
            {draft.blackouts.map((window, index) => <div className="ad-rental-blackout" key={index}>
              <label>Blocked from<input type="datetime-local" required value={window.start} onChange={event =>
                set('blackouts', draft.blackouts.map((value, i) => i === index ? { ...value, start: event.target.value } : value))} /></label>
              <label>Blocked until<input type="datetime-local" required value={window.end} onChange={event =>
                set('blackouts', draft.blackouts.map((value, i) => i === index ? { ...value, end: event.target.value } : value))} /></label>
              <button type="button" className="ad-button ad-secondary" onClick={() => set('blackouts', draft.blackouts.filter((_, i) => i !== index))}>Remove block</button>
            </div>)}
            <button type="button" className="ad-button ad-secondary" disabled={draft.blackouts.length >= 60}
              onClick={() => set('blackouts', [...draft.blackouts, { start: '', end: '' }])}>Block a period</button>
          </fieldset>
          <label className="ad-check ad-form-wide"><input type="checkbox" checked={draft.active} onChange={event => set('active', event.target.checked)} />Active rental listing</label>
          <div className="ad-form-wide ad-rental-actions"><AdminError text={action.error} />
            <button className="ad-button ad-primary" disabled={action.busy || !sites.length}>{action.busy ? 'Saving…' : 'Save rental listing'}</button>
            {listing && <a className="ad-button ad-secondary" href={dispatchLink(listing)}>Check availability <ArrowRight size={16} /></a>}
          </div>
        </form>
      </>}
    </section>
  </div>;
}

function IndividualStockForm({ listing, onSaved }: { listing: RentalListing; onSaved: () => void }) {
  const [quantity, setQuantity] = useState(String(listing.quantity));
  const [condition, setCondition] = useState(listing.condition);
  const [active, setActive] = useState(listing.active);
  const action = useAdminAction();
  const changed = Number(quantity) !== listing.quantity || condition !== listing.condition || active !== listing.active;
  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      await api<RentalListing>(base + '/listings/' + encodeURIComponent(listing.id) + '/stock', { quantity: Number(quantity), condition, active });
      onSaved();
    });
  }

  return <form className="ad-form-grid ad-rental-stock-form" onSubmit={submit}>
    <h3 className="ad-form-wide">Rental stock controls</h3>
    <label>Units listed<input type="number" min="0" max="100000" step="1" required value={quantity} onChange={event => setQuantity(event.target.value)} /></label>
    <label>Condition<select value={condition} onChange={event => setCondition(event.target.value as RentalListing['condition'])}>
      {Object.entries(rentalConditions).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select></label>
    <label className="ad-check ad-form-wide"><input type="checkbox" checked={active} onChange={event => setActive(event.target.checked)} />Accepting new rental reservations</label>
    <div className="ad-form-wide">
      <AdminError text={action.error} />
      <div className="ad-rental-actions">
        <button className="ad-button ad-primary" disabled={action.busy || !changed}>{action.busy ? 'Saving…' : 'Save stock'}</button>
        <a className="ad-button ad-secondary" href={dispatchLink(listing)}>Check availability <ArrowRight size={16} /></a>
      </div>
    </div>
  </form>;
}
