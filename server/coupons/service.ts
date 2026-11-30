import { prisma } from '../db.js';
import { getSettings, MIN_PRICE_CENTS } from '../billing/service.js';

/**
 * Cupons de desconto (modelo do MCKBOT, adaptado ao plano único mensal do Kofre).
 *  - código MAIÚSCULO (A-Z, 0-9, "-" e "_", 3 a 30 caracteres) e único;
 *  - PERCENT (1 a 99 %) ou FIXED (centavos);
 *  - o valor final nunca fica abaixo de MIN_PRICE_CENTS (o Mercado Pago não cobra quase zero);
 *  - o preço com desconto é SEMPRE calculado no servidor; o uso só conta com pagamento aprovado.
 */
export const COUPON_TYPES = ['PERCENT', 'FIXED'] as const;
export const CODE_RE = /^[A-Z0-9_-]{3,30}$/;
export const normalizeCode = (code: unknown) => String(code ?? '').trim().toUpperCase().replace(/\s+/g, '');

export interface Quote { originalCents: number; discountCents: number; finalCents: number }
export function quote(c: { type: string; value: number }, priceCents: number): Quote | null {
  const d = c.type === 'PERCENT' ? Math.round((priceCents * c.value) / 100) : c.type === 'FIXED' ? c.value : 0;
  if (d <= 0 || priceCents - d < MIN_PRICE_CENTS) return null;
  return { originalCents: priceCents, discountCents: d, finalCents: priceCents - d };
}

export type CouponProblem = 'inexistente' | 'inativo' | 'expirado' | 'esgotado' | 'valor' | 'primeiro';
export const PROBLEM_TEXT: Record<CouponProblem, string> = {
  inexistente: 'Cupom não encontrado. Confira o código.',
  inativo: 'Este cupom não está ativo.',
  expirado: 'Este cupom expirou.',
  esgotado: 'Este cupom atingiu o limite de usos.',
  valor: 'O desconto deste cupom é maior que o valor da mensalidade.',
  primeiro: 'Este cupom vale só para o primeiro pagamento.',
};
export class CouponError extends Error { constructor(public problem: CouponProblem) { super(PROBLEM_TEXT[problem]); } }

export const confirmedUses = (couponId: string) => prisma.couponRedemption.count({ where: { couponId, status: 'CONFIRMADO' } });

/** A pessoa já teve pagamento do Mercado Pago aprovado e não estornado? */
export async function userHasPaid(userId: string) {
  const [paid, reverted] = await Promise.all([
    prisma.billingEvent.count({ where: { userId, kind: 'MP' } }),
    prisma.billingEvent.count({ where: { userId, kind: 'MP_ESTORNO' } }),
  ]);
  return paid - reverted > 0;
}

/** Valida o cupom para esta pessoa e devolve o preço final (calculado aqui, nunca no app). Lança CouponError. */
export async function priceWithCoupon(code: unknown, userId: string, now = new Date()) {
  const norm = normalizeCode(code);
  if (!CODE_RE.test(norm)) throw new CouponError('inexistente');
  const c = await prisma.coupon.findUnique({ where: { code: norm } });
  if (!c) throw new CouponError('inexistente');
  if (!c.active) throw new CouponError('inativo');
  if (c.validUntil && c.validUntil.getTime() < now.getTime()) throw new CouponError('expirado');
  if (c.maxUses != null && (await confirmedUses(c.id)) >= c.maxUses) throw new CouponError('esgotado');
  if (c.firstPaymentOnly && (await userHasPaid(userId))) throw new CouponError('primeiro');
  const { priceCents } = await getSettings();
  const q = quote(c, priceCents);
  if (!q) throw new CouponError('valor');
  return { coupon: c, quote: q };
}

/** Pagamento aprovado com cupom: registra o uso (idempotente pelo payment id). */
export async function redeemCoupon(o: { code: string; userId: string; mpPaymentId: string; finalCents: number }) {
  const c = await prisma.coupon.findUnique({ where: { code: o.code } });
  if (!c) return;
  const { priceCents } = await getSettings();
  const original = Math.max(priceCents, o.finalCents);
  try {
    await prisma.couponRedemption.create({ data: { couponId: c.id, userId: o.userId, mpPaymentId: o.mpPaymentId, originalCents: original, discountCents: original - o.finalCents, finalCents: o.finalCents } });
  } catch (e: any) {
    if (e?.code !== 'P2002') throw e;
  }
}

/** Estorno: o uso deixa de contar no limite do cupom. */
export async function revertRedemption(mpPaymentId: string) {
  await prisma.couponRedemption.updateMany({ where: { mpPaymentId }, data: { status: 'ESTORNADO' } });
}
