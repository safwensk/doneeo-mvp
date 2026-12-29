import { useCallback, useRef, useState, type FormEvent } from 'react';
import { ReceiptText } from 'lucide-react';
import { api } from '../lib/api';
import { money } from '../lib/executor';
import { orderPurchaseStatus, type OrderPurchase } from '../lib/order-purchases';
import { AdminError, Status, useAdminAction, useAdminData, ViewState } from './AdminCommon';

type Equipment = { id: string; name: string; source: string; quantity: number | null; cost: number | null };

const purchasePath = (reference: string) => '/api/admin/orders/' + encodeURIComponent(reference) + '/purchases';
const initial = { equipmentItemId: '', item: '', reason: '', quantity: '1', maximum: '' };

function cents(value: string) {
  const amount = Number(value);
  if (!value.trim() || !Number.isFinite(amount) || amount < 0 || amount > 100_000) throw new Error('Enter a valid amount in CAD.');
  return Math.round(amount * 100);
}

export function AdminPurchases({ reference, equipment, closed }: { reference: string; equipment: Equipment[]; closed: boolean }) {
  const [revision, setRevision] = useState(0);
  const [draft, setDraft] = useState(initial);
  const attempt = useRef<{ signature: string; operationId: string } | null>(null);
  const action = useAdminAction();
  const path = purchasePath(reference);
  const load = useCallback(() => { void revision; return api<OrderPurchase[]>(path); }, [path, revision]);
  const { data, ...request } = useAdminData(load);
  const changed = () => setRevision(current => current + 1);

  function propose(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      const terms = {
        equipmentItemId: draft.equipmentItemId, item: draft.item.trim(), quantity: Number(draft.quantity),
        reason: draft.reason.trim(), maxTotalCents: cents(draft.maximum),
      };
      const signature = JSON.stringify(terms);
      if (attempt.current?.signature !== signature) attempt.current = { signature, operationId: crypto.randomUUID() };
      await api<OrderPurchase>(path, { ...terms, operationId: attempt.current.operationId });
      attempt.current = null;
      setDraft(initial);
      changed();
    });
  }

  function useEquipment(id: string) {
    const line = equipment.find(item => item.id === id);
    setDraft(previous => ({
      ...previous, equipmentItemId: id, item: line?.name ?? '',
      quantity: String(line?.quantity ?? 1), maximum: line?.cost == null ? '' : String(line.cost),
    }));
  }

  return <section className="ad-card ad-content ad-section">
    <h3><ReceiptText />Purchases</h3>
    <p>Set an all-in amount for approval, then record the supplier receipt when Doneeo buys the item.</p>
    {!closed && <details className="ad-section">
      <summary>Prepare a purchase</summary>
      <form onSubmit={propose}>
        <fieldset className="ad-form-grid" disabled={action.busy}>
          <label>Equipment from the order
            <select value={draft.equipmentItemId} onChange={event => useEquipment(event.target.value)}>
              <option value="">New item</option>
              {equipment.filter(item => item.id).map(item => <option value={item.id} key={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label>Item<input maxLength={160} required value={draft.item}
            onChange={event => setDraft(previous => ({ ...previous, item: event.target.value }))} /></label>
          <label>Quantity<input type="number" min="1" max="10000" required value={draft.quantity}
            onChange={event => setDraft(previous => ({ ...previous, quantity: event.target.value }))} /></label>
          <label>Maximum total, including fees (CAD)<input type="number" min="0" max="100000" step="0.01" required value={draft.maximum}
            onChange={event => setDraft(previous => ({ ...previous, maximum: event.target.value }))} /></label>
          <label className="ad-form-wide">Why the job needs it<textarea maxLength={500} required value={draft.reason}
            onChange={event => setDraft(previous => ({ ...previous, reason: event.target.value }))} /></label>
          <div className="ad-form-wide">
            <AdminError text={action.error} />
            <button className="ad-button ad-primary" disabled={action.busy}>{action.busy ? 'Saving…' : 'Prepare purchase'}</button>
          </div>
        </fieldset>
      </form>
    </details>}
    <ViewState {...request}>
      {data?.length ? <ul className="ad-stacked-list">{data.map(purchase => <li key={purchase.id}>
        <PurchaseRecord path={path} purchase={purchase} changed={changed} />
      </li>)}</ul> : <p className="ad-muted">No purchases recorded for this order.</p>}
    </ViewState>
  </section>;
}

function PurchaseRecord({ path, purchase, changed }: { path: string; purchase: OrderPurchase; changed: () => void }) {
  const [receiptReference, setReference] = useState('');
  const [total, setTotal] = useState('');
  const action = useAdminAction();
  const itemPath = path + '/' + encodeURIComponent(purchase.id);
  const recordingRefund = purchase.status === 'purchased';
  const limit = recordingRefund ? purchase.actualTotalCents ?? 0 : purchase.maxTotalCents;
  return <div>
    <strong>{purchase.quantity} × {purchase.item}</strong>
    <small>{purchase.reason}</small>
    <small>{money(purchase.maxTotalCents)} maximum
      {purchase.actualTotalCents == null ? '' : ` · ${money(purchase.actualTotalCents)} receipt total`}</small>
    {purchase.receiptReference && <small>Receipt {purchase.receiptReference}</small>}
    {purchase.refundTotalCents != null && <small>{money(purchase.refundTotalCents)} supplier refund · {purchase.refundReceiptReference}</small>}
    <Status text={orderPurchaseStatus[purchase.status]} tone={purchase.status === 'pending_approval' ? 'waiting' : 'plain'} />
    {(purchase.status === 'approved' || (recordingRefund && limit > 0)) && <details className="ad-section">
      <summary>{recordingRefund ? 'Record a supplier refund' : 'Record supplier receipt'}</summary>
      <form onSubmit={event => {
        event.preventDefault();
        void action.run(async () => {
          await api<OrderPurchase>(itemPath + (recordingRefund ? '/refund' : '/receipt'), {
            receiptReference: receiptReference.trim(), totalCents: cents(total),
          });
          changed();
        });
      }}>
        <fieldset className="ad-form-grid" disabled={action.busy}>
          <label>{recordingRefund ? 'Supplier refund reference' : 'Receipt reference'}<input maxLength={250} required value={receiptReference}
            onChange={event => setReference(event.target.value)} /></label>
          <label>{recordingRefund ? 'Refund amount (CAD)' : 'Actual total (CAD)'}<input type="number" min={recordingRefund ? '0.01' : '0'} max={limit / 100} step="0.01" required value={total}
            onChange={event => setTotal(event.target.value)} /></label>
          <div><button className="ad-button ad-primary" disabled={action.busy}>{recordingRefund ? 'Save refund record' : 'Save receipt'}</button></div>
        </fieldset>
      </form>
    </details>}
    {(purchase.status === 'pending_approval' || purchase.status === 'approved') && (
      <button className="ad-button ad-secondary" type="button" disabled={action.busy} onClick={() => void action.run(async () => {
        await api<OrderPurchase>(itemPath + '/cancel', {});
        changed();
      })}>Cancel purchase</button>
    )}
    <AdminError text={action.error} />
  </div>;
}
