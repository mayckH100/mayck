import { createHash } from 'node:crypto';
import type { ComprovanteLancamento } from '@prisma/client';
import { prisma } from '../db.js';
import { isTest, num } from '../config.js';
import { isBootstrapSuperAdmin } from '../auth/superadmin.js';
import { audit } from '../lib/audit.js';
import { isActive } from '../billing/service.js';
import { spDate } from '../alertas/service.js';
import { MAX_INBOUND_MEDIA_BYTES, last4, maskPhone, qrManager, type InboundText } from '../whatsapp/manager.js';
import { canonicalPhone, isOptedOut, phoneVariants } from '../whatsapp/optout.js';
import {
  CAMPOS, CATEGORIAS, ExtractionError, extractionEnabled, extractor, PAGAMENTO_LABEL, PAGAMENTOS,
  type Campo, type Categoria, type Extraction, type Pagamento,
} from './extrator.js';

/**
 * 2.7.0 — Comprovantes pelo WhatsApp.
 *
 * Quem deu permissão (2.6.0) e tem assinatura/teste ativo (ou é Master) manda a foto (ou PDF) de um comprovante para o
 * número do Kofre. A IA lê valor, data, estabelecimento, categoria e forma de pagamento com a confiança de cada campo:
 *  - tudo confiável → a despesa fica "confirmado" e o Kofre responde o resumo com "Responda DESFAZER para cancelar";
 *  - algo em dúvida → "aguardando_confirmacao" (24 h): resumo com "?" nos campos duvidosos e o pedido de SIM ou correção.
 * Duplicados (mesma foto = sha256 / mesmo gasto = valor+data+estabelecimento) não são criados.
 * O app (dados no aparelho) busca os confirmados, cria a despesa localmente e devolve "importado".
 * Imagens nunca vão para log; são apagadas 7 dias depois de importar/cancelar.
 */
export const CONFIDENCE_MIN = 0.75;
export const PENDING_TTL_MS = 24 * 3600_000;
export const IMAGE_KEEP_MS = 7 * 86400_000;
/** Imagem guardada para virar o comprovante no app (mesma regra do compartilhamento: até 1,5 MB). */
export const MAX_STORED_IMAGE_BYTES = 1.5 * 1024 * 1024;
const dailyLimit = () => num('KOFRE_COMPROVANTES_DIA', 30);
const NOTICE_WINDOW_MS = 60 * 60_000;

export const MSG = {
  naoVinculado: 'Recebi sua foto! Para lançar comprovantes pelo WhatsApp, abra o Minha Caixa Kofre > Mais > Alertas > Permitir no WhatsApp e envie a mensagem com o código. Depois é só mandar a foto de novo.',
  semLeitura: 'Recebi sua foto, obrigado! 📷 A leitura automática de comprovantes ainda não está disponível. Por enquanto, lance a despesa pelo app Minha Caixa Kofre.',
  semAssinatura: 'Recebi sua foto, mas a sua assinatura do Minha Caixa Kofre não está ativa. Renove no app para lançar comprovantes pelo WhatsApp.',
  limite: (n: number) => `Você chegou ao limite de ${n} comprovantes por dia pelo WhatsApp. Amanhã dá para mandar mais — ou lance pelo app.`,
  grande: 'Esse arquivo é grande demais (máximo 5 MB). Mande uma foto do comprovante.',
  ilegivel: 'Não consegui ler um comprovante nessa imagem. 😕 Tente uma foto mais nítida, com o comprovante inteiro e bem iluminado.',
  erro: 'Não consegui ler esse comprovante agora. Tente mandar de novo daqui a alguns minutos.',
  duplicado: (ddmm: string) => `Esse comprovante já foi enviado em ${ddmm}. Não lancei de novo.`,
  cancelado: 'Ok, não lancei essa despesa.',
  desfeito: 'Desfeito: a despesa foi cancelada e não vai entrar no app.',
  jaImportado: 'Essa despesa já entrou no app. Para apagar, abra a conta no Minha Caixa Kofre e exclua por lá.',
  nadaPendente: 'Não há nenhum comprovante esperando confirmação.',
  correcaoInvalida: 'Não entendi a correção. Use assim: valor 85,90 / data 01/12 / categoria alimentação / pagamento pix',
  exemplo: 'Responda SIM para lançar, ou corrija assim: valor 85,90 / data 01/12 / categoria alimentação / pagamento pix',
};

