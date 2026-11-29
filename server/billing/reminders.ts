import { prisma } from '../db.js';
import { config } from '../config.js';
import { renewalReminderMail, sendMail } from '../lib/mailer.js';
import { getSettings } from './service.js';

/**
 * Lembrete por e-mail antes de vencer (adaptado do MCKBOT): UM e-mail por vencimento, RENEWAL_REMINDER_DAYS
 * (padrão 1) antes do fim do teste ou do mês pago. Marca gravada ANTES do envio (nunca duplica); renovar muda o
 * vencimento e libera o lembrete do novo período. Não envia entre 21h e 8h (Brasília). Usuário pode desligar.
 * Roda a cada hora enquanto o servidor estiver acordado (no Render Free ele dorme sem acesso: o lembrete sai
 * na próxima vez que acordar, se ainda estiver na janela). Não altera a cobrança: vencido corta na hora.
 */
const TZ = 'America/Sao_Paulo';
const DAY = 24 * 3600_000;
const MAX_ATTEMPTS = 3;
const RETRY_AFTER_MS = 3600_000;

function spParts(d: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)!.value;
  return { y: g('year'), m: g('month'), d: g('day'), h: Number(g('hour')), min: g('minute') };
}
export const isQuietHours = (d: Date) => { const h = spParts(d).h; return h >= 21 || h < 8; };
export function spDateLabel(d: Date) { const p = spParts(d); return `${p.d}/${p.m}/${p.y} às ${String(p.h).padStart(2, '0')}:${p.min}`; }
export function whenLabel(validUntil: Date, now: Date) {
  const day = (x: Date) => { const p = spParts(x); return Date.UTC(Number(p.y), Number(p.m) - 1, Number(p.d)); };
  const n = Math.round((day(validUntil) - day(now)) / DAY);
  return n <= 0 ? 'hoje' : n === 1 ? 'amanhã' : `em ${n} dias`;
}

async function claim(userId: string, kind: string, validUntil: Date, now: Date) {
  try {
    return await prisma.renewalReminder.create({ data: { userId, kind, validUntil, status: 'ENVIANDO', attempts: 1 } });
  } catch (e: any) { if (e?.code !== 'P2002') throw e; }
  const ex = await prisma.renewalReminder.findUnique({ where: { userId_kind_validUntil: { userId, kind, validUntil } } });
  if (!ex || ex.status !== 'FALHOU' || ex.attempts >= MAX_ATTEMPTS || now.getTime() - ex.updatedAt.getTime() < RETRY_AFTER_MS) return null;
  const r = await prisma.renewalReminder.updateMany({ where: { id: ex.id, status: 'FALHOU', attempts: ex.attempts }, data: { status: 'ENVIANDO', attempts: ex.attempts + 1 } });
  return r.count === 1 ? { ...ex, attempts: ex.attempts + 1 } : null;
}

export async function tickRenewalReminders(now = new Date()) {
  const result = { sent: 0, failed: 0, skipped: 0, quiet: false };
  if (isQuietHours(now)) { result.quiet = true; return result; }
  const days = config.reminderDays;
  const kind = `D${days}`;
  const { priceCents } = await getSettings();
  const subs = await prisma.subscription.findMany({
    where: { status: { in: ['TRIAL', 'ATIVA'] }, validUntil: { gt: now, lte: new Date(now.getTime() + days * DAY) } },
    include: { user: true }, orderBy: { validUntil: 'asc' }, take: 500,
  });
  for (const sub of subs) {
    const u = sub.user;
    if (u.disabledAt || u.isSuperAdmin || !u.renewalReminders) { result.skipped++; continue; }
    const row = await claim(u.id, kind, sub.validUntil, now);
    if (!row) { result.skipped++; continue; }
    const ok = await sendMail(renewalReminderMail({ to: u.email, name: u.name, trial: sub.status === 'TRIAL', whenLabel: whenLabel(sub.validUntil, now), dateLabel: spDateLabel(sub.validUntil), priceCents }));
    await prisma.renewalReminder.update({ where: { id: row.id }, data: ok ? { status: 'ENVIADO', sentAt: now, lastError: null } : { status: 'FALHOU', lastError: 'envio de e-mail falhou' } });
    if (ok) result.sent++; else result.failed++;
  }
  return result;
}
