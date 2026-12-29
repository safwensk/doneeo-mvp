import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import AuthPanel from './AuthPanel';
import WorkerRentals from './WorkerRentals';
import { currentCustomer, signOut, type Customer } from '../lib/api';
import '../executor-landing.css';
import '../executor-profile.css';
import '../executor-workspace.css';

type Session = { state: 'checking' | 'signed-out' | 'unavailable' } | { state: 'signed-in'; account: Customer };

export default function EquipmentOwnerPage() {
  const [session, setSession] = useState<Session>({ state: 'checking' });
  const [retry, setRetry] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState('');
  const onSessionExpired = useCallback(() => {
    setError('Sign in again to manage your rental listings.');
    setSession({ state: 'signed-out' });
  }, []);

  useEffect(() => {
    let active = true;
    void currentCustomer().then(account => {
      if (active) setSession(account ? { state: 'signed-in', account } : { state: 'signed-out' });
    }).catch(() => {
      if (active) setSession({ state: 'unavailable' });
    });
    return () => { active = false; };
  }, [retry]);

  async function logOut() {
    setSigningOut(true);
    setError('');
    try {
      await signOut();
      setSession({ state: 'signed-out' });
    } catch {
      setError('Doneeo couldn’t sign you out. Please try again.');
    } finally {
      setSigningOut(false);
    }
  }

  return <div className="executor-page executor-profile-page worker-setup">
    <a className="skip" href="#rental-owner-main">Skip to content</a>
    <header className="executor-profile-header"><div className="executor-container">
      <a className="executor-brand" href="/"><img src="/images/doneeo-logo.png" alt="Doneeo" width="178" height="51" /></a>
      <a className="executor-profile-back" href="/"><ArrowLeft size={18} aria-hidden="true" /> Back to Doneeo</a>
      {session.state === 'signed-in' && <button className="executor-profile-link" type="button" disabled={signingOut} onClick={() => void logOut()}>
        {signingOut ? 'Signing out…' : 'Sign out'}
      </button>}
    </div></header>
    <main id="rental-owner-main" className={session.state === 'signed-in' ? 'worker-main' : 'executor-profile-main'}>
      {error && <p className="worker-error" role="alert">{error}</p>}
      {session.state === 'checking' && <p role="status">Checking your Doneeo account…</p>}
      {session.state === 'unavailable' && <>
        <h1>List your equipment</h1><p role="alert">Doneeo couldn’t check your account.</p>
        <button type="button" className="primary" onClick={() => {
          setSession({ state: 'checking' });
          setRetry(value => value + 1);
        }}>Try again</button>
      </>}
      {session.state === 'signed-out' && <AuthPanel purpose="rental-owner" request="" onSuccess={account => {
        setError('');
        setSession({ state: 'signed-in', account });
      }} />}
      {session.state === 'signed-in' && <WorkerRentals key={session.account.id} accountId={session.account.id} standalone onSessionExpired={onSessionExpired} />}
    </main>
  </div>;
}
