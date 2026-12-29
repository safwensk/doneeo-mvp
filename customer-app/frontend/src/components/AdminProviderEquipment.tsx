import { useCallback, useId, useState, type FormEvent } from 'react';
import { ArrowUpRight, Plus } from 'lucide-react';
import { api } from '../lib/api';
import { money } from '../lib/executor';
import { rentalCategories, rentalConditions, rentalIsoDate, type RentalCondition, type RentalListing, type RentalListingInput } from '../lib/rental-api';
import { AdminError, Empty, Status, useAdminAction, useAdminData, ViewState } from './AdminCommon';
import { dispatchLink, listingStatus, listingWindow } from './AdminRentalCatalog';

type Stock = Pick<RentalListing, 'quantity' | 'condition' | 'active'>;

const equipmentPath = (accountId: string) => '/api/admin/providers/' + encodeURIComponent(accountId) + '/equipment';
const toolKey = (name: string) => name.trim().toLocaleLowerCase();

export function ProviderEquipment({ accountId, kit, fallbackEquipment, submitted = true }: {
  accountId: string;
  kit?: string[] | null;
  fallbackEquipment?: string | null;
  submitted?: boolean;
}) {
  const heading = useId();
  const path = equipmentPath(accountId);
  const load = useCallback(() => api<RentalListing[]>(path), [path]);
  const request = useAdminData(load);
  const [draftName, setDraftName] = useState<string | null>(null);
  const [saved, setSaved] = useState<RentalListing[]>([]);
  const listings = [...new Map([...(request.data ?? []), ...saved].map(listing => [listing.id, listing])).values()];
  const toolNames = kit ?? fallbackEquipment?.split(/[,\n]+/) ?? [];
  const tools = new Map(toolNames.filter(name => name.trim()).map(name => [toolKey(name), name.trim()]));
  const listedNames = new Set(listings.map(listing => toolKey(listing.name)));
  const jobOnly = [...tools].filter(([key]) => !listedNames.has(key));
  const saveListing = (listing: RentalListing) => setSaved(previous => [...previous.filter(item => item.id !== listing.id), listing]);
  const inventoryLink = '#equipment?' + new URLSearchParams({ view: 'listings', owner: accountId });
  const now = Date.now();

  return <section className="ad-card ad-section ad-provider-equipment" aria-labelledby={heading}>
    <div className="ad-card-heading">
      <div><h2 id={heading}>Equipment and rentals</h2><p>Review the tools this provider brings to jobs and manage their listings in the shared rental inventory.</p></div>
      <div className="ad-rental-actions">
        <a className="ad-button ad-secondary" href={inventoryLink}>View provider inventory <ArrowUpRight size={16} aria-hidden="true" /></a>
        {submitted && <button className="ad-button ad-secondary" type="button" onClick={() => setDraftName('')}><Plus size={17} aria-hidden="true" />Add rental draft</button>}
      </div>
    </div>
    {draftName !== null && <ProviderRentalDraft key={draftName} path={path} name={draftName}
      onClose={() => setDraftName(null)} onSave={listing => { saveListing(listing); setDraftName(null); }} />}
    <ViewState {...request}>
      {listings.length || jobOnly.length ? <div className="ad-table-scroll"><table className="ad-table ad-provider-equipment-table">
        <thead><tr><th scope="col">Equipment</th><th scope="col">Units listed</th><th scope="col">Condition</th><th scope="col">Rental status</th><th scope="col">Actions</th></tr></thead>
        <tbody>
          {listings.map(listing => <ProviderStockRow key={listing.id} listing={listing} path={path} jobTool={tools.has(toolKey(listing.name))} now={now} onSave={saveListing} />)}
          {jobOnly.map(([key, name]) => <tr key={'kit:' + key}>
            <th scope="row">{name}<small>Job kit only</small></th>
            <td>—</td><td>—</td><td><Status text="Job use" /></td>
            <td>{submitted && <button className="ad-button ad-secondary" type="button" aria-label={'Create rental draft for ' + name}
              onClick={() => setDraftName(name)}>Create rental draft</button>}</td>
          </tr>)}
        </tbody>
      </table></div> : <Empty title="No equipment listed" />}
    </ViewState>
  </section>;
}

