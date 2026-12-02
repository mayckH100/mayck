import { prisma } from '../db.js';

/**
 * Assinatura do Minha Caixa Kofre (regras adaptadas do MCKBOT, uma assinatura por usuário):
 *  - teste grátis de N dias (padrão 2) a partir do cadastro, sem cartão;
 *  - pagamento aprovado soma 1 ciclo mensal a partir de max(agora, vencimento);
 *  - ao vencer, a conta fica VENCIDA na hora (calculado pelo vencimento, sem cron);
 *  - estorno/chargeback/cancelamento desfaz exatamente o tempo que aquele pagamento somou;
 *  - bloqueio é decisão do Master e não sai com renovação;
 *  - Master (SUPERADMIN_EMAILS) usa de graça.
 */
export type SubStatus = 'TRIAL' | 'ATIVA' | 'VENCIDA' | 'BLOQUEADA' | 'MASTER';
export const DEFAULT_PRICE_CENTS = 1500;
export const DEFAULT_TRIAL_DAYS = 2;
/** Menor valor cobrável (o Mercado Pago recusa valores muito baixos). */
export const MIN_PRICE_CENTS = 100;
const DAY = 24 * 60 * 60 * 1000;

export class SettingsError extends Error {}

// ---------- Configurações (editadas pelo Master) ----------
async function settingsRow() {
  const found = await prisma.platformSettings.findUnique({ where: { id: 'default' } });
  if (found) return found;
  try {
    return await prisma.platformSettings.create({ data: { id: 'default', priceCents: DEFAULT_PRICE_CENTS, trialDays: DEFAULT_TRIAL_DAYS } });
  } catch (e: any) {
    if (e?.code !== 'P2002') throw e;
    return prisma.platformSettings.findUniqueOrThrow({ where: { id: 'default' } });
  }
}

export async function getSettings() {
  const s = await settingsRow();
  return { priceCents: s.priceCents, trialDays: s.trialDays };
}

export async function updateSettings(input: { priceCents?: number; trialDays?: number }) {
  await settingsRow();
  const data: { priceCents?: number; trialDays?: number } = {};
  if (input.priceCents !== undefined) {
    if (!Number.isInteger(input.priceCents) || input.priceCents < MIN_PRICE_CENTS || input.priceCents > 100_000_00) throw new SettingsError('Preço inválido: informe um valor a partir de R$ 1,00.');
    data.priceCents = input.priceCents;
  }
  if (input.trialDays !== undefined) {
    if (!Number.isInteger(input.trialDays) || input.trialDays < 0 || input.trialDays > 365) throw new SettingsError('Dias de teste inválidos (0 a 365).');
    data.trialDays = input.trialDays;
  }
  await prisma.platformSettings.update({ where: { id: 'default' }, data });
  return getSettings();
}

// ---------- Assinatura ----------
export function effectiveStatus(sub: { status: string; validUntil: Date }, now = new Date()): Exclude<SubStatus, 'MASTER'> {
  if (sub.status === 'BLOQUEADA') return 'BLOQUEADA';
  if (sub.validUntil.getTime() <= now.getTime()) return 'VENCIDA';
  return sub.status === 'TRIAL' ? 'TRIAL' : 'ATIVA';
}

/** Cria o teste grátis (no cadastro). Idempotente: se já existe, devolve a existente. */
export async function startTrial(userId: string, from = new Date()) {
  const { trialDays } = await getSettings();
  const validUntil = new Date(from.getTime() + trialDays * DAY);
  try {
    const sub = await prisma.subscription.create({ data: { userId, status: 'TRIAL', cycle: 'MENSAL', validUntil, source: 'TRIAL' } });
    await prisma.billingEvent.create({ data: { userId, kind: 'TRIAL', newValidUntil: validUntil } });
    return sub;
  } catch (e: any) {
    if (e?.code !== 'P2002') throw e;
    return prisma.subscription.findUniqueOrThrow({ where: { userId } });
  }
}

/** Busca a assinatura; usuário sem assinatura (caso raro) ganha o teste a partir do cadastro. */
export async function getSubscription(userId: string) {
  const found = await prisma.subscription.findUnique({ where: { userId } });
  if (found) return found;
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { createdAt: true } });
  return startTrial(userId, user.createdAt);
}

export interface SubscriptionView {
  status: SubStatus; active: boolean; validUntil: string | null; source: string; priceCents: number; trialDays: number;
  lastPayment: { at: string; amountCents: number | null } | null; checkedAt: string;
  /** 2.4.0: membro de um grupo compartilhado — o acesso segue a assinatura do dono (nome de quem convidou). */
  sharedBy?: string;
}

