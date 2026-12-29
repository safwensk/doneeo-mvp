import { useState, type FormEvent } from 'react';
import { MapPin, X } from 'lucide-react';
import { adminApi, type Provider, type ProviderProximityResult } from '../lib/admin-api';
import { rentalIsoDate } from '../lib/rental-api';
import { AdminError, Status, useAdminAction } from './AdminCommon';

const outcomes = {
  eligible: 'Within service radius',
  outside_radius: 'Outside service radius',
  unavailable: 'Window unavailable',
  not_eligible: 'Matching eligibility pending',
  address_missing: 'Matching address incomplete',
  route_unavailable: 'Drive estimate unavailable',
} satisfies Record<ProviderProximityResult['status'], string>;

export function ProviderProximity({ selected, onRemove, onOpen }: {
  selected: Provider[];
  onRemove: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const [address, setAddress] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [result, setResult] = useState<{ signature: string; entries: ProviderProximityResult[] } | null>(null);
  const action = useAdminAction();
  const accountIds = selected.map(provider => provider.accountId);
  const signature = JSON.stringify([accountIds, address.trim(), start, end]);

  function compare(event: FormEvent) {
    event.preventDefault();
    setResult(null);
    void action.run(async () => {
      const startAt = rentalIsoDate(start), endAt = rentalIsoDate(end);
      if ((start || end) && (!startAt || !endAt || startAt >= endAt)) {
        throw new Error('Enter both job times and choose an end time after the start.');
      }
      const entries = await adminApi.compareProviders({ accountIds, jobAddress: address.trim(), startAt, endAt });
      setResult({ signature, entries });
    });
  }

  return <section className="ad-proximity" aria-label="Compare provider proximity">
    <div className="ad-proximity-heading">
      <MapPin size={20} aria-hidden="true" />
      <div><h3>Compare travel to a job</h3><p>Select up to three providers from the directory. Add the job window to check who is free.</p></div>
    </div>
    {selected.length > 0 && <ul className="ad-tags ad-proximity-selection">{selected.map(provider => <li key={provider.accountId}>
      {provider.name}
      <button type="button" className="ad-proximity-remove" aria-label={'Remove ' + provider.name + ' from comparison'} onClick={() => onRemove(provider.accountId)}><X size={14} /></button>
    </li>)}</ul>}
    <form className="ad-form-grid" onSubmit={compare}>
      <label className="ad-form-wide">Job address
        <input required minLength={5} maxLength={250} value={address} onChange={event => { setAddress(event.target.value); setResult(null); }} />
      </label>
      <label>Start time (optional)<input type="datetime-local" value={start}
        onChange={event => { setStart(event.target.value); setResult(null); }} /></label>
      <label>End time (optional)<input type="datetime-local" value={end}
        onChange={event => { setEnd(event.target.value); setResult(null); }} /></label>
      <div className="ad-form-wide">
        <p className="ad-proximity-note">Drive estimates use the saved matching addresses and configured map service. Job times use {Intl.DateTimeFormat().resolvedOptions().timeZone}.</p>
        <AdminError text={action.error} />
        <button className="ad-button ad-primary" type="submit" disabled={!selected.length || address.trim().length < 5 || action.busy}>
          {action.busy ? 'Comparing providers…' : 'Compare selected providers'}
        </button>
      </div>
    </form>
    {result && result.signature === signature && <ul className="ad-stacked-list ad-proximity-results" aria-label="Provider travel comparison" aria-live="polite">
      {result.entries.map((entry, index) => <li key={entry.accountId}>
        <div><button type="button" className="ad-text-button" onClick={() => onOpen(entry.accountId)}>{entry.name}</button>
          <small>{entry.message}</small></div>
        <div>
          <Status text={index === 0 && entry.status === 'eligible' ? 'Closest in this comparison' : outcomes[entry.status]}
            tone={entry.status === 'eligible' ? 'ok' : entry.status === 'route_unavailable' ? 'waiting' : 'plain'} />
          {entry.distanceKm !== null && <small>{entry.distanceKm} km by road{entry.driveMinutes !== null ? ' · ' + entry.driveMinutes + ' min' : ''}</small>}
        </div>
      </li>)}
    </ul>}
  </section>;
}
