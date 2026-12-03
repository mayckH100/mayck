import { prisma } from '../db.js';
import { normalizeCelular, onlyDigits } from '../lib/celular.js';
import { audit } from '../lib/audit.js';
import { isTest } from '../config.js';
import { last4, maskPhone, qrManager, type InboundText } from './manager.js';

/**
 * 2.5.0 — "Responda SAIR para não receber mais": toda mensagem do Kofre pelo WhatsApp por QR leva este rodapé,
 * e a resposta SAIR (também PARAR ou STOP, sozinha na mensagem) de quem é cliente desliga os avisos por WhatsApp.
 * Como o número conectado é o PESSOAL do dono, mensagens de quem não é cliente — ou qualquer outro texto — são
 * ignoradas (nada é respondido nem gravado).
 */
export const OPT_OUT_FOOTER = 'Responda SAIR para não receber mais.';
export const withFooter = (text: string) => `${text.trim()}\n\n_${OPT_OUT_FOOTER}_`;
export const OPT_OUT_REPLY = 'Pronto! Você não vai mais receber avisos do Minha Caixa Kofre por WhatsApp. Para voltar a receber, ative em Perfil → Alertas no app.';

const STOP_WORDS = new Set(['SAIR', 'PARAR', 'STOP']);
export function isStopWord(text: string): boolean {
  const t = String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z]/g, '').toUpperCase();
  return STOP_WORDS.has(t);
}

/** Formato guardado (BR: 55 + DDD + 9 dígitos) e as variantes com/sem o 9 (contas antigas do WhatsApp). */
export function canonicalPhone(raw: string): string {
  return normalizeCelular(raw) ?? onlyDigits(raw);
}
/**
 * Todas as formas em que o mesmo celular pode estar guardado: o que chegou, o formato canônico (55 + DDD + 9),
 * sem o 9 (contas antigas do WhatsApp) e — 2.7.1 — sem o 55 (com e sem o 9), para cadastros antigos.
 */
export function phoneVariants(raw: string): string[] {
  const d = onlyDigits(raw);
  const c = canonicalPhone(d);
  const set = new Set([d, c]);
  if (c.startsWith('55') && c.length === 13) {
    const sem9 = c.slice(0, 4) + c.slice(5);
    set.add(sem9);
    set.add(c.slice(2));
    set.add(sem9.slice(2));
  }
  return [...set].filter(Boolean);
}

export async function isOptedOut(phone: string): Promise<boolean> {
  return (await prisma.waOptOut.count({ where: { phone: { in: phoneVariants(phone) } } })) > 0;
}

/** A pessoa voltou a aceitar (conectou o WhatsApp de novo nos Alertas). */
export async function clearOptOut(phone: string) {
  await prisma.waOptOut.deleteMany({ where: { phone: { in: phoneVariants(phone) } } });
}

/** Trata uma mensagem recebida. Devolve true quando era um SAIR de cliente (e foi aplicado). */
export async function handleOptOutMessage(m: InboundText): Promise<boolean> {
  if (!isStopWord(m.text)) return false;
  const log = (x: string) => { if (!isTest()) console.info(`[comprovantes] SAIR de ${last4(m.phone)}: ${x}`); };
  const variants = phoneVariants(m.phone);
  const [settings, users] = await Promise.all([
    prisma.alertSettings.findMany({ where: { waPhone: { in: variants } }, select: { userId: true } }),
    prisma.user.findMany({ where: { celular: { in: variants } }, select: { id: true } }),
  ]);
  const userIds = [...new Set([...settings.map((s) => s.userId), ...users.map((u) => u.id)])];
  if (!userIds.length) { log(`não é cliente (${variants.length} variantes)`); return false; } // não é cliente: ignora
  const phone = canonicalPhone(m.phone);
  const already = await isOptedOut(phone);
  if (!already) await prisma.waOptOut.create({ data: { phone, userId: userIds[0] } }).catch(() => undefined);
  await prisma.alertSettings.updateMany({ where: { userId: { in: userIds } }, data: { channelWhatsapp: false, waOptInAt: null } });
  log(`aplicado (${userIds.length} conta(s)${already ? ', já estava' : ''})`);
  for (const id of userIds) await audit('whatsapp.optout', { actorUserId: id, userId: id, meta: { phone: maskPhone(phone) } });
  if (!already) {
    await qrManager.sendText(m.phone, OPT_OUT_REPLY, 'alta').catch((e) => console.warn('[whatsapp-qr] confirmação do SAIR não enviada:', (e as Error).message));
  }
  return true;
}