// ---------- Formatação ----------
export const fmtBRL = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
const br = (iso: string) => iso.split('-').reverse().join('/');
export const ddmm = (d: Date) => br(spDate(d)).slice(0, 5);
export const normText = (s: string | null | undefined) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export const semanticKeyOf = (valorCents: number | null, data: string | null, estab: string | null) =>
  valorCents != null && data && normText(estab) ? `${valorCents}|${data}|${normText(estab)}` : null;

export function parseConfidence(json: string | null | undefined): Record<Campo, number> {
  try { const o = JSON.parse(json || '{}'); return Object.fromEntries(CAMPOS.map((c) => [c, Number(o?.[c]) || 0])) as Record<Campo, number>; } catch { return Object.fromEntries(CAMPOS.map((c) => [c, 0])) as Record<Campo, number>; }
}
type Item = Pick<ComprovanteLancamento, 'valorCents' | 'data' | 'estabelecimento' | 'descricao' | 'categoria' | 'pagamento' | 'confidenceJson'>;
/** Campos em dúvida (faltando ou com confiança baixa). */
export function doubtful(it: Item): Campo[] {
  const c = parseConfidence(it.confidenceJson);
  const has: Record<Campo, boolean> = { valor: it.valorCents != null && it.valorCents > 0, data: !!it.data, estabelecimento: !!it.estabelecimento, categoria: !!it.categoria, pagamento: !!it.pagamento };
  return CAMPOS.filter((k) => !has[k] || c[k] < CONFIDENCE_MIN);
}
export const descricaoOf = (it: Pick<Item, 'descricao' | 'estabelecimento' | 'categoria'>) => it.descricao || it.estabelecimento || (it.categoria && it.categoria !== 'Outros' ? it.categoria : null) || 'Despesa';

/** "Restaurante · R$ 85,90 · 01/12/2026 · Alimentação · Cartão de crédito" com "?" nos campos em dúvida. */
export function resumo(it: Item, marcar: Campo[] = []): string {
  const q = (k: Campo) => (marcar.includes(k) ? '?' : '');
  const parts = [
    `${descricaoOf(it)}${it.estabelecimento && it.estabelecimento !== descricaoOf(it) ? ` (${it.estabelecimento}${q('estabelecimento')})` : q('estabelecimento')}`,
    it.valorCents != null ? `${fmtBRL(it.valorCents)}${q('valor')}` : 'valor ?',
    it.data ? `${br(it.data)}${q('data')}` : 'data ?',
    it.categoria ? `${it.categoria}${q('categoria')}` : 'categoria ?',
    it.pagamento ? `${PAGAMENTO_LABEL[it.pagamento as Pagamento] ?? it.pagamento}${q('pagamento')}` : 'pagamento ?',
  ];
  return parts.join(' · ');
}
export const msgLancada = (it: Item) => `✅ Despesa lançada: ${resumo(it)}. Responda DESFAZER para cancelar.`;
export const msgConfirmar = (it: Item, d: Campo[]) => `🧾 Li este comprovante: ${resumo(it, d)}\n\n${MSG.exemplo}`;

// ---------- Leitura das respostas ----------
const ascii = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const word = (t: string) => ascii(String(t ?? '')).replace(/[^A-Za-z]/g, '').toUpperCase();
export const isYes = (t: string) => ['SIM', 'S', 'OK', 'CONFIRMO', 'CONFIRMAR', 'PODELANCAR', 'LANCAR', 'PODE'].includes(word(t));
export const isNo = (t: string) => ['NAO', 'N', 'CANCELAR', 'CANCELA'].includes(word(t));
export const isUndo = (t: string) => ['DESFAZER', 'DESFAZ', 'DESFACA'].includes(word(t));

