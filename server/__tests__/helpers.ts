import request from 'supertest';
import type { Express } from 'express';
import { outbox } from '../lib/mailer.js';
import { phoneOutbox } from '../lib/phone.js';
import { setMpFetch } from '../billing/mercadopago.js';

export type Agent = ReturnType<typeof request.agent>;
export const H = { 'X-Requested-With': 'kofre', 'Content-Type': 'application/json' };

/** Cliente com cookie de sessão + cabeçalhos CSRF. */
export class Client {
  agent: Agent;
  csrf = '';
  constructor(app: Express) { this.agent = request.agent(app); }
  get(url: string) { return this.agent.get(url); }
  post(url: string, body: object = {}) { return this.agent.post(url).set(H).set('X-CSRF-Token', this.csrf).send(body); }
  put(url: string, body: object = {}) { return this.agent.put(url).set(H).set('X-CSRF-Token', this.csrf).send(body); }
  del(url: string) { return this.agent.delete(url).set(H).set('X-CSRF-Token', this.csrf); }
}

export const lastCode = (to: string) => {
  const m = [...outbox].reverse().find((x) => x.to === to && x.kind === 'signup_code');
  return m ? /código de confirmação: (\d{6})/.exec(m.subject.includes('código') ? m.text : '')?.[1] ?? /(\d{6})/.exec(m.subject)![1] : null;
};
export const lastPhoneCode = (to: string) => [...phoneOutbox].reverse().find((x) => x.to === to)?.code ?? null;

let seq = 0;
/** Cadastro completo (dados → código do e-mail → código do celular). Devolve o cliente já logado. */
export async function signup(app: Express, o: { email?: string; celular?: string; name?: string; password?: string } = {}) {
  seq++;
  const email = o.email ?? `pessoa${seq}-${Date.now()}@exemplo.com`;
  const celular = o.celular ?? `(11) 9${String(1000_0000 + seq * 7919 + (Date.now() % 1000)).slice(-8)}`;
  const c = new Client(app);
  const r1 = await c.post('/api/auth/register', { name: o.name ?? 'Pessoa Teste', email, password: o.password ?? 'senha-forte-123', celular });
  if (r1.status !== 202) throw new Error(`register ${r1.status} ${JSON.stringify(r1.body)}`);
  const r2 = await c.post('/api/auth/register/confirm', { signupToken: r1.body.signupToken, code: lastCode(email) });
  let me = r2.body;
  if (r2.status === 202) {
    const digits = '55' + celular.replace(/\D/g, '');
    const r3 = await c.post('/api/auth/register/phone/confirm', { signupToken: r1.body.signupToken, code: lastPhoneCode(digits) });
    if (r3.status !== 201) throw new Error(`phone confirm ${r3.status} ${JSON.stringify(r3.body)}`);
    me = r3.body;
  } else if (r2.status !== 201) throw new Error(`confirm ${r2.status} ${JSON.stringify(r2.body)}`);
  c.csrf = me.csrfToken;
  return { c, me, email, celular };
}

/** Mercado Pago simulado: pagamentos e preferências em memória (nenhuma chamada real). */
export function mockMp() {
  const payments = new Map<string, { id: string; status: string; external_reference: string; transaction_amount: number; currency_id: string } | 'erro500'>();
  const preferences: any[] = [];
  const calls: string[] = [];
  setMpFetch((async (input: any, init?: any) => {
    const url = String(input);
    calls.push(`${init?.method ?? 'GET'} ${url}`);
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/checkout/preferences')) {
      const body = JSON.parse(init.body);
      preferences.push(body);
      return json(201, { id: `pref-${preferences.length}`, init_point: `https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-${preferences.length}` });
    }
    const m = /\/v1\/payments\/(\d+)$/.exec(url);
    if (m) {
      const p = payments.get(m[1]);
      if (p === 'erro500') return json(500, { message: 'instável' });
      return p ? json(200, p) : json(404, { message: 'Payment not found' });
    }
    return json(404, { message: 'rota simulada inexistente' });
  }) as typeof fetch);
  return { payments, preferences, calls };
}