/**
 * 2.4.0: quem entrou por convite (membro de um grupo) usa a assinatura do DONO do grupo, sem cobrança separada.
 * Retorna o dono (id, nome e se é Master) ou null para quem não é membro.
 */
export async function sharedOwnerOf(userId: string): Promise<{ id: string; name: string; isSuperAdmin: boolean } | null> {
  const m = await prisma.householdMember.findUnique({ where: { userId }, select: { role: true, household: { select: { ownerId: true } } } });
  if (!m || m.role !== 'membro') return null;
  const owner = await prisma.user.findUnique({ where: { id: m.household.ownerId }, select: { id: true, name: true, isSuperAdmin: true, disabledAt: true } });
  return owner && !owner.disabledAt ? { id: owner.id, name: owner.name, isSuperAdmin: owner.isSuperAdmin } : null;
}

export async function subscriptionView(userId: string, isSuperAdmin: boolean, now = new Date()): Promise<SubscriptionView> {
  if (!isSuperAdmin) {
    const owner = await sharedOwnerOf(userId);
    if (owner) {
      const v = await subscriptionView(owner.id, owner.isSuperAdmin, now);
      return { ...v, status: v.status === 'MASTER' ? 'ATIVA' : v.status, validUntil: v.status === 'MASTER' ? null : v.validUntil, source: 'MEMBRO', lastPayment: null, sharedBy: owner.name };
    }
  }
  const { priceCents, trialDays } = await getSettings();
  const last = await lastPayment(userId);
  if (isSuperAdmin) return { status: 'MASTER', active: true, validUntil: null, source: 'MASTER', priceCents, trialDays, lastPayment: last, checkedAt: now.toISOString() };
  const s = await getSubscription(userId);
  const status = effectiveStatus(s, now);
  return { status, active: status === 'TRIAL' || status === 'ATIVA', validUntil: s.validUntil.toISOString(), source: s.source, priceCents, trialDays, lastPayment: last, checkedAt: now.toISOString() };
}

export async function isActive(userId: string, isSuperAdmin = false, now = new Date()) {
  if (isSuperAdmin) return true;
  const owner = await sharedOwnerOf(userId);
  if (owner) return isActive(owner.id, owner.isSuperAdmin, now);
  const st = effectiveStatus(await getSubscription(userId), now);
  return st === 'TRIAL' || st === 'ATIVA';
}

/** Último pagamento confirmado (Mercado Pago não estornado, ou renovação manual do Master). */
export async function lastPayment(userId: string) {
  const evs = await prisma.billingEvent.findMany({ where: { userId, kind: { in: ['MP', 'MANUAL', 'MP_ESTORNO'] } }, orderBy: { createdAt: 'desc' }, take: 20 });
  const estornados = new Set(evs.filter((e) => e.kind === 'MP_ESTORNO' && e.mpPaymentId).map((e) => e.mpPaymentId!.replace(/-estorno$/, '')));
  const ev = evs.find((e) => e.kind !== 'MP_ESTORNO' && !(e.mpPaymentId && estornados.has(e.mpPaymentId)));
  return ev ? { at: ev.createdAt.toISOString(), amountCents: ev.amountCents } : null;
}

export function addMonth(from: Date): Date {
  const d = new Date(from.getTime());
  d.setMonth(d.getMonth() + 1);
  return d;
}

/**
 * Soma 1 mês a partir de max(agora, vencimento). Com `mpPaymentId`, o evento é único por pagamento:
 * um segundo aviso do mesmo pagamento não renova de novo ({ duplicated: true }).
 */
export async function renew(userId: string, opts: { source: 'MP' | 'MANUAL'; mpPaymentId?: string; amountCents?: number; actorUserId?: string }) {
  await getSubscription(userId);
  try {
    return await prisma.$transaction(async (tx) => {
      const now = new Date();
      const s = await tx.subscription.findUniqueOrThrow({ where: { userId } });
      const base = s.validUntil.getTime() > now.getTime() ? s.validUntil : now;
      const validUntil = addMonth(base);
      const updated = await tx.subscription.update({ where: { id: s.id }, data: { validUntil, cycle: 'MENSAL', source: opts.source, status: s.status === 'BLOQUEADA' ? 'BLOQUEADA' : 'ATIVA' } });
      await tx.billingEvent.create({
        data: { userId, kind: opts.source, cycle: 'MENSAL', amountCents: opts.amountCents ?? null, mpPaymentId: opts.mpPaymentId ?? null, actorUserId: opts.actorUserId ?? null, prevValidUntil: s.validUntil, newValidUntil: validUntil, createdAt: now },
      });
      return { duplicated: false as const, subscription: updated };
    });
  } catch (e: any) {
    if (opts.mpPaymentId && e?.code === 'P2002') return { duplicated: true as const, subscription: null };
    throw e;
  }
}

