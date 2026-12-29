import { useEffect, useState } from "react";
import { api } from "../../../lib/api";
import { workspaceFetch } from "../../../lib/workspace-api";
import { decideOrderPurchase, orderPurchasesFor, orderPurchaseStatus, type OrderPurchase } from "../../../lib/order-purchases";
import { Badge } from "./ui/Badge";
import { Button } from "./ui/Button";
import { Card } from "./ui/Card";

type Equipment = { name: string; quantity: number | null; source: string; customerSupplied: boolean };
type Rental = {
  id: string; name: string; quantity: number; status: "confirmed" | "picked_up" | "returned";
  pickupAt: string; returnAt: string; pickedUpAt: string | null; returnedAt: string | null;
};
export type CustomerOrder = {
  reference: string; status: "saved" | "completed"; schedule: string; team: string; sampleTeam: boolean;
  estimatedTotal: number | null; currency: string; tasks: string[]; stops: string[]; equipment: Equipment[]; rentals: Rental[];
  executionStatus?: string;
  taskProgress?: { sequence: number; title: string; status: "sample_verified" | "pending" }[];
};

export async function loadCustomerOrders(workCaseId: string): Promise<CustomerOrder[]> {
  const response = await workspaceFetch("/api/workspace/orders?" + new URLSearchParams({ workCaseId }));
  if (!response.ok) throw new Error("Doneeo couldn't check the saved work order. Refresh the page to try again.");
  return response.json() as Promise<CustomerOrder[]>;
}

const rentalLabels: Record<Rental["status"], string> = {
  confirmed: "Pickup confirmed", picked_up: "Collected", returned: "Returned",
};
const executionLabels: Record<string, string> = {
  sample_accepted: "Sample team accepted",
  sample_ready: "Preview ready for dispatch",
  sample_en_route: "Sample team en route",
  sample_in_progress: "Preview in progress",
  sample_replacement_required: "Replacement approval needed",
};

