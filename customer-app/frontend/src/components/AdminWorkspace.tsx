import { useEffect, useState, type FormEvent } from 'react';
import { Activity, ArrowLeft, ArrowRight, BrainCircuit, ClipboardList, Gauge, LogOut, Package, ReceiptText, ShieldCheck, Users } from 'lucide-react';
import { adminApi } from '../lib/admin-api';
import { currentAdmin, signInAdmin, signOut } from '../lib/api';
import { ActivityList, ActivityView, EquipmentView, OrdersView, QueueStatusBadge } from './AdminOperations';
import { PeopleView } from './AdminPeople';
import { RentalsView } from './AdminRentals';
import { RatesView } from './AdminRates';
import { LearningView } from './AdminLearning';
import { AdminError, Empty, errorMessage, useAdminAction, useAdminData, ViewState } from './AdminCommon';
import '../admin-workspace.css';

const navigation = [
  { key: 'overview', title: 'Overview', icon: Gauge, description: 'Track requests, provider reviews, and equipment across Doneeo.' },
  { key: 'people', title: 'Helpers & pros', icon: Users, description: 'Review profiles, verify documents, and manage matching eligibility.' },
  { key: 'orders', title: 'Work orders', icon: ClipboardList, description: 'Check job plans and coordinate internal follow-up.' },
  { key: 'equipment', title: 'Equipment', icon: Package, description: 'Manage your rental network and coordinate equipment pickup and return for jobs.' },
  { key: 'rates', title: 'Rates', icon: ReceiptText, description: 'Manage job-type and equipment rates and review Montréal market benchmarks.' },
  { key: 'learning', title: 'Learning', icon: BrainCircuit, description: 'Review how Doneeo understood jobs and prepare examples for the next model.' },
  { key: 'activity', title: 'Activity', icon: Activity, description: 'See changes recorded by the operations team.' },
] as const;

type Tab = typeof navigation[number]['key'];

function activeTab(hash: string) {
  const value = hash.slice(1).split('?')[0];
  if (value === 'rentals') return 'equipment';
  return navigation.find(item => item.key === value)?.key ?? 'overview';
}

export default function AdminWorkspace() {
  const [admin, setAdmin] = useState<boolean | null>(null);
  const [sessionError, setSessionError] = useState('');
  const [hash, setHash] = useState(() => window.location.hash);
  const tab: Tab = activeTab(hash);
  const action = useAdminAction();
  const section = navigation.find(item => item.key === tab) ?? navigation[0];

  useEffect(() => {
    const syncTab = () => setHash(window.location.hash);
    const expire = () => setAdmin(false);
    window.addEventListener('hashchange', syncTab);
    window.addEventListener('doneeo:admin-expired', expire);
    let current = true;
    void currentAdmin().then(allowed => {
      if (current) setAdmin(allowed);
    }).catch((error: unknown) => {
      if (current) {
        setSessionError(errorMessage(error));
        setAdmin(false);
      }
    });
    return () => {
      current = false;
      window.removeEventListener('hashchange', syncTab);
      window.removeEventListener('doneeo:admin-expired', expire);
    };
  }, []);

  if (admin === null) return <main className="ad-screen ad-access"><p role="status">Checking staff access…</p></main>;
  if (!admin) return <AdminLogin initialError={sessionError} onSignIn={() => { setSessionError(''); setAdmin(true); }} />;

  return <div className="ad-screen ad-shell">
    <aside className="ad-sidebar">
      <a className="ad-brand" href="#overview"><img src="/images/doneeo-logo.png" alt="Doneeo" /><span>Operations</span></a>
      <nav aria-label="Admin sections">{navigation.map(({ key, title, icon: Icon }) => <a key={key} href={'#' + key}
        aria-current={tab === key ? 'page' : undefined}><Icon size={19} aria-hidden="true" />{title}</a>)}</nav>
      <div className="ad-sidebar-foot"><a href="/"><ArrowLeft size={17} aria-hidden="true" />Customer site</a></div>
    </aside>
    <main className="ad-main" id="admin-main">
      <header className="ad-topbar">
        <span><ShieldCheck size={18} aria-hidden="true" />Admin workspace</span>
        <button className="ad-button ad-secondary" disabled={action.busy} onClick={() => void action.run(async () => {
          await signOut();
          setAdmin(false);
        })}><LogOut size={16} aria-hidden="true" />Sign out</button>
      </header>
      <div className="ad-main-inner">
        <AdminError text={action.error} />
        <header className="ad-page-heading"><h1>{section.title}</h1><p>{section.description}</p></header>
        {tab === 'overview' && <Overview />}
        {tab === 'people' && <PeopleView />}
        {tab === 'orders' && <OrdersView key={hash} />}
        {tab === 'equipment' && <RentalsView key={hash} params={new URLSearchParams(hash.split('?')[1])}
          rentalLink={hash === '#rentals' || hash.startsWith('#rentals?')} stock={<EquipmentView />} />}
        {tab === 'rates' && <RatesView />}
        {tab === 'activity' && <ActivityView />}
        {tab === 'learning' && <LearningView />}
      </div>
    </main>
  </div>;
}

