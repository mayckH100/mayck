import { env } from '../config.js';
import { hmacSha256Hex, safeEqual } from '../lib/crypto.js';

/**
 * Cliente mínimo do Mercado Pago (copiado/adaptado de server/billing/mercadopago.ts do MCKBOT):
 * Checkout Pro (preferência) com Pix e cartão, consulta de pagamento e validação do x-signature do webhook.
 * Mesma conta (CNPJ) do MCKBOT: basta usar o mesmo MP_ACCESS_TOKEN. A referência externa começa com "kofre|",
 * então pagamentos do MCKBOT nunca são confundidos com os do Kofre (e vice-versa).
 */
const API = 'https://api.mercadopago.com';
export const mpToken = () => env('MP_ACCESS_TOKEN');
export const billingConfigured = () => !!mpToken();

export class MpError extends Error {
  constructor(public status: number, message: string) { super(message); }
  get isClientError() { return this.status >= 400 && this.status < 500 && this.status !== 429; }
}

export function mpFriendly(e: MpError, action = 'processar o pagamento') {
  if (e.status === 401 || e.status === 403) return `Mercado Pago recusou a credencial: ${e.message}`;
  if (e.status === 0) return `Não foi possível falar com o Mercado Pago (${e.message})`;
  return `Não foi possível ${action} no Mercado Pago: ${e.message}`;
}

/** Ponto único de saída HTTP (os testes trocam por um mock: nenhuma chamada real ao MP). */
export let mpFetch: typeof fetch = (...a) => fetch(...a);
export function setMpFetch(f: typeof fetch) { mpFetch = f; }

async function mp(path: string, init: RequestInit = {}) {
  const token = mpToken();
  if (!token) throw new MpError(503, 'Mercado Pago não configurado');
  const method = init.method || 'GET';
  let res: Response;
  try {
    res = await mpFetch(API + path, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) } });
  } catch (e: any) {
    const msg = String(e?.message || e || 'erro de rede');
    console.error(`[mercadopago] ${method} ${path} falha de rede: ${msg}`);
    throw new MpError(0, msg);
  }
  const text = await res.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!res.ok) {
    const msg = String(body?.message || body?.error || `Mercado Pago respondeu ${res.status}`);
    console.error(`[mercadopago] ${method} ${path} status=${res.status} message=${JSON.stringify(msg)}`); // nunca o token
    throw new MpError(res.status, msg);
  }
  return body;
}

/** Referência externa: "kofre|<userId>|MENSAL|p=<preçoCentavos>[|c=<CUPOM>]" (só o servidor cria preferências; p = valor final). */
export const buildReference = (userId: string, priceCents: number, couponCode?: string | null) =>
  `kofre|${userId}|MENSAL|p=${Math.round(priceCents)}${couponCode ? `|c=${couponCode}` : ''}`;
export function parseReference(ref: unknown): { userId: string; priceCents: number; couponCode?: string } | null {
  if (typeof ref !== 'string') return null;
  const m = /^kofre\|([A-Za-z0-9_-]{1,40})\|MENSAL\|p=(\d{1,9})(?:\|c=([A-Z0-9_-]{3,30}))?$/.exec(ref);
  return m ? { userId: m[1], priceCents: Number(m[2]), ...(m[3] ? { couponCode: m[3] } : {}) } : null;
}

export async function createPreference(input: { userId: string; priceCents: number; title: string; baseUrl: string; payerEmail?: string; couponCode?: string | null }) {
  const body = {
    items: [{ id: 'kofre-mensal', title: input.title, quantity: 1, currency_id: 'BRL', unit_price: Math.round(input.priceCents) / 100 }],
    external_reference: buildReference(input.userId, input.priceCents, input.couponCode),
    notification_url: `${input.baseUrl}/api/billing/mp/webhook`,
    statement_descriptor: 'KOFRE',
    back_urls: {
      success: `${input.baseUrl}/?billing=success`,
      pending: `${input.baseUrl}/?billing=pending`,
      failure: `${input.baseUrl}/?billing=failure`,
    },
    auto_return: 'approved',
    payment_methods: { excluded_payment_types: [], excluded_payment_methods: [], installments: 1 }, // Pix e cartão
    ...(input.payerEmail ? { payer: { email: input.payerEmail } } : {}),
  };
  const pref = await mp('/checkout/preferences', { method: 'POST', body: JSON.stringify(body) });
  return { id: String(pref?.id ?? ''), init_point: String(pref?.init_point ?? '') };
}

export interface MpPayment { id: string; status: string; external_reference: string | null; transaction_amount: number; currency_id?: string }
export async function getPayment(id: string): Promise<MpPayment> {
  if (!/^\d{1,30}$/.test(id)) throw new MpError(400, 'paymentId inválido');
  const p = await mp(`/v1/payments/${id}`);
  return { id: String(p?.id ?? id), status: String(p?.status ?? ''), external_reference: p?.external_reference ?? null, transaction_amount: Number(p?.transaction_amount ?? 0), currency_id: p?.currency_id };
}

/** Manifesto do x-signature: "id:<data.id minúsculo>;request-id:<x-request-id>;ts:<ts>;" (partes ausentes omitidas). */
export function buildManifest(dataId: string | undefined | null, requestId: string | undefined | null, ts: string) {
  let m = '';
  if (dataId) m += `id:${String(dataId).toLowerCase()};`;
  if (requestId) m += `request-id:${requestId};`;
  if (ts) m += `ts:${ts};`;
  return m;
}
export function verifySignature(opts: { secret: string; xSignature?: string | null; xRequestId?: string | null; dataId?: string | null }): boolean {
  if (!opts.xSignature) return false;
  let ts = '';
  let v1 = '';
  for (const part of opts.xSignature.split(',')) {
    const [k, ...rest] = part.split('=');
    const v = rest.join('=').trim();
    if (k?.trim() === 'ts') ts = v;
    else if (k?.trim() === 'v1') v1 = v;
  }
  if (!ts || !v1) return false;
  return safeEqual(hmacSha256Hex(opts.secret, buildManifest(opts.dataId, opts.xRequestId, ts)), v1.toLowerCase());
}
