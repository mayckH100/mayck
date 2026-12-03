import { Router } from 'express';
import { z } from 'zod';
import { randomInt } from 'node:crypto';
import { prisma } from '../db.js';
import { ah, badRequest, HttpError } from '../lib/http.js';
import { requireAuth } from '../auth/session.js';
import { requireActiveSubscription } from '../billing/routes.js';
import { normalizeCelular, maskCelular, onlyDigits } from '../lib/celular.js';
import { safeEqual, sha256 } from '../lib/crypto.js';
import { sendWhatsAppCode } from '../lib/phone.js';
import { waConfigured } from '../lib/whatsapp.js';
import { qrManager } from '../whatsapp/manager.js';
import { clearOptOut, isOptedOut } from '../whatsapp/optout.js';
import { createOptInToken, optInLink } from '../whatsapp/optin.js';
import { isProd } from '../config.js';
import { parseLimits, processUser } from './service.js';

/**
 * Perfil → Alertas (como a tela de Alertas do MCKBOT):
 *  - conectar o WhatsApp: número confirmado por código + opt-in explícito (pode desconectar quando quiser);
 *  - canais (e-mail e WhatsApp) e quais avisos receber;
 *  - limite mensal de gastos (geral e por categoria);
 *  - consentimento para sincronizar o MÍNIMO: descrição, valor, vencimento e status de contas e parcelas,
 *    mais o limite e o total gasto no mês. Retirar o consentimento apaga tudo o que foi sincronizado.
 */
export const alertasRouter = Router();
alertasRouter.use(requireAuth);

const CODE_TTL_MS = 15 * 60_000;
const COOLDOWN_MS = 60_000;
const MAX_ATTEMPTS = 5;
const MAX_ITEMS = 5000;

async function settingsOf(userId: string) {
  return (await prisma.alertSettings.findUnique({ where: { userId } })) ?? prisma.alertSettings.create({ data: { userId } });
}

async function view(userId: string) {
  const s = await settingsOf(userId);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { celular: true, phoneVerifiedAt: true } });
  const logs = await prisma.alertLog.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 10 });
  return {
    channels: { email: s.channelEmail, whatsapp: s.channelWhatsapp },
    alerts: { due: s.alertDue, dueDaysBefore: s.dueDaysBefore, dueOnDay: s.dueOnDay, newBill: s.alertNewBill, limit: s.alertLimit },
    limits: { monthlyCents: s.monthlyLimitCents, byCategory: parseLimits(s.categoryLimitsJson) },
    sync: { consent: !!s.syncConsentAt, consentAt: s.syncConsentAt?.toISOString() ?? null, lastSyncAt: s.lastSyncAt?.toISOString() ?? null },
    spent: { month: s.spentMonth, cents: s.spentCents, byCategory: parseLimits(s.spentByCategoryJson) },
    whatsapp: {
      available: qrManager.usable() || waConfigured() || !isProd(),
      phone: maskCelular(s.waPhone), connected: !!(s.waPhone && s.waVerifiedAt && s.waOptInAt), optInAt: s.waOptInAt?.toISOString() ?? null,
      pendingPhone: s.waCodeExpiresAt && s.waCodeExpiresAt > new Date() ? maskCelular(s.waPendingPhone) : null,
      signupPhone: user.phoneVerifiedAt ? maskCelular(user.celular) : null,
      /** 2.6.0: dá para permitir mandando uma mensagem para o número do Kofre (WhatsApp por QR conectado). */
      permitAvailable: qrManager.usable() && !!qrManager.phone,
    },
    recent: logs.map((l) => ({ type: l.type, at: l.createdAt.toISOString(), status: l.status, channels: l.channels })),
  };
}

alertasRouter.get('/', ah(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(await view(req.auth!.userId));
}));

