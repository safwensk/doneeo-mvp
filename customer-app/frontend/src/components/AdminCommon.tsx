import { useEffect, useState, type ReactNode } from 'react';
import { AlertCircle, ChevronLeft, ChevronRight, Inbox, Search } from 'lucide-react';

export const label = (value: string) => value.toLowerCase().replaceAll('_', ' ').replace(/^./, first => first.toUpperCase());
export const adminDate = (value: string | number) => {
  const time = new Date(value);
  return Number.isNaN(time.valueOf()) ? '—' : new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(time);
};

export function useAdminData<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{ data: T | null; error: string; busy: boolean }>({ data: null, error: '', busy: true });
  useEffect(() => {
    let current = true;
    setState({ data: null, error: '', busy: true });
    void load().then(data => {
      if (current) setState({ data, error: '', busy: false });
    }).catch((error: unknown) => {
      if (current) setState({ data: null, error: errorMessage(error), busy: false });
    });
    return () => { current = false; };
  }, [load]);
  return state;
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'The operation could not be completed.';
}

export function useAdminAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

export function Status({ text, tone = 'plain' }: { text: string; tone?: 'plain' | 'ok' | 'waiting' | 'warning' }) {
  return <span className="ad-status" data-tone={tone}>{text}</span>;
}

export function ViewState({ busy, error, children }: { busy: boolean; error: string; children: ReactNode }) {
  if (busy) return <p className="ad-loading" role="status">Loading records…</p>;
  if (error) return <AdminError text={error} />;
  return children;
}

export function AdminError({ text }: { text: string }) {
  return text ? <p className="ad-error" role="alert"><AlertCircle size={16} aria-hidden="true" />{text}</p> : null;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="ad-empty"><Inbox size={25} aria-hidden="true" /><strong>{title}</strong>{children && <p>{children}</p>}</div>;
}

export function SearchField({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return <label className="ad-search"><Search size={17} aria-hidden="true" /><input type="search" aria-label={placeholder} placeholder={placeholder} value={value} onChange={event => onChange(event.target.value)} /></label>;
}

export function Pagination({ page, previous, next, description }: { page: number; previous?: () => void; next?: () => void; description?: string }) {
  return <div className="ad-pagination">
    <span>{description ?? 'Page ' + page}</span>
    <div><button type="button" className="ad-button ad-secondary" onClick={previous} disabled={!previous}><ChevronLeft size={15} />Previous</button>
      <button type="button" className="ad-button ad-secondary" onClick={next} disabled={!next}>Next<ChevronRight size={15} /></button></div>
  </div>;
}

export function DetailHeading({ title, caption, onBack, backLabel }: { title: string; caption?: string; onBack: () => void; backLabel: string }) {
  return <header className="ad-detail-heading">
    <button onClick={onBack} className="ad-button ad-secondary"><ChevronLeft size={16} />{backLabel}</button>
    <h2>{title}</h2>
    {caption && <p>{caption}</p>}
  </header>;
}