function handoffTime(value: string) {
  return new Intl.DateTimeFormat("en-CA", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function EquipmentUpdates({ rentals }: { rentals: Rental[] }) {
  return <Card>
    <h2 className="text-lg font-bold text-ink-r">Equipment updates</h2>
    {rentals.length === 0 ? <p className="mt-2 text-sm text-muted-r">Confirmed pickups will appear here.</p> :
      <ul className="mt-3 divide-y divide-line-r">
        {rentals.map(rental => <li key={rental.id} className="grid gap-2 py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm text-ink-r">{rental.quantity} × {rental.name}</strong>
            <Badge>{rentalLabels[rental.status]}</Badge>
          </div>
          <p className="text-xs text-muted-r">
            {rental.pickedUpAt ? "Collected " + handoffTime(rental.pickedUpAt) : "Pickup " + handoffTime(rental.pickupAt)}
            {" · "}
            {rental.returnedAt ? "Returned " + handoffTime(rental.returnedAt) : "Return due " + handoffTime(rental.returnAt)}
          </p>
        </li>)}
      </ul>}
  </Card>;
}

const purchaseMoney = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" });

type RentalProposal = {
  id: string; itemName: string; equipmentName: string; specs: string; quantity: number;
  pickupAt: string; returnAt: string; expiresAt: string; approved: boolean;
  rateTotalCents: number; estimateCents: number; depositTotalCents: number;
};

function RentalApprovals({ reference }: { reference: string }) {
  const path = "/api/workspace/orders/" + encodeURIComponent(reference) + "/rental-proposals";
  const [offers, setOffers] = useState<RentalProposal[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (busy) return;
    let active = true;
    const refresh = () => void api<RentalProposal[]>(path).then(rows => {
      if (active) setOffers(rows);
    }).catch(() => { if (active) setError("Could not refresh rental terms. Please reload."); });
    refresh();
    const timer = window.setInterval(refresh, 20000);
    return () => { active = false; window.clearInterval(timer); };
  }, [busy, path]);
  async function decide(id: string, action: "approve" | "decline") {
    setBusy(true);
    setError("");
    try {
      setOffers(await api<RentalProposal[]>(path + "/" + encodeURIComponent(id) + "/" + action, {}));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to save your decision.");
    } finally { setBusy(false); }
  }
  if (!offers.length && !error) return null;
  return <Card>
    <h2 className="text-lg font-bold text-ink-r">Rental approval</h2>
    {error && <p role="alert">{error}</p>}
    {offers.map(o => <div key={o.id} className="mt-3 grid gap-2 text-sm">
      <strong>{o.quantity} × {o.itemName} for {o.equipmentName}</strong>
      <p>{o.specs}</p>
      <p>{handoffTime(o.pickupAt)} – {handoffTime(o.returnAt)}</p>
      <p>Rental {purchaseMoney.format(o.rateTotalCents / 100)} CAD · Original estimate {purchaseMoney.format(o.estimateCents / 100)}</p>
      <p>Separate deposit {purchaseMoney.format(o.depositTotalCents / 100)} CAD</p>
      <p>Hold expires {handoffTime(o.expiresAt)}. Doneeo coordinates pickup and return.</p>
      <div className="flex flex-wrap items-center gap-3">
        {o.approved ? <Badge>Approved · awaiting reservation</Badge> :
          <Button disabled={busy} onClick={() => void decide(o.id, "approve")}>Approve rental and deposit</Button>}
        <button disabled={busy} className="underline" onClick={() => void decide(o.id, "decline")}>Decline rental</button>
      </div>
    </div>)}
  </Card>;
}

function PurchaseUpdates({ reference }: { reference: string }) {
  return <><RentalApprovals reference={reference} /><PurchaseApprovals reference={reference} /></>;
}

function PurchaseApprovals({ reference }: { reference: string }) {
  const [purchases, setPurchases] = useState<OrderPurchase[]>([]);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [refreshCount, setRefreshCount] = useState(0);
  useEffect(() => {
    let active = true;
    const refresh = () => {
      void orderPurchasesFor(reference).then(results => {
        if (active) {
          setPurchases(results);
          setError("");
        }
      }).catch(caught => {
        if (active) setError(caught instanceof Error ? caught.message : "Purchases could not load.");
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 20_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [reference, refreshCount]);

  async function decide(purchase: OrderPurchase, approve: boolean) {
    setPending(purchase.id);
    setError("");
    try {
      const next = await decideOrderPurchase(reference, purchase.id, approve);
      setPurchases(current => current.map(item => item.id === next.id ? next : item));
      setRefreshCount(current => current + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Your decision couldn't be saved.");
    } finally {
      setPending("");
    }
  }

  if (!purchases.length && !error) return null;
  return <Card>
    <h2 className="text-lg font-bold text-ink-r">Job purchases</h2>
    <ul className="mt-3 grid gap-4">
      {purchases.map(purchase => <li key={purchase.id} className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2"><strong>{purchase.quantity} × {purchase.item}</strong><Badge>{orderPurchaseStatus[purchase.status]}</Badge></div>
        <p className="text-sm text-muted-r">{purchase.reason}</p>
        <p className="text-sm text-ink-r">{purchase.actualTotalCents === null
          ? "Maximum " + purchaseMoney.format(purchase.maxTotalCents / 100)
          : "Actual cost " + purchaseMoney.format(purchase.actualTotalCents / 100)}
          {purchase.refundTotalCents !== null ? " · Refunded " + purchaseMoney.format(purchase.refundTotalCents / 100) : ""}
        </p>
        {purchase.receiptReference && <p className="text-xs text-muted-r">Receipt {purchase.receiptReference}</p>}
        {purchase.status === "pending_approval" && <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={!!pending} onClick={() => void decide(purchase, true)}>Approve up to {purchaseMoney.format(purchase.maxTotalCents / 100)}</Button>
          <Button type="button" variant="secondary" disabled={!!pending} onClick={() => void decide(purchase, false)}>Decline</Button>
        </div>}
      </li>)}
    </ul>
    {error && <p role="alert" className="text-sm text-muted-r">{error} <button type="button" className="underline" onClick={() => setRefreshCount(value => value + 1)}>Retry</button></p>}
  </Card>;
}

function SavedPlan({ order }: { order: CustomerOrder }) {
  const total = order.estimatedTotal === null ? "" : order.estimatedTotal.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return <Card>
    <h2 className="text-lg font-bold text-ink-r">Saved plan</h2>
    <dl className="mt-3 grid gap-3 text-sm text-ink-r sm:grid-cols-2">
      {order.schedule && <div><dt className="text-muted-r">Schedule</dt><dd className="font-semibold">{order.schedule}</dd></div>}
      {order.team && <div><dt className="text-muted-r">{order.sampleTeam ? "Selected sample team" : "Selected team"}</dt><dd className="font-semibold">{order.team}</dd></div>}
      {total && <div><dt className="text-muted-r">Saved estimate</dt><dd className="font-semibold">{total} {order.currency}</dd></div>}
    </dl>
    {order.tasks.length > 0 && <div className="mt-4">
      <h3 className="text-sm font-bold text-ink-r">Scope of work</h3>
      <ol className="mt-2 grid list-decimal gap-1 pl-5 text-sm text-muted-r">
        {(order.taskProgress?.length ? order.taskProgress : order.tasks.map((title, index) => ({
          title, sequence: index + 1, status: "pending" as const,
        }))).map(task => <li key={task.sequence}>
          {task.title}{task.status === "sample_verified" && <span className="ml-2 font-semibold text-brand-600-r">Verified in preview</span>}
        </li>)}
      </ol>
    </div>}
    {order.stops.length > 0 && <div className="mt-4">
      <h3 className="text-sm font-bold text-ink-r">Job locations</h3>
      <ol className="mt-2 grid list-decimal gap-1 pl-5 text-sm text-muted-r">
        {order.stops.map((stop, index) => <li key={index}>{stop}</li>)}
      </ol>
    </div>}
    {order.equipment.length > 0 && <div className="mt-4">
      <h3 className="text-sm font-bold text-ink-r">Equipment in the plan</h3>
      <ul className="mt-2 grid gap-1 text-sm text-muted-r">
        {order.equipment.map((item, index) => <li key={index}>
          {item.quantity && item.quantity > 1 ? item.quantity + " × " : ""}{item.name}
          {item.customerSupplied ? " · You’ll provide this" : item.source ? " · " + item.source : ""}
        </li>)}
      </ul>
    </div>}
    {!order.schedule && !order.team && !total && !order.tasks.length && !order.stops.length && !order.equipment.length &&
      <p className="mt-2 text-sm text-muted-r">This earlier order has a saved reference. Equipment updates are available below.</p>}
  </Card>;
}

export function CustomerOrderStatus({ workCaseId, initialOrders, reference, onRestart }: {
  workCaseId: string; initialOrders?: CustomerOrder[]; reference?: string; onRestart?: () => void;
}) {
  const [orders, setOrders] = useState(initialOrders ?? []);
  const [selected, setSelected] = useState(initialOrders?.[0]?.reference ?? "");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const order = reference ? orders.find(item => item.reference === reference)
    : orders.find(item => item.reference === selected) ?? orders[0];

  useEffect(() => {
    let active = true;
    let running = false;
    async function refresh() {
      if (running) return;
      running = true;
      try {
        const data = await loadCustomerOrders(workCaseId);
        if (active) { setOrders(data); setError(""); }
      } catch {
        if (active) setError("Equipment updates couldn’t load.");
      } finally { running = false; }
    }
    void refresh();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 20_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [workCaseId, attempt]);

  const retry = error && <div className="flex flex-wrap items-center gap-3 text-sm text-muted-r" role="status">
    <span>{error}</span>
    <button type="button" className="font-semibold text-brand-600-r underline" onClick={() => setAttempt(value => value + 1)}>Retry updates</button>
  </div>;

  if (reference) {
    const showEquipment = order && (order.rentals.length > 0 || order.equipment.some(item => item.source.toLowerCase() === "rental"));
    return <>{showEquipment && <EquipmentUpdates rentals={order.rentals} />}<PurchaseUpdates key={reference} reference={reference} />{retry}</>;
  }
  return <section className="mx-auto grid max-w-[760px] gap-5 px-[7%] pb-16 pt-10" aria-label="Saved work order">
    {order && <>
      <header className="grid gap-2">
        {orders.length > 1 && <label className="grid gap-1 text-sm text-ink-r">Work order
          <select className="rounded-xl-r border border-line-r bg-surface-r p-2" value={order.reference} onChange={event => setSelected(event.target.value)}>
            {orders.map(item => <option key={item.reference}>{item.reference}</option>)}
          </select>
        </label>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-3xl font-bold text-ink-r">Order {order.reference}</h1>
          <Badge tone={order.status === "completed" ? "brand" : "neutral"}>
            {order.status === "completed" ? (order.sampleTeam ? "Preview completed" : "Completed") : (executionLabels[order.executionStatus ?? ""] ?? "Order saved")}
          </Badge>
        </div>
      </header>
      <SavedPlan order={order} />
      <PurchaseUpdates key={order.reference} reference={order.reference} />
      {(order.rentals.length > 0 || order.equipment.some(item => item.source.toLowerCase() === "rental")) &&
        <EquipmentUpdates rentals={order.rentals} />}
    </>}
    {retry}
    {onRestart && <Button type="button" variant="secondary" className="justify-self-start" onClick={onRestart}>Plan another job</Button>}
  </section>;
}
