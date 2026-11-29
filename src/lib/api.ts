/**
 * Cliente da API (mesma origem). Cabeçalhos de proteção CSRF como no MCKBOT:
 * X-Requested-With: kofre em toda requisição que altera dados + X-CSRF-Token da sessão.
 */
let csrfToken = '';
export const setCsrf = (t: string | undefined | null) => { csrfToken = t || ''; };

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: any = null) { super(message); }
  get offline() { return this.status === 0; }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch('/api' + url, {
      method, credentials: 'same-origin', cache: 'no-store',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'X-Requested-With': 'kofre', 'X-CSRF-Token': csrfToken } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Sem conexão com a internet. Tente de novo quando estiver on-line.');
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 402) window.dispatchEvent(new CustomEvent('kofre:payment-required'));
    throw new ApiError(res.status, data?.error || `Erro ${res.status}`, data);
  }
  return data as T;
}

export const get = <T = any>(url: string) => request<T>('GET', url);
export const post = <T = any>(url: string, body: unknown = {}) => request<T>('POST', url, body);
export const put = <T = any>(url: string, body: unknown = {}) => request<T>('PUT', url, body);
export const del = <T = any>(url: string) => request<T>('DELETE', url);
