export interface Customer {
  id: string;
  name: string;
  email: string;
}

interface Session {
  user: Customer | Record<string, never>;
  admin?: boolean;
  csrfToken: string;
  csrfHeader: string;
}

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

let csrf: { token: string; header: string } | null = null;

async function currentSession(): Promise<Session> {
  const session = await api<Session>('/api/auth/session');
  csrf = { token: session.csrfToken, header: session.csrfHeader };
  return session;
}

export async function currentCustomer(): Promise<Customer | null> {
  const session = await currentSession();
  return session.user.id ? session.user as Customer : null;
}

export async function currentAdmin(): Promise<boolean> {
  return (await currentSession()).admin === true;
}

export async function signInAdmin(email: string, password: string): Promise<boolean> {
  await currentSession();
  await api('/api/admin/login', { email, password });
  return currentAdmin();
}

export async function api<T>(url: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  const writes = method !== 'GET';
  if (writes && !csrf) await currentCustomer();
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 165_000);
  try {
    const response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: writes ? {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        [csrf!.header]: csrf!.token,
      } : {},
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const data = response.status === 204 ? null : await response.json();
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) csrf = null;
      if (url.startsWith('/api/admin/') && url !== '/api/admin/login'
        && (response.status === 401 || response.status === 403 && body === undefined)) {
        window.dispatchEvent(new Event('doneeo:admin-expired'));
      }
      throw new ApiError(data?.error || 'Please try again.', response.status);
    }
    return data as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new Error('Doneeo could not connect. Your request is kept here so you can retry.');
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function authenticate(
  mode: 'login' | 'register', name: string, email: string, password: string,
): Promise<Customer> {
  await currentCustomer();
  const customer = await api<Customer>('/api/auth/' + mode, { name, email, password });
  await currentCustomer();
  return customer;
}

export async function signOut(): Promise<void> {
  await api('/api/auth/logout', {});
  csrf = null;
}
