import { randomInt } from 'node:crypto';
import { prisma } from '../db.js';
import { audit } from '../lib/audit.js';
import { isTest } from '../config.js';
import { last4, maskPhone, qrManager, type InboundText } from './manager.js';
import { canonicalPhone, clearOptOut } from './optout.js';

/**
 * 2.6.0 — Permissão (opt-in) iniciada pelo cliente no WhatsApp.
 *
 * O app gera um código de 6 caracteres (sem 0/O/1/I/L para não confundir) e abre
 * https://wa.me/<número do Kofre>?text=Quero receber os avisos do Kofre. Código: XXXXXX
 * Quando a mensagem chega ao número conectado por QR, quem mandou fica ligado à conta: número confirmado (veio do
 * próprio WhatsApp), opt-in registrado, canal WhatsApp ligado e um SAIR antigo desfeito. Uma resposta só.
 * Código inválido/expirado: uma mensagem de ajuda por remetente a cada 10 min (sem loop de respostas).
 * Mensagens sem o formato do convite não são tratadas aqui (o número é o pessoal do dono).
 */
export const OPTIN_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const OPTIN_CODE_LEN = 6;
export const OPTIN_TTL_MS = 30 * 60_000;
const HELP_WINDOW_MS = 10 * 60_000;

export const optInMessage = (code: string) => `Quero receber os avisos do Kofre. Código: ${code}`;
export const OPTIN_SUCCESS_REPLY = '✅ Pronto! Você vai receber os avisos do Minha Caixa Kofre aqui. Salve este contato para não perder nenhum aviso. Você também pode me mandar fotos de comprovantes para lançar despesas. Para parar os avisos, responda SAIR.';
export const OPTIN_HELP_REPLY = 'Não reconheci esse código ou ele já expirou (vale 30 minutos). Abra o Minha Caixa Kofre em Perfil → Alertas e toque em "Permitir no WhatsApp" para gerar um novo.';

/** Sempre com pelo menos um número (assim "código depois" numa conversa comum nunca parece um código). */
export function newOptInCode(): string {
  for (;;) {
    let s = '';
    for (let i = 0; i < OPTIN_CODE_LEN; i++) s += OPTIN_ALPHABET[randomInt(0, OPTIN_ALPHABET.length)];
    if (/\d/.test(s)) return s;
  }
}
const looksLikeCode = (c: string) => /\d/.test(c) && [...c].every((x) => OPTIN_ALPHABET.includes(x) || /\d/.test(x));

/** Link do WhatsApp com a mensagem pronta. */
export function optInLink(kofrePhone: string, code: string): string {
  return `https://wa.me/${kofrePhone.replace(/\D/g, '')}?text=${encodeURIComponent(optInMessage(code))}`;
}

/** Cria (e devolve) um código novo para o usuário; os anteriores ainda não usados deixam de valer. */
export async function createOptInToken(userId: string, now = new Date()) {
  await prisma.waOptInToken.deleteMany({ where: { userId, usedAt: null } });
  for (let tries = 0; ; tries++) {
    const code = newOptInCode();
    try {
      return await prisma.waOptInToken.create({ data: { userId, code, expiresAt: new Date(now.getTime() + OPTIN_TTL_MS) } });
    } catch (e: any) {
      if (e?.code !== 'P2002' || tries > 5) throw e; // código repetido (raríssimo): tenta outro
    }
  }
}

const strip = (t: string) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/**
 * Lê a mensagem do convite. { code } quando há um código no formato; { attempt: true } quando parece o convite
 * (fala do código/avisos do Kofre) mas sem código legível; null quando é outra conversa qualquer.
 */
export function parseOptInMessage(text: string): { code: string | null } | null {
  const t = strip(text).toUpperCase().trim();
  const m = /CODIGO\s*[:\-]?\s*([A-Z0-9]{6})\b/.exec(t);
  if (m && looksLikeCode(m[1])) return { code: m[1] };
  if (/^[A-Z0-9]{6}$/.test(t) && looksLikeCode(t)) return { code: t };
  if (/AVISOS DO KOFRE/.test(t)) return { code: null };
  return null;
}

const lastHelp = new Map<string, number>();
async function helpOnce(phone: string) {
  const key = canonicalPhone(phone);
  const now = Date.now();
  const last = lastHelp.get(key) ?? 0;
  if (now - last < HELP_WINDOW_MS) return;
  lastHelp.set(key, now);
  if (lastHelp.size > 5000) lastHelp.delete(lastHelp.keys().next().value as string);
  await qrManager.sendText(phone, OPTIN_HELP_REPLY, 'alta').catch((e) => console.warn('[whatsapp-optin] ajuda não enviada:', (e as Error).message));
}

/** Trata a mensagem do convite. true = era do convite (tratada aqui; não segue para o SAIR). */
export async function handleOptInMessage(m: InboundText, now = new Date()): Promise<boolean> {
  const parsed = parseOptInMessage(m.text);
  if (!parsed) return false;
  const phone = canonicalPhone(m.phone);
  const log = (x: string) => { if (!isTest()) console.info(`[comprovantes] permissão de ${last4(phone)}: ${x}`); };
  const token = parsed.code ? await prisma.waOptInToken.findUnique({ where: { code: parsed.code } }) : null;
  if (!token || token.expiresAt <= now) { log(!parsed.code ? 'convite sem código' : !token ? 'código não encontrado' : 'código expirado'); await helpOnce(m.phone); return true; }
  if (token.usedAt) {
    // Já usado: se foi este mesmo número, a pessoa só mandou de novo — nada a responder.
    const s = await prisma.alertSettings.findUnique({ where: { userId: token.userId } });
    log(s?.waPhone === phone ? 'código já usado por este número' : 'código já usado por outro número');
    if (s?.waPhone !== phone) await helpOnce(m.phone);
    return true;
  }
  const user = await prisma.user.findUnique({ where: { id: token.userId }, select: { id: true, disabledAt: true } });
  if (!user || user.disabledAt) { log('conta inexistente/desativada'); await helpOnce(m.phone); return true; }
  const claimed = await prisma.waOptInToken.updateMany({ where: { id: token.id, usedAt: null }, data: { usedAt: now } });
  if (claimed.count !== 1) { log('código tratado por outra mensagem'); return true; } // outra mensagem igual chegou junto e já tratou
  await clearOptOut(phone);
  await prisma.alertSettings.upsert({
    where: { userId: user.id },
    create: { userId: user.id, waPhone: phone, waVerifiedAt: now, waOptInAt: now, channelWhatsapp: true, waPromptDismissedAt: null },
    update: { waPhone: phone, waVerifiedAt: now, waOptInAt: now, channelWhatsapp: true, waPendingPhone: null, waCodeHash: null, waCodeExpiresAt: null, waAttempts: 0 },
  });
  log('número ligado à conta');
  await audit('whatsapp.optin', { actorUserId: user.id, userId: user.id, meta: { phone: maskPhone(phone), via: 'mensagem' } });
  await qrManager.sendText(m.phone, OPTIN_SUCCESS_REPLY, 'alta').catch((e) => console.warn('[whatsapp-optin] confirmação não enviada:', (e as Error).message));
  return true;
}

export function resetOptInForTests() { if (isTest()) lastHelp.clear(); }