function ProviderStockRow({ listing, path, jobTool, now, onSave }: {
  listing: RentalListing;
  path: string;
  jobTool: boolean;
  now: number;
  onSave: (listing: RentalListing) => void;
}) {
  const formId = useId();
  const [quantity, setQuantity] = useState(String(listing.quantity));
  const [condition, setCondition] = useState(listing.condition);
  const [active, setActive] = useState(listing.active);
  const [saved, setSaved] = useState(false);
  const action = useAdminAction();
  const changed = quantity !== String(listing.quantity) || condition !== listing.condition || active !== listing.active;

  function submit(event: FormEvent) {
    event.preventDefault();
    const input: Stock = { quantity: Number(quantity), condition, active };
    void action.run(async () => {
      onSave(await api<RentalListing>(path + '/' + encodeURIComponent(listing.id), input));
      setSaved(true);
    });
  }

  return <tr>
    <th scope="row">
      {listing.name}<small>{jobTool ? 'Job kit and rental listing' : 'Rental listing'}</small>
      <small>{listing.category} · {money(listing.rateCents)} / {listing.rateUnit}</small>
      <small>{listing.area ? 'Pickup area · ' + listing.area : 'Private pickup address on file'}</small>
    </th>
    <td><input className="ad-provider-equipment-quantity" aria-label={'Quantity for ' + listing.name} type="number" min={0} max={100000}
      required value={quantity} form={formId} disabled={action.busy} onChange={event => { setQuantity(event.target.value); setSaved(false); }} /></td>
    <td><select aria-label={'Condition for ' + listing.name} form={formId} disabled={action.busy} value={condition}
      onChange={event => { setCondition(event.target.value as RentalCondition); setSaved(false); }}>
      {Object.entries(rentalConditions).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select></td>
    <td>
      <Status {...listingStatus(listing, undefined, now)} />
      <small>{listingWindow(listing)}</small>
      {listing.blackouts.length > 0 && <small>{listing.blackouts.length} blocked {listing.blackouts.length === 1 ? 'period' : 'periods'}</small>}
      <label className="ad-provider-equipment-toggle"><input type="checkbox" role="switch" form={formId} disabled={action.busy}
        aria-label={'Rental availability for ' + listing.name} checked={active}
        onChange={event => { setActive(event.target.checked); setSaved(false); }} />Accept rentals</label>
    </td>
    <td>
      <form id={formId} onSubmit={submit}>
        <button className="ad-button ad-secondary" type="submit" aria-label={'Save ' + listing.name} disabled={!changed || action.busy}>
          {action.busy ? 'Saving…' : 'Save'}
        </button>
      </form>
      <a className="ad-text-button ad-provider-dispatch" href={dispatchLink(listing)}
        aria-label={'Find ' + listing.name + ' for a job'}>Find for a job <ArrowUpRight size={14} aria-hidden="true" /></a>
      {saved && !changed && <small role="status">Saved</small>}
      <AdminError text={action.error} />
    </td>
  </tr>;
}

function ProviderRentalDraft({ path, name, onClose, onSave }: {
  path: string;
  name: string;
  onClose: () => void;
  onSave: (listing: RentalListing) => void;
}) {
  const action = useAdminAction();
  const categoryOptions = useId();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const get = (field: string) => String(fields.get(field) ?? '');
    const input: RentalListingInput = {
      name: get('name'),
      category: get('category'),
      specs: get('specs'),
      condition: get('condition') as RentalCondition,
      quantity: Number(get('quantity')),
      rateCents: Math.round(Number(get('rate')) * 100),
      rateUnit: get('rateUnit') === 'hour' ? 'hour' : 'day',
      depositCents: Math.round(Number(get('deposit')) * 100),
      pickupAddress: get('pickupAddress'),
      pickupContact: get('pickupContact'),
      area: get('area'),
      latitude: null,
      longitude: null,
      availableFrom: rentalIsoDate(get('availableFrom')),
      availableUntil: rentalIsoDate(get('availableUntil')),
      blackouts: [],
      active: false,
    };
    void action.run(async () => onSave(await api<RentalListing>(path, input)));
  }

  return <section className="ad-content ad-provider-equipment-draft">
    <h3>Add rental draft</h3>
    <p className="ad-muted">Use the pickup address provided for this item. Confirm availability with the provider before accepting rentals.</p>
    <form className="ad-form-grid" onSubmit={submit}>
      <label>Equipment name<input name="name" defaultValue={name} required maxLength={120} /></label>
      <label>Category<input name="category" list={categoryOptions} required maxLength={80} /></label>
      <datalist id={categoryOptions}>{rentalCategories.map(category => <option key={category} value={category} />)}</datalist>
      <label className="ad-form-wide">Specifications and accessories<input name="specs" maxLength={1200} /></label>
      <label>Quantity<input name="quantity" type="number" defaultValue={1} min={0} max={100000} required /></label>
      <label>Condition<select name="condition" defaultValue="inspection_due">
        {Object.entries(rentalConditions).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select></label>
      <label>Rental rate per unit (CAD)<input name="rate" type="number" min={0} max={100000} step=".01" required /></label>
      <label>Billing interval<select name="rateUnit" defaultValue="day"><option value="day">Per day</option><option value="hour">Per hour</option></select></label>
      <label>Refundable deposit (CAD)<input name="deposit" type="number" min={0} max={100000} step=".01" /></label>
      <label>Pickup area<input name="area" maxLength={120} /></label>
      <label className="ad-form-wide">Private rental pickup address<input name="pickupAddress" required maxLength={250} /></label>
      <label className="ad-form-wide">Pickup contact or instructions<input name="pickupContact" maxLength={250} /></label>
      <label>Available from<input name="availableFrom" type="datetime-local" /></label>
      <label>Available until<input name="availableUntil" type="datetime-local" /></label>
      <div className="ad-form-wide"><AdminError text={action.error} />
        <div className="ad-rental-actions">
          <button className="ad-button ad-primary" type="submit" disabled={action.busy}>{action.busy ? 'Saving…' : 'Save rental draft'}</button>
          <button className="ad-button ad-secondary" type="button" onClick={onClose} disabled={action.busy}>Cancel</button>
        </div>
      </div>
    </form>
  </section>;
}
