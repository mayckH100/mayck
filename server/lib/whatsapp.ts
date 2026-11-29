import { env } from '../config.js';

/**
 * WhatsApp Cloud API oficial (Meta), copiado/adaptado de server/whatsapp/cloudClient.ts do MCKBOT:
 * remetente = número da empresa (WHATSAPP_PHONE_NUMBER_ID + WHATSAPP_TOKEN), mensagens por MODELO (template)
 * aprovado na Meta — a única forma de iniciar conversa com quem não escreveu nas últimas 24 h.
 * Novas tentativas com espera exponencial para rede, 429 e 5xx. Nos testes, `setWaFetch` troca o transporte.
 */
export interface TemplatePayload { type: 'template'; name: string; language: string; bodyParams?: string[]; copyCodeButton?: string }
export type OutboundPayload = { type: 'text'; text: string } | TemplatePayload;

export const waConfigured = () => !!(env('WHATSAPP_TOKEN') && env('WHATSAPP_PHONE_NUMBER_ID'));
export const graphBase = () => env('WHATSAPP_GRAPH_BASE') || 'https://graph.facebook.com';
export const graphVersion = () => env('WHATSAPP_GRAPH_VERSION') || 'v21.0';
export const templateLang = () => env('WHATSAPP_TEMPLATE_LANG') || 'pt_BR';

/** Nomes dos modelos (podem ser trocados por env, se a Meta aprovar com outro nome). */
export const TEMPLATES = {
  codigo: () => env('WHATSAPP_TEMPLATE') || env('WHATSAPP_TEMPLATE_CODIGO') || 'kofre_codigo_verificacao',
  venceEmBreve: () => env('WHATSAPP_TEMPLATE_VENCE') || 'kofre_conta_vence',
  venceHoje: () => env('WHATSAPP_TEMPLATE_VENCE_HOJE') || 'kofre_conta_vence_hoje',
  boletoNovo: () => env('WHATSAPP_TEMPLATE_BOLETO_NOVO') || 'kofre_boleto_novo',
  limite: () => env('WHATSAPP_TEMPLATE_LIMITE') || 'kofre_limite_gastos',
};

let waFetch: typeof fetch = (...a) => fetch(...a);
export function setWaFetch(f: typeof fetch) { waFetch = f; }

export function buildGraphBody(to: string, p: OutboundPayload): Record<string, unknown> {
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to };
  if (p.type === 'text') return { ...base, type: 'text', text: { body: p.text, preview_url: false } };
  const components: unknown[] = [];
  if (p.bodyParams?.length) components.push({ type: 'body', parameters: p.bodyParams.map((t) => ({ type: 'text', text: String(t).slice(0, 1000) })) });
  // Modelo de AUTENTICAÇÃO: o botão "copiar código" recebe o mesmo código.
  if (p.copyCodeButton) components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: p.copyCodeButton }] });
  return { ...base, type: 'template', template: { name: p.name, language: { code: p.language }, ...(components.length ? { components } : {}) } };
}

export class GraphApiError extends Error {
  constructor(message: string, public status: number, public retryable: boolean) { super(message); }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function sendWhatsApp(to: string, payload: OutboundPayload, opts: { maxAttempts?: number; baseDelayMs?: number } = {}): Promise<{ waMessageId: string; attempts: number }> {
  if (!waConfigured()) throw new GraphApiError('WhatsApp não configurado (WHATSAPP_TOKEN e WHATSAPP_PHONE_NUMBER_ID)', 0, false);
  const maxAttempts = opts.maxAttempts ?? 3;
  const baseDelay = opts.baseDelayMs ?? (process.env.VITEST ? 1 : 500);
  const url = `${graphBase()}/${graphVersion()}/${env('WHATSAPP_PHONE_NUMBER_ID')}/messages`;
  let lastErr: GraphApiError | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await waFetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env('WHATSAPP_TOKEN')}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(buildGraphBody(to, payload)),
        signal: AbortSignal.timeout(15000),
      });
      const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
      if (res.ok && json.messages?.[0]?.id) return { waMessageId: json.messages[0].id, attempts: attempt };
      const retryable = res.status === 429 || res.status >= 500;
      lastErr = new GraphApiError(json.error?.message ?? `Erro HTTP ${res.status} da Graph API`, res.status, retryable);
      if (!retryable) throw lastErr;
    } catch (e) {
      if (e instanceof GraphApiError && !e.retryable) throw e;
      if (!(e instanceof GraphApiError)) lastErr = new GraphApiError(`Falha de rede: ${(e as Error).message}`, 0, true);
    }
    if (attempt < maxAttempts) await sleep(baseDelay * 2 ** (attempt - 1));
  }
  throw lastErr!;
}