const cents = z.number().int().min(0).max(1_000_000_00);
alertasRouter.put('/config', ah(async (req, res) => {
  const body = z.object({
    channels: z.object({ email: z.boolean(), whatsapp: z.boolean() }).partial().optional(),
    alerts: z.object({ due: z.boolean(), dueDaysBefore: z.number().int().min(1, 'Dias antes: de 1 a 30').max(30, 'Dias antes: de 1 a 30'), dueOnDay: z.boolean(), newBill: z.boolean(), limit: z.boolean() }).partial().optional(),
    limits: z.object({ monthlyCents: cents.nullable(), byCategory: z.record(z.string().trim().min(1).max(40), cents) }).partial().optional(),
  }).parse(req.body);
  const s = await settingsOf(req.auth!.userId);
  if (body.channels?.whatsapp && !(s.waPhone && s.waVerifiedAt && s.waOptInAt)) throw badRequest('Conecte e confirme o seu WhatsApp antes de ligar este canal.');
  const byCat = body.limits?.byCategory ? Object.fromEntries(Object.entries(body.limits.byCategory).filter(([, v]) => v > 0)) : undefined;
  await prisma.alertSettings.update({
    where: { userId: req.auth!.userId },
    data: {
      ...(body.channels?.email !== undefined ? { channelEmail: body.channels.email } : {}),
      ...(body.channels?.whatsapp !== undefined ? { channelWhatsapp: body.channels.whatsapp } : {}),
      ...(body.alerts?.due !== undefined ? { alertDue: body.alerts.due } : {}),
      ...(body.alerts?.dueDaysBefore !== undefined ? { dueDaysBefore: body.alerts.dueDaysBefore } : {}),
      ...(body.alerts?.dueOnDay !== undefined ? { dueOnDay: body.alerts.dueOnDay } : {}),
      ...(body.alerts?.newBill !== undefined ? { alertNewBill: body.alerts.newBill } : {}),
      ...(body.alerts?.limit !== undefined ? { alertLimit: body.alerts.limit } : {}),
      ...(body.limits && 'monthlyCents' in body.limits ? { monthlyLimitCents: body.limits.monthlyCents || null } : {}),
      ...(byCat ? { categoryLimitsJson: JSON.stringify(byCat) } : {}),
    },
  });
  res.json(await view(req.auth!.userId));
}));

/** Consentimento da sincronização mínima. false = para de sincronizar e APAGA a cópia do servidor. */
alertasRouter.post('/consentimento', ah(async (req, res) => {
  const { aceito } = z.object({ aceito: z.boolean() }).parse(req.body);
  const userId = req.auth!.userId;
  await settingsOf(userId);
  if (aceito) {
    await prisma.alertSettings.update({ where: { userId }, data: { syncConsentAt: new Date() } });
  } else {
    await prisma.$transaction([
      prisma.syncedInstallment.deleteMany({ where: { userId } }),
      prisma.syncedBill.deleteMany({ where: { userId } }),
      prisma.alertSettings.update({ where: { userId }, data: { syncConsentAt: null, lastSyncAt: null, spentMonth: null, spentCents: 0, spentByCategoryJson: '{}' } }),
    ]);
  }
  res.json(await view(userId));
}));

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida');
const syncSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  spentCents: cents,
  spentByCategory: z.record(z.string().max(40), cents).default({}),
  bills: z.array(z.object({
    localId: z.string().min(1).max(40), description: z.string().trim().min(1).max(120), totalCents: cents,
    hasBoleto: z.boolean().default(false), category: z.string().max(40).nullish(), createdAt: z.number().int().positive(),
  }).strict()).max(MAX_ITEMS),
  installments: z.array(z.object({
    localId: z.string().min(1).max(40), billLocalId: z.string().min(1).max(40), description: z.string().trim().min(1).max(140),
    amountCents: cents, dueDate: isoDate, paid: z.boolean(), category: z.string().max(40).nullish(),
  }).strict()).max(MAX_ITEMS * 4),
}).strict(); // nada além do mínimo combinado (sem boleto/linha digitável, banco, comprovantes ou rendas)

