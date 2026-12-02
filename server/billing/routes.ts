import express, { Router, type Request, type Response, type NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { env } from '../config.js';
import { ah, badRequest, HttpError } from '../lib/http.js';
import { publicUrl, paymentApprovedMail, sendMailLater } from '../lib/mailer.js';
import { requireAuth } from '../auth/session.js';
import { getSettings, isActive, renew, revokePayment, sharedOwnerOf, subscriptionView, MIN_PRICE_CENTS } from './service.js';
import { audit } from '../lib/audit.js';
import { CouponError, priceWithCoupon, redeemCoupon, revertRedemption } from '../coupons/service.js';
import { billingConfigured, createPreference, getPayment, MpError, mpFriendly, parseReference, verifySignature, type MpPayment } from './mercadopago.js';

export type ProcessResult = { ok: boolean; renewed: boolean; duplicated?: boolean; revoked?: boolean; reason?: string; userId?: string };

/**
 * Confirma um pagamento SEMPRE consultando a API do Mercado Pago (nunca confia no corpo do aviso).
 * Renova só se: status approved, referência "kofre|…" válida, usuário existe, valor pago ≥ preço da referência, em BRL.
 * Idempotente por payment id (aviso repetido não soma de novo). refunded/charged_back/cancelled desfazem o ciclo.
 */
export async function processPayment(paymentId: string, expectedUserId?: string): Promise<ProcessResult> {
  const pay = await getPayment(paymentId);
  const ref = parseReference(pay.external_reference);
  if (!ref) return { ok: false, renewed: false, reason: 'referencia_invalida' };
  if (expectedUserId && ref.userId !== expectedUserId) return { ok: false, renewed: false, reason: 'outro_usuario' };
  await recordMpPayment(pay, ref.userId, ref.couponCode ?? null);
  if (['refunded', 'charged_back', 'cancelled'].includes(pay.status)) {
    const rv = await revokePayment(String(pay.id), pay.status);
    if (rv.revoked) {
      await revertRedemption(String(pay.id));
      await audit('payment.refunded', { actorUserId: null, userId: ref.userId, meta: { mpPaymentId: String(pay.id), status: pay.status } });
    }
    return { ok: true, renewed: false, revoked: rv.revoked, reason: `status_${pay.status}`, userId: ref.userId };
  }
  if (pay.status !== 'approved') return { ok: true, renewed: false, reason: `status_${pay.status || 'desconhecido'}`, userId: ref.userId };
  const user = await prisma.user.findUnique({ where: { id: ref.userId } });
  if (!user) return { ok: false, renewed: false, reason: 'usuario_inexistente' };
  const paidCents = Math.round(pay.transaction_amount * 100);
  const expected = Math.max(MIN_PRICE_CENTS, ref.priceCents);
  if (paidCents < expected || (pay.currency_id && pay.currency_id !== 'BRL')) {
    console.warn(`[billing] pagamento ${pay.id} com valor divergente (pago ${paidCents}, esperado ${expected})`);
    return { ok: false, renewed: false, reason: 'valor_divergente', userId: ref.userId };
  }
  const r = await renew(ref.userId, { source: 'MP', mpPaymentId: String(pay.id), amountCents: paidCents });
  if (!r.duplicated && r.subscription) {
    if (ref.couponCode) await redeemCoupon({ code: ref.couponCode, userId: ref.userId, mpPaymentId: String(pay.id), finalCents: paidCents });
    await audit('payment.approved', { actorUserId: null, userId: ref.userId, meta: { mpPaymentId: String(pay.id), amountCents: paidCents, coupon: ref.couponCode ?? null, validUntil: r.subscription.validUntil.toISOString() } });
  }
  if (!r.duplicated && r.subscription) sendMailLater(paymentApprovedMail({ to: user.email, name: user.name, amountCents: paidCents, validUntil: r.subscription.validUntil }));
  return { ok: true, renewed: !r.duplicated, duplicated: r.duplicated, userId: ref.userId };
}

/** Guarda o pagamento (status e valor) para a lista do Painel Master. Nunca derruba a confirmação. */
async function recordMpPayment(pay: MpPayment, userId: string, couponCode: string | null) {
  const amountCents = Math.round((Number(pay.transaction_amount) || 0) * 100);
  try {
    await prisma.mpPayment.upsert({
      where: { id: String(pay.id) },
      create: { id: String(pay.id), userId, status: pay.status || 'desconhecido', amountCents, couponCode },
      update: { status: pay.status || 'desconhecido', amountCents },
    });
  } catch (e: any) {
    if (e?.code !== 'P2002') console.error('[billing] falha ao registrar pagamento', e?.code ?? e);
  }
}

// ---------- Rotas autenticadas (/api/billing) ----------
export const billingRouter = Router();

billingRouter.get('/status', requireAuth, ah(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ subscription: await subscriptionView(req.auth!.userId, req.auth!.isSuperAdmin), configured: billingConfigured() });
}));