/** "85,90" | "R$ 1.234,56" | "85.90" | "85" → centavos. */
export function parseValor(s: string): number | null {
  let t = s.replace(/r\$|\s/gi, '');
  if (!/^\d[\d.,]*$/.test(t)) return null;
  if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else if (/\.\d{1,2}$/.test(t) && (t.match(/\./g) ?? []).length === 1) t = t.replace(/,/g, '');
  else t = t.replace(/[.,]/g, '');
  const n = Number(t);
  return Number.isFinite(n) && n > 0 && n < 10_000_000 ? Math.round(n * 100) : null;
}
/** "01/12" | "1/12/26" | "01-12-2026" → AAAA-MM-DD (sem ano: o ano corrente, ou o anterior se cairia no futuro). */
export function parseData(s: string, hoje: string): string | null {
  const m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/.exec(s.trim());
  if (!m) return null;
  const d = Number(m[1]), mo = Number(m[2]);
  let y = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : Number(hoje.slice(0, 4));
  const iso = (yy: number) => `${yy}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const valid = (x: string) => { const dt = new Date(`${x}T12:00:00Z`); return !isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === x; };
  if (!m[3] && iso(y) > hoje) y -= 1;
  return valid(iso(y)) ? iso(y) : null;
}
const CAT_SYN: [RegExp, Categoria][] = [
  [/^(alimenta|comida|restaurante|lanche|lanchonete|padaria|delivery|ifood|refei)/, 'Alimentação'],
  [/^(mercado|supermercado|atacad|feira|hortifruti)/, 'Mercado'],
  [/^(moradia|aluguel|condominio|casa$)/, 'Moradia'],
  [/^(contas|luz|agua|gas|internet|energia|telefone)/, 'Contas da casa'],
  [/^(transporte|uber|99|combustivel|gasolina|posto|onibus|metro|estacionamento|taxi)/, 'Transporte'],
  [/^(saude|farmacia|remedio|medic|consulta|exame|dentista)/, 'Saúde'],
  [/^(educa|escola|curso|faculdade|livro)/, 'Educação'],
  [/^(cartao)/, 'Cartão'],
  [/^(lazer|cinema|bar|show|viagem|passeio)/, 'Lazer'],
  [/^(outro)/, 'Outros'],
];
export function parseCategoria(s: string): Categoria | null {
  const t = normText(s);
  if (!t) return null;
  const exact = CATEGORIAS.find((c) => normText(c) === t);
  if (exact) return exact;
  return CAT_SYN.find(([re]) => re.test(t))?.[1] ?? null;
}
export function parsePagamento(s: string): Pagamento | null {
  const t = normText(s);
  if (/credito/.test(t)) return 'credito';
  if (/debito/.test(t)) return 'debito';
  if (/^pix/.test(t)) return 'pix';
  if (/dinheiro|especie/.test(t)) return 'dinheiro';
  if (/boleto/.test(t)) return 'boleto';
  if (/^outro/.test(t)) return 'outro';
  return (PAGAMENTOS as readonly string[]).includes(t) ? (t as Pagamento) : null;
}
export interface Correcao { valorCents?: number; data?: string; categoria?: Categoria; pagamento?: Pagamento; estabelecimento?: string; descricao?: string }
/**
 * "valor 85,90 / data 01/12 / categoria alimentação / pagamento pix" → campos corrigidos.
 * null = não é uma correção; { erros } quando reconheceu o formato mas algum valor não deu para ler.
 */
export function parseCorrecao(text: string, hoje: string): { fields: Correcao; erros: string[] } | null {
  const segs = String(text ?? '').split(/\s*(?:\/(?!\d)|(?<!\d)\/|;|\n|,(?!\d))\s*/).map((x) => x.trim()).filter(Boolean);
  const fields: Correcao = {};
  const erros: string[] = [];
  let hits = 0;
  for (const seg of segs) {
    const m = /^(valor|total|data|dia|categoria|cat|pagamento|pagto|forma(?:\s+de\s+pagamento)?|local|estabelecimento|loja|descri[cç][aã]o)\s*[:=]?\s*(.+)$/i.exec(seg);
    if (!m) continue;
    hits++;
    const k = ascii(m[1]).toLowerCase();
    const v = m[2].trim();
    if (k === 'valor' || k === 'total') { const c = parseValor(v); if (c != null) fields.valorCents = c; else erros.push('valor'); }
    else if (k === 'data' || k === 'dia') { const d = parseData(v, hoje); if (d) fields.data = d; else erros.push('data'); }
    else if (k === 'categoria' || k === 'cat') { const c = parseCategoria(v); if (c) fields.categoria = c; else erros.push('categoria'); }
    else if (k.startsWith('pag') || k.startsWith('forma')) { const p = parsePagamento(v); if (p) fields.pagamento = p; else erros.push('pagamento'); }
    else if (k.startsWith('descri')) fields.descricao = v.slice(0, 60);
    else fields.estabelecimento = v.slice(0, 80);
  }
  return hits ? { fields, erros } : null;
}

// ---------- Quem pode mandar ----------
const log = (msg: string) => { if (!isTest()) console.info(`[comprovantes] ${msg}`); };
type SenderUser = { id: string; isSuperAdmin: boolean; email: string; disabledAt: Date | null };
export type SenderLookup = { user: SenderUser; via: string } | { user: null; reason: 'nao_vinculado' | 'desativado' | 'optout'; tried: number };

/**
 * Cliente com permissão (2.6.0) para este número. 2.7.1: procura em todas as variantes do número (com/sem 55, com/sem
 * o 9) e, se nada bater, pelos 8 últimos dígitos entre os números confirmados com permissão (só se houver um único).
 */
export async function findSender(phone: string): Promise<SenderLookup> {
  const variants = phoneVariants(phone);
  const ok = { waVerifiedAt: { not: null }, waOptInAt: { not: null } } as const;
  const include = { user: { select: { id: true, isSuperAdmin: true, email: true, disabledAt: true } } } as const;
  let via = 'variantes';
  let s = await prisma.alertSettings.findFirst({ where: { waPhone: { in: variants }, ...ok }, orderBy: { waOptInAt: 'desc' }, include });
  if (!s) {
    const tail = phone.replace(/\D/g, '').slice(-8);
    if (tail.length === 8) {
      const hits = await prisma.alertSettings.findMany({ where: { waPhone: { endsWith: tail }, ...ok }, include, take: 2 });
      if (hits.length === 1) { s = hits[0]; via = 'ultimos8'; }
      else if (hits.length > 1) log(`8 últimos dígitos de ${last4(phone)} batem com ${hits.length}+ contas: não escolho`);
    }
  }
  if (!s) return { user: null, reason: (await isOptedOut(phone)) ? 'optout' : 'nao_vinculado', tried: variants.length + 1 };
  if (s.user.disabledAt) return { user: null, reason: 'desativado', tried: variants.length };
  if (await isOptedOut(phone) || (s.waPhone && s.waPhone !== canonicalPhone(phone) && await isOptedOut(s.waPhone))) return { user: null, reason: 'optout', tried: variants.length };
  return { user: s.user, via };
}
/** Cliente com permissão para este número, ou null (sem permissão, conta desativada, SAIR). */
export async function senderUser(phone: string) {
  return (await findSender(phone)).user;
}
/** Master (superadmin no banco ou na lista SUPERADMIN_EMAILS) sempre pode lançar. */
const isMaster = (u: SenderUser) => u.isSuperAdmin || isBootstrapSuperAdmin(u.email ?? '');

const notices = new Map<string, number>();
const UNLINKED_WINDOW_MS = 10 * 60_000;
async function reply(phone: string, text: string) {
  await qrManager.sendText(phone, text, 'alta').catch((e) => console.warn('[comprovantes] resposta não enviada:', (e as Error).message));
}
/** Avisos repetitivos (sem leitura, sem assinatura, limite): no máximo um por hora por número e tipo. */
async function notice(phone: string, kind: string, text: string, windowMs = NOTICE_WINDOW_MS) {
  const key = `${canonicalPhone(phone)}:${kind}`;
  const now = Date.now();
  if (now - (notices.get(key) ?? 0) < windowMs) { log(`aviso "${kind}" para ${last4(phone)} já enviado há pouco: não repito`); return; }
  notices.set(key, now);
  if (notices.size > 5000) notices.delete(notices.keys().next().value as string);
  await reply(phone, text);
}

// Fila global: uma leitura por vez (as respostas já respeitam a fila com espera do WhatsApp).
let chain: Promise<unknown> = Promise.resolve();
function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const p = chain.then(fn, fn);
  chain = p.catch(() => undefined);
  return p;
}

const startOfSpDay = (now: Date) => new Date(`${spDate(now)}T00:00:00-03:00`);

/** Foto/PDF recebido. true = tratado aqui. */
export async function handleReceiptMedia(m: InboundText, now = new Date()): Promise<boolean> {
  if (!m.media) return false;
  const who = await findSender(m.phone);
  if (!who.user) {
    log(`${m.media.kind} de ${last4(m.phone)}: ${who.reason === 'nao_vinculado' ? `nenhuma conta vinculada (${who.tried} formas tentadas)` : who.reason === 'optout' ? 'pediu SAIR' : 'conta desativada'}`);
    // 2.7.1: número sem permissão recebe a instrução (uma vez a cada 10 min). Quem pediu SAIR não recebe nada.
    if (who.reason === 'nao_vinculado') { await notice(m.phone, 'nao-vinculado', MSG.naoVinculado, UNLINKED_WINDOW_MS); return true; }
    return false;
  }
  const user = who.user;
  log(`${m.media.kind} de ${last4(m.phone)}: conta encontrada (${who.via})`);
  if (!(isMaster(user) || await isActive(user.id, user.isSuperAdmin, now))) { log('sem assinatura ativa'); await notice(m.phone, 'assinatura', MSG.semAssinatura); return true; }
  if (!extractionEnabled()) { log('leitura desligada (falta a chave da IA)'); await notice(m.phone, 'sem-leitura', MSG.semLeitura); return true; }
  const limit = dailyLimit();
  const today = await prisma.comprovanteLancamento.count({ where: { userId: user.id, createdAt: { gte: startOfSpDay(now) } } });
  if (today >= limit) { log(`limite diário (${limit}) atingido`); await notice(m.phone, 'limite', MSG.limite(limit)); return true; }
  if (m.media.size > MAX_INBOUND_MEDIA_BYTES) { log(`arquivo grande (${m.media.size} bytes)`); await reply(m.phone, MSG.grande); return true; }

  return enqueue(async () => {
    let file: Buffer;
    try { file = await m.media!.download(); } catch (e) { console.warn('[comprovantes] download falhou:', (e as Error).message); await reply(m.phone, MSG.erro); return true; }
    if (file.length > MAX_INBOUND_MEDIA_BYTES) { log(`arquivo grande (${file.length} bytes)`); await reply(m.phone, MSG.grande); return true; }
    const imageHash = createHash('sha256').update(file).digest('hex');
    const sameFile = await prisma.comprovanteLancamento.findFirst({ where: { userId: user.id, imageHash, status: { not: 'cancelado' } }, orderBy: { createdAt: 'asc' } });
    if (sameFile) { log('duplicado (mesma foto)'); await reply(m.phone, MSG.duplicado(ddmm(sameFile.createdAt))); return true; }

    let ex: Extraction;
    try { ex = await extractor().extract(file, m.media!.mime, spDate(now)); } catch (e) {
      console.warn('[comprovantes] leitura falhou:', e instanceof ExtractionError ? e.message : (e as Error).message);
      await reply(m.phone, MSG.erro);
      return true;
    }
    if (!ex.ehComprovante || (ex.valorCents == null && !ex.estabelecimento)) { log('não parece comprovante'); await reply(m.phone, MSG.ilegivel); return true; }

    const semanticKey = semanticKeyOf(ex.valorCents, ex.data, ex.estabelecimento);
    if (semanticKey) {
      const same = await prisma.comprovanteLancamento.findFirst({ where: { userId: user.id, semanticKey, status: { not: 'cancelado' } }, orderBy: { createdAt: 'asc' } });
      if (same) { log('duplicado (mesmo gasto)'); await reply(m.phone, MSG.duplicado(ddmm(same.createdAt))); return true; }
    }
    const data = {
      valorCents: ex.valorCents, data: ex.data, estabelecimento: ex.estabelecimento, descricao: ex.descricao,
      categoria: ex.categoria, pagamento: ex.pagamento, confidenceJson: JSON.stringify(ex.confianca),
    };
    const d = doubtful(data);
    const keep = file.length <= MAX_STORED_IMAGE_BYTES;
    const item = await prisma.comprovanteLancamento.create({
      data: {
        userId: user.id, phone: canonicalPhone(m.phone), source: 'whatsapp', imageHash, semanticKey, ...data,
        imageData: keep ? new Uint8Array(file) : null, imageMime: keep ? m.media!.mime : null,
        ...(d.length ? { status: 'aguardando_confirmacao', expiresAt: new Date(now.getTime() + PENDING_TTL_MS) } : { status: 'confirmado', confirmedAt: now }),
      },
    });
    log(`criado ${item.id} (${item.status})`);
    await audit('comprovante.recebido', { actorUserId: user.id, userId: user.id, meta: { id: item.id, status: item.status, phone: maskPhone(item.phone) } });
    await reply(m.phone, d.length ? msgConfirmar(item, d) : msgLancada(item));
    return true;
  });
}

const pendingOf = (userId: string, now: Date) => prisma.comprovanteLancamento.findFirst({
  where: { userId, status: 'aguardando_confirmacao', expiresAt: { gt: now } }, orderBy: { createdAt: 'desc' },
});

/** Respostas de texto (SIM, NÃO/CANCELAR, DESFAZER, correções). true = tratado aqui. */
export async function handleReceiptReply(m: InboundText, now = new Date()): Promise<boolean> {
  if (m.media || !m.text) return false;
  const yes = isYes(m.text), no = isNo(m.text), undo = isUndo(m.text);
  const corr = !yes && !no && !undo ? parseCorrecao(m.text, spDate(now)) : null;
  if (!yes && !no && !undo && !corr) return false;
  const who = await findSender(m.phone);
  if (!who.user) { log(`resposta de ${last4(m.phone)} ignorada: ${who.reason}`); return false; }
  const user = who.user;

  if (undo) {
    const last = await prisma.comprovanteLancamento.findFirst({
      where: { userId: user.id, status: { in: ['confirmado', 'importado', 'aguardando_confirmacao'] }, createdAt: { gt: new Date(now.getTime() - PENDING_TTL_MS) } },
      orderBy: { createdAt: 'desc' },
    });
    if (!last) return false;
    if (last.status === 'importado') { await reply(m.phone, MSG.jaImportado); return true; }
    const r = await prisma.comprovanteLancamento.updateMany({ where: { id: last.id, status: last.status }, data: { status: 'cancelado', cancelledAt: now } });
    await reply(m.phone, r.count ? MSG.desfeito : MSG.jaImportado);
    return true;
  }

  const pending = await pendingOf(user.id, now);
  if (!pending) {
    // "sim"/"não" soltos sem nada pendente podem ser conversa comum: só responde à correção explícita.
    if (corr) { await reply(m.phone, MSG.nadaPendente); return true; }
    return false;
  }
  if (no) {
    await prisma.comprovanteLancamento.update({ where: { id: pending.id }, data: { status: 'cancelado', cancelledAt: now } });
    await reply(m.phone, MSG.cancelado);
    return true;
  }
  if (yes) {
    const r = await prisma.comprovanteLancamento.updateMany({ where: { id: pending.id, status: 'aguardando_confirmacao' }, data: { status: 'confirmado', confirmedAt: now, expiresAt: null } });
    if (r.count) await reply(m.phone, msgLancada(pending));
    return true;
  }
  // Correção
  if (corr!.erros.length || !Object.keys(corr!.fields).length) { await reply(m.phone, MSG.correcaoInvalida); return true; }
  const conf = parseConfidence(pending.confidenceJson);
  const f = corr!.fields;
  if (f.valorCents != null) conf.valor = 1;
  if (f.data) conf.data = 1;
  if (f.categoria) conf.categoria = 1;
  if (f.pagamento) conf.pagamento = 1;
  if (f.estabelecimento) conf.estabelecimento = 1;
  const next = {
    valorCents: f.valorCents ?? pending.valorCents, data: f.data ?? pending.data, estabelecimento: f.estabelecimento ?? pending.estabelecimento,
    descricao: f.descricao ?? pending.descricao, categoria: f.categoria ?? pending.categoria, pagamento: f.pagamento ?? pending.pagamento,
    confidenceJson: JSON.stringify(conf),
  };
  const updated = await prisma.comprovanteLancamento.update({ where: { id: pending.id }, data: { ...next, semanticKey: semanticKeyOf(next.valorCents, next.data, next.estabelecimento) } });
  await reply(m.phone, `Corrigido. ${msgConfirmar(updated, doubtful(updated))}`);
  return true;
}

/** Limpeza periódica: pendentes vencidos viram cancelados; imagens saem 7 dias após importar/cancelar. */
export async function tickComprovantes(now = new Date()) {
  const expired = await prisma.comprovanteLancamento.updateMany({ where: { status: 'aguardando_confirmacao', expiresAt: { lte: now } }, data: { status: 'cancelado', cancelledAt: now } });
  const old = new Date(now.getTime() - IMAGE_KEEP_MS);
  const purged = await prisma.comprovanteLancamento.updateMany({
    where: { imageData: { not: null }, OR: [{ status: 'importado', importedAt: { lte: old } }, { status: 'cancelado', cancelledAt: { lte: old } }] },
    data: { imageData: null },
  });
  return { expirados: expired.count, imagensApagadas: purged.count };
}

export function resetComprovantesForTests() { notices.clear(); }