/** Substitui a cópia mínima do usuário pelo estado atual do aparelho. Exige consentimento e assinatura ativa. */
alertasRouter.put('/sync', requireActiveSubscription, ah(async (req, res) => {
  const userId = req.auth!.userId;
  const s = await settingsOf(userId);
  if (!s.syncConsentAt) throw new HttpError(409, 'Autorize a sincronização dos dados mínimos para usar os alertas.', { code: 'SEM_CONSENTIMENTO' });
  const body = syncSchema.parse(req.body);
  const existing = new Map((await prisma.syncedBill.findMany({ where: { userId }, select: { localId: true, firstSeenAt: true } })).map((b) => [b.localId, b.firstSeenAt]));
  const now = new Date();
  await prisma.$transaction([
    prisma.syncedInstallment.deleteMany({ where: { userId } }),
    prisma.syncedBill.deleteMany({ where: { userId } }),
    prisma.syncedBill.createMany({ data: body.bills.map((b) => ({ userId, localId: b.localId, description: b.description, totalCents: b.totalCents, hasBoleto: b.hasBoleto, category: b.category ?? null, createdLocalAt: new Date(b.createdAt), firstSeenAt: existing.get(b.localId) ?? now })) }),
    prisma.syncedInstallment.createMany({ data: body.installments.map((i) => ({ userId, localId: i.localId, billLocalId: i.billLocalId, description: i.description, amountCents: i.amountCents, dueDate: i.dueDate, paid: i.paid, category: i.category ?? null })) }),
    prisma.alertSettings.update({ where: { userId }, data: { lastSyncAt: now, spentMonth: body.month, spentCents: body.spentCents, spentByCategoryJson: JSON.stringify(body.spentByCategory) } }),
  ]);
  // Boleto novo e limite avisam logo (fora do horário de silêncio); o resto fica com o agendador.
  const sent = await processUser(userId, now).catch((e) => { console.error('[alertas] após sync', (e as Error).message); return null; });
  res.json({ ok: true, lastSyncAt: now.toISOString(), alertas: sent });
}));

// ---------- Conectar o WhatsApp (código + opt-in) ----------
alertasRouter.post('/whatsapp/iniciar', ah(async (req, res) => {
  const body = z.object({ celular: z.string().max(30), optIn: z.literal(true, { errorMap: () => ({ message: 'Para conectar, aceite receber avisos do Kofre no WhatsApp.' }) }) }).parse(req.body);
  const phone = normalizeCelular(body.celular);
  if (!phone) throw badRequest('Celular inválido. Informe DDD + número, ex.: (11) 91234-5678.');
  const s = await settingsOf(req.auth!.userId);
  const wait = s.waLastSentAt ? Math.ceil((s.waLastSentAt.getTime() + COOLDOWN_MS - Date.now()) / 1000) : 0;
  if (wait > 0) throw new HttpError(429, `Aguarde ${wait} segundo${wait === 1 ? '' : 's'} para pedir outro código.`, { code: 'RESEND_COOLDOWN', retryInSec: wait });
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await prisma.alertSettings.update({
    where: { userId: req.auth!.userId },
    data: { waPendingPhone: phone, waCodeHash: sha256(`wa:${s.id}:${phone}:${code}`), waCodeExpiresAt: new Date(Date.now() + CODE_TTL_MS), waAttempts: 0, waLastSentAt: new Date() },
  });
  if (!(await sendWhatsAppCode(phone, code))) throw new HttpError(503, 'Não foi possível enviar o código pelo WhatsApp agora. Tente de novo em alguns minutos.');
  res.json({ ok: true, phone: maskCelular(phone), message: 'Enviamos um código de 6 dígitos para o seu WhatsApp.', resendInSec: COOLDOWN_MS / 1000 });
}));

alertasRouter.post('/whatsapp/confirmar', ah(async (req, res) => {
  const { code } = z.object({ code: z.string().max(20) }).parse(req.body);
  const s = await settingsOf(req.auth!.userId);
  if (!s.waPendingPhone || !s.waCodeHash || !s.waCodeExpiresAt) throw badRequest('Peça um código primeiro.');
  if (s.waAttempts >= MAX_ATTEMPTS) throw new HttpError(429, 'Muitas tentativas com código errado. Peça um novo código.', { code: 'CODE_LOCKED' });
  if (s.waCodeExpiresAt < new Date()) throw badRequest('O código expirou. Peça um novo código.');
  const d = onlyDigits(code);
  if (!(d.length === 6 && safeEqual(sha256(`wa:${s.id}:${s.waPendingPhone}:${d}`), s.waCodeHash))) {
    await prisma.alertSettings.update({ where: { id: s.id }, data: { waAttempts: { increment: 1 } } });
    const left = MAX_ATTEMPTS - s.waAttempts - 1;
    throw new HttpError(left <= 0 ? 429 : 400, left <= 0 ? 'Muitas tentativas com código errado. Peça um novo código.' : `Código incorreto. Você ainda tem ${left} tentativa${left === 1 ? '' : 's'}.`);
  }
  const now = new Date();
  await clearOptOut(s.waPendingPhone); // conectou de novo = voltou a aceitar (desfaz um SAIR antigo)
  await prisma.alertSettings.update({ where: { id: s.id }, data: { waPhone: s.waPendingPhone, waVerifiedAt: now, waOptInAt: now, channelWhatsapp: true, waPendingPhone: null, waCodeHash: null, waCodeExpiresAt: null, waAttempts: 0 } });
  res.json(await view(req.auth!.userId));
}));