function AdminLogin({ initialError, onSignIn }: { initialError: string; onSignIn: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const action = useAdminAction();
  function submit(event: FormEvent) {
    event.preventDefault();
    void action.run(async () => {
      if (!await signInAdmin(email.trim(), password)) throw new Error('Staff access could not be confirmed.');
      setPassword('');
      onSignIn();
    });
  }
  return <main className="ad-screen ad-access">
    <div className="ad-login">
      <a className="ad-brand" href="/"><img src="/images/doneeo-logo.png" alt="Doneeo" /><span>Operations</span></a>
      <h1>Admin sign-in</h1>
      <p>Sign in with your staff credentials.</p>
      <form className="ad-vertical-form" onSubmit={submit}>
        <label>Staff email<input type="email" autoComplete="username" value={email}
          onChange={event => setEmail(event.target.value)} maxLength={254} required /></label>
        <label>Password<input type="password" autoComplete="current-password" value={password}
          onChange={event => setPassword(event.target.value)} required /></label>
        <AdminError text={action.error || initialError} />
        <button className="ad-button ad-primary" disabled={action.busy}>{action.busy ? 'Signing in…' : 'Sign in to admin'}</button>
      </form>
      <a className="ad-return" href="/"><ArrowLeft size={16} aria-hidden="true" />Back to Doneeo</a>
    </div>
  </main>;
}

async function overviewData() {
  const [orders, providers, inReview, equipmentCount, events] = await Promise.all([
    adminApi.orders(),
    adminApi.providers(new URLSearchParams({ limit: '1' })),
    adminApi.providers(new URLSearchParams({ limit: '1', status: 'pending' })),
    adminApi.equipmentCount(),
    adminApi.activity(),
  ]);
  return { orders, providers, inReview, equipmentCount, events };
}

function Overview() {
  const { data, ...request } = useAdminData(overviewData);
  const stats = data && [
    { icon: ClipboardList, count: data.orders.length, title: 'Recent requests', href: '#orders' },
    { icon: Users, count: data.providers.total, title: 'Provider profiles', href: '#people' },
    { icon: ShieldCheck, count: data.inReview.total, title: 'Profiles in review', href: '#people' },
    { icon: Package, count: data.equipmentCount, title: 'Active stock records', href: '#equipment?view=stock' },
  ];
  return <ViewState {...request}>
    {data && stats && <>
      <div className="ad-stat-grid">{stats.map(({ icon: Icon, count, title, href }) => <a key={title} href={href} className="ad-card ad-stat">
        <div><span className="ad-stat-icon"><Icon size={19} aria-hidden="true" /></span><ArrowRight size={17} aria-hidden="true" /></div>
        <strong>{count}</strong><span>{title}</span>
      </a>)}</div>
      <div className="ad-overview-grid">
        <section className="ad-card">
          <div className="ad-card-heading"><h2>Recent requests</h2><a className="ad-text-button ad-inline" href="#orders">Work orders <ArrowRight size={15} /></a></div>
          {data.orders.length ? <ul className="ad-overview-orders">{data.orders.slice(0, 6).map(order => <li key={order.workCaseId}>
            <div><strong>{order.title}</strong><small>{order.reference || order.customerName}</small></div><QueueStatusBadge status={order.queueStatus} />
          </li>)}</ul> : <Empty title="No recent requests">Customer requests will appear here as they come in.</Empty>}
        </section>
        <section className="ad-card">
          <div className="ad-card-heading"><h2>Recent activity</h2><a className="ad-text-button ad-inline" href="#activity">View log <ArrowRight size={15} /></a></div>
          <ActivityList events={data.events.slice(0, 5)} />
        </section>
      </div>
    </>}
  </ViewState>;
}