billingRouter.post('/checkout', requireAuth, ah(async (req, res) => {
  if (req.auth!.isSuperAdmin) throw badRequest('Conta Master: o acesso é livre, não há o que pagar.');
  const owner = await sharedOwnerOf(req.auth!.userId);
  if (owner) throw badRequest(`Seu acesso é pela assinatura de ${owner.name}. Quem paga a mensalidade é quem te convidou.`);
  if (!billingConfigured()) throw new HttpError(503, 'Pagamento online ainda não configurado. Fale com o suporte.');
  const body = z.object({ coupon: z.string().trim().max(40).optional().nullable() }).parse(req.body ?? {});
  let { priceCents } = await getSettings();
  let couponCode: string | null = null;
  let discountCents = 0;
  if (body.coupon) {
    const r = await couponOr400(body.coupon, req.auth!.userId);
    priceCents = r.quote.finalCents; couponCode = r.coupon.code; discountCents = r.quote.discountCents;
  }
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.userId } });
  try {
    const pref = await createPreference({ userId: user.id, priceCents, title: 'Minha Caixa Kofre — assinatura mensal', baseUrl: publicUrl(req), payerEmail: user.email, couponCode });
    res.json({ init_point: pref.init_point, preferenceId: pref.id, amountCents: priceCents, coupon: couponCode, discountCents });
  } catch (e) {
    if (e instanceof MpError) throw new HttpError(502, mpFriendly(e, 'iniciar o pagamento'));
    throw e;
  }
}));

async function couponOr400(code: string, userId: string) {
  try { return await priceWithCoupon(code, userId); } catch (e) {
    if (e instanceof CouponError) throw new HttpError(400, e.message, { code: 'COUPON_INVALID', problem: e.problem });
    throw e;
  }
}

/** Confere um cupom antes do pagamento: devolve o preço original, o desconto e o valor final. */
billingRouter.post('/coupon', requireAuth, ah(async (req, res) => {
  if (req.auth!.isSuperAdmin) throw badRequest('Conta Master: o acesso é livre, não há o que pagar.');
  const { code } = z.object({ code: z.string().trim().min(1, 'Informe o cupom.').max(40) }).parse(req.body);
  const r = await couponOr400(code, req.auth!.userId);
  res.json({ code: r.coupon.code, ...r.quote });
}));

/** Retorno do Checkout Pro (?payment_id=…): confere na API do MP e ativa na hora, sem esperar o webhook. */
billingRouter.post('/confirm', requireAuth, ah(async (req, res) => {
  const { paymentId } = z.object({ paymentId: z.union([z.string(), z.number()]).transform(String) }).parse(req.body);
  if (!/^\d{1,30}$/.test(paymentId)) throw badRequest('paymentId inválido');
  if (!billingConfigured()) throw new HttpError(503, 'Pagamento online ainda não configurado');
  let r: ProcessResult;
  try { r = await processPayment(paymentId, req.auth!.userId); } catch (e) {
    if (e instanceof MpError) throw e.status === 404 ? new HttpError(404, 'Pagamento não encontrado') : new HttpError(502, mpFriendly(e, 'consultar o pagamento'));
    throw e;
  }
  res.json({ ...r, subscription: await subscriptionView(req.auth!.userId, req.auth!.isSuperAdmin) });
}));

/**
 * Guarda para rotas de dados do app (futuras): assinatura vencida/bloqueada responde 402.
 * Master nunca é bloqueado. Nesta versão os dados ficam no aparelho, então o bloqueio de uso é feito no app
 * (com o status vindo de /api/auth/me) e esta guarda protege /api/app/*.
 */
export function requireActiveSubscription(req: Request, res: Response, next: NextFunction) {
  if (!req.auth) return next(new HttpError(401, 'Faça login para continuar.'));
  isActive(req.auth.userId, req.auth.isSuperAdmin)
    .then((ok) => (ok ? next() : res.status(402).json({ error: 'Assinatura vencida ou bloqueada. Pague a mensalidade para continuar.', code: 'PAYMENT_REQUIRED' })))
    .catch(next);
}

// ---------- Webhook público (montado antes da sessão/CSRF) ----------
export const billingWebhookRouter = Router();
billingWebhookRouter.use(express.json({ limit: '100kb' }));
billingWebhookRouter.post('/', ah(async (req, res) => {
  const q = req.query as Record<string, unknown>;
  const body = (req.body ?? {}) as any;
  const type = String(body.type ?? body.topic ?? q.type ?? q.topic ?? '');
  const dataId = String(q['data.id'] ?? body?.data?.id ?? q.id ?? '') || null;
  const secret = env('MP_WEBHOOK_SECRET');
  if (secret) {
    const ok = verifySignature({ secret, xSignature: req.get('x-signature'), xRequestId: req.get('x-request-id'), dataId });
    if (!ok) return res.status(401).json({ error: 'Assinatura inválida' });
  }
  if (type && type !== 'payment') return res.status(200).json({ ok: true, ignored: true });
  if (!dataId || !/^\d{1,30}$/.test(dataId) || !billingConfigured()) return res.status(200).json({ ok: true, ignored: true });
  try {
    const r = await processPayment(dataId);
    return res.status(200).json({ ok: true, renewed: r.renewed, duplicated: !!r.duplicated, revoked: !!r.revoked, reason: r.reason });
  } catch (e) {
    if (e instanceof MpError && e.status === 404) return res.status(200).json({ ok: true, ignored: true });
    if (e instanceof MpError && e.isClientError) {
      console.error(`[billing] webhook payment=${dataId} ignorado: MP status=${e.status}`);
      return res.status(200).json({ ok: false, ignored: true, reason: `mp_${e.status}` });
    }
    console.error('[billing] webhook falha temporária', e instanceof MpError ? `status=${e.status}` : e);
    return res.status(500).json({ error: 'Falha temporária' }); // 5xx: o Mercado Pago tenta de novo
  }
}));