/** Usa o celular já confirmado por WhatsApp/SMS no cadastro (só falta o opt-in). */
alertasRouter.post('/whatsapp/usar-cadastro', ah(async (req, res) => {
  z.object({ optIn: z.literal(true, { errorMap: () => ({ message: 'Para conectar, aceite receber avisos do Kofre no WhatsApp.' }) }) }).parse(req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.userId } });
  if (!user.celular || !user.phoneVerifiedAt) throw badRequest('O celular do cadastro ainda não foi confirmado. Informe o número para receber um código.');
  await settingsOf(user.id);
  const now = new Date();
  await clearOptOut(user.celular);
  await prisma.alertSettings.update({ where: { userId: user.id }, data: { waPhone: user.celular, waVerifiedAt: user.phoneVerifiedAt, waOptInAt: now, channelWhatsapp: true } });
  res.json(await view(user.id));
}));

alertasRouter.delete('/whatsapp', ah(async (req, res) => {
  await settingsOf(req.auth!.userId);
  await prisma.alertSettings.update({ where: { userId: req.auth!.userId }, data: { waPhone: null, waVerifiedAt: null, waOptInAt: null, channelWhatsapp: false, waPendingPhone: null, waCodeHash: null, waCodeExpiresAt: null } });
  res.json(await view(req.auth!.userId));
}));

// ---------- 2.6.0: permissão pelo WhatsApp (o cliente manda a mensagem com o código) ----------
const PROMPT_SNOOZE_MS = 7 * 86400_000;
const isConnected = (s: { waPhone: string | null; waVerifiedAt: Date | null; waOptInAt: Date | null }) => !!(s.waPhone && s.waVerifiedAt && s.waOptInAt);

/** Gera o código e o link wa.me com a mensagem pronta. 409 se o WhatsApp do Kofre não estiver disponível. */
alertasRouter.post('/whatsapp/permitir', ah(async (req, res) => {
  if (!qrManager.usable() || !qrManager.phone) throw new HttpError(409, 'O WhatsApp do Kofre não está disponível agora. Tente mais tarde ou use os avisos por e-mail.', { code: 'WA_INDISPONIVEL' });
  const userId = req.auth!.userId;
  await settingsOf(userId);
  const t = await createOptInToken(userId);
  res.json({ code: t.code, link: optInLink(qrManager.phone, t.code), expiresAt: t.expiresAt.toISOString() });
}));

/** Convite do pop-up: aparece para quem ainda não permitiu, não respondeu SAIR e não tocou "Agora não" nos últimos 7 dias. */
alertasRouter.get('/whatsapp/convite', ah(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const userId = req.auth!.userId;
  const s = await settingsOf(userId);
  let eligible = qrManager.usable() && !!qrManager.phone && !isConnected(s)
    && !(s.waPromptDismissedAt && Date.now() - s.waPromptDismissedAt.getTime() < PROMPT_SNOOZE_MS);
  if (eligible) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { celular: true } });
    for (const p of [s.waPhone, user?.celular]) if (p && (await isOptedOut(p))) eligible = false; // respondeu SAIR: não insiste
  }
  res.json({ eligible });
}));

alertasRouter.post('/whatsapp/convite/dispensar', ah(async (req, res) => {
  await settingsOf(req.auth!.userId);
  await prisma.alertSettings.update({ where: { userId: req.auth!.userId }, data: { waPromptDismissedAt: new Date() } });
  res.json({ ok: true });
}));