/**
 * Estorno/chargeback/cancelamento de um pagamento que já renovou: desfaz exatamente o tempo que ele somou.
 * Idempotente (evento único "<id>-estorno"). Se o vencimento cair no passado, a conta fica VENCIDA na hora.
 */
export async function revokePayment(mpPaymentId: string, reason: string) {
  const ev = await prisma.billingEvent.findUnique({ where: { mpPaymentId } });
  if (!ev || ev.kind !== 'MP') return { revoked: false as const, reason: 'sem_renovacao' };
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.billingEvent.create({ data: { userId: ev.userId, kind: 'MP_ESTORNO', cycle: ev.cycle, amountCents: ev.amountCents, mpPaymentId: `${mpPaymentId}-estorno`, prevValidUntil: ev.newValidUntil } });
      const s = await tx.subscription.findUniqueOrThrow({ where: { userId: ev.userId } });
      let paidMs: number;
      if (ev.newValidUntil) {
        const base = ev.prevValidUntil && ev.prevValidUntil > ev.createdAt ? ev.prevValidUntil : ev.createdAt;
        paidMs = Math.max(0, ev.newValidUntil.getTime() - base.getTime());
      } else paidMs = 30 * DAY;
      const validUntil = new Date(s.validUntil.getTime() - paidMs);
      await tx.subscription.update({ where: { id: s.id }, data: { validUntil } });
      await tx.billingEvent.update({ where: { mpPaymentId: `${mpPaymentId}-estorno` }, data: { newValidUntil: validUntil } });
      return { revoked: true as const, userId: ev.userId, reason };
    });
  } catch (e: any) {
    if (e?.code === 'P2002') return { revoked: false as const, reason: 'ja_estornado' };
    throw e;
  }
}

export async function setBlocked(userId: string, blocked: boolean, actorUserId?: string) {
  const s = await getSubscription(userId);
  const status = blocked ? 'BLOQUEADA' : s.source === 'TRIAL' ? 'TRIAL' : 'ATIVA';
  await prisma.subscription.update({ where: { id: s.id }, data: { status } });
  await prisma.billingEvent.create({ data: { userId, kind: blocked ? 'BLOCK' : 'UNBLOCK', actorUserId: actorUserId ?? null } });
}

/** Master: soma N dias a partir de max(agora, vencimento). Mantém teste/bloqueio como estão. */
export async function extendDays(userId: string, days: number, actorUserId?: string) {
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new SettingsError('Informe de 1 a 3650 dias.');
  const s = await getSubscription(userId);
  const now = new Date();
  const base = s.validUntil.getTime() > now.getTime() ? s.validUntil : now;
  const validUntil = new Date(base.getTime() + days * DAY);
  const updated = await prisma.subscription.update({ where: { id: s.id }, data: { validUntil } });
  await prisma.billingEvent.create({ data: { userId, kind: 'EXTEND', actorUserId: actorUserId ?? null, prevValidUntil: s.validUntil, newValidUntil: validUntil } });
  return { prev: s.validUntil, subscription: updated };
}

/** Master: reativa o teste grátis por N dias a partir de agora (padrão: dias de teste da configuração). Bloqueio continua. */
export async function resetTrial(userId: string, days?: number, actorUserId?: string) {
  const n = days ?? Math.max(1, (await getSettings()).trialDays);
  if (!Number.isInteger(n) || n < 1 || n > 365) throw new SettingsError('Dias de teste inválidos (1 a 365).');
  const s = await getSubscription(userId);
  const validUntil = new Date(Date.now() + n * DAY);
  const updated = await prisma.subscription.update({ where: { id: s.id }, data: { validUntil, source: 'TRIAL', status: s.status === 'BLOQUEADA' ? 'BLOQUEADA' : 'TRIAL' } });
  await prisma.billingEvent.create({ data: { userId, kind: 'TRIAL_RESET', actorUserId: actorUserId ?? null, prevValidUntil: s.validUntil, newValidUntil: validUntil } });
  return { prev: s.validUntil, days: n, subscription: updated };
}
