import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import { randomInt } from 'node:crypto';
import { prisma } from '../db.js';
import { ah, HttpError, badRequest } from '../lib/http.js';
import { randomToken, safeEqual, sha256 } from '../lib/crypto.js';
import { config } from '../config.js';
import { createSession, destroySession, requireAuth } from './session.js';
import { ensureSuperAdmin } from './superadmin.js';
import { normalizeCelular, maskCelular, onlyDigits } from '../lib/celular.js';
import { isPlaceholderEmail, sendMailLater, signupCodeMail, accountExistsMail, welcomeMail, resetMail, passwordChangedMail, appLink } from '../lib/mailer.js';
import { phoneChannelLabel, phoneProvider, phoneVerificationEnabled, sendPhoneCode } from '../lib/phone.js';
import { getSettings, startTrial, subscriptionView } from '../billing/service.js';
import { audit } from '../lib/audit.js';

/**
 * Autenticação (fluxo do MCKBOT adaptado):
 *  cadastro (nome, e-mail, celular, senha) → código de 6 dígitos no e-mail → código de 6 dígitos no celular
 *  (WhatsApp/SMS) → conta criada já com o teste grátis. Nada utilizável existe antes dos códigos.
 *  Login por e-mail ou celular + senha; "Esqueci minha senha" com link de 1 h e uso único.
 */
export const authRouter = Router();

let dummy: string | null = null;
const dummyHash = async () => (dummy ??= await bcrypt.hash('kofre-dummy-password', 10));
const BCRYPT_ROUNDS = () => (process.env.VITEST ? 4 : 12);

const email = z.string().trim().toLowerCase().email('E-mail inválido').max(200);
const password = z.string().min(8, 'A senha precisa ter pelo menos 8 caracteres').max(200);

const limiter = (windowMs: number, limit: () => number, key?: (req: Request) => string, msg = 'Muitas tentativas. Aguarde alguns minutos e tente novamente.') =>
  rateLimit({ windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false, ...(key ? { keyGenerator: key } : {}), message: { error: msg } });
const idOf = (req: Request) => String(req.body?.identifier ?? req.body?.email ?? '').trim().toLowerCase();
const loginLimiter = limiter(15 * 60_000, () => config.loginRateLimit, (req) => `${req.ip}|${idOf(req)}`);
const ipLimiter = limiter(15 * 60_000, () => config.loginRateLimit * 5, undefined, 'Muitas tentativas deste endereço. Aguarde alguns minutos.');
const registerIpLimiter = limiter(60 * 60_000, () => config.loginRateLimit, undefined, 'Muitos cadastros deste endereço. Tente novamente mais tarde.');
const signupEmailLimiter = limiter(60 * 60_000, () => config.signupRateLimit, (req) => `signup|${idOf(req)}`, 'Muitos pedidos de cadastro para este e-mail. Aguarde um pouco.');
const forgotLimiter = limiter(15 * 60_000, () => config.forgotRateLimit, (req) => `forgot|${req.ip}|${idOf(req)}`, 'Muitos pedidos de redefinição. Aguarde alguns minutos.');

export async function meResponse(userId: string, csrfToken: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const membership = await prisma.householdMember.findUnique({ where: { userId }, select: { role: true, householdId: true, household: { select: { ownerId: true } } } });
  const owner = membership && membership.role === 'membro' ? await prisma.user.findUnique({ where: { id: membership.household.ownerId }, select: { name: true } }) : null;
  return {
    household: membership ? { id: membership.householdId, role: membership.role as 'dono' | 'membro', ownerName: owner?.name ?? null } : null,
    user: { id: user.id, email: isPlaceholderEmail(user.email) ? '' : user.email, login: user.login, mustChangePassword: user.mustChangePassword, name: user.name, celular: maskCelular(user.celular), isSuperAdmin: user.isSuperAdmin, emailVerified: !!user.emailVerifiedAt, phoneVerified: !!user.phoneVerifiedAt, renewalReminders: user.renewalReminders, avatarUrl: user.avatarUpdatedAt ? `/api/perfil/foto?v=${user.avatarUpdatedAt.getTime()}` : null },
    subscription: await subscriptionView(user.id, user.isSuperAdmin),
    offlineGraceHours: config.offlineGraceHours,
    csrfToken,
  };
}

// ---------- Cadastro com confirmação por código ----------
const CODE_TTL_MS = 15 * 60_000;
const MAX_ATTEMPTS = 5;
const RESEND_COOLDOWN_MS = 60_000;
const MAX_SENDS = 5;
const PENDING_TTL_MS = 24 * 3600_000;
const EMAIL_SENT_MSG = 'Enviamos um código de 6 dígitos para o seu e-mail. Digite-o para continuar (confira também o spam).';
const DUP_MSG = 'Já existe uma conta com este e-mail ou celular. Entre ou recupere a senha.';
const PENDING_GONE = 'Este cadastro expirou ou não foi encontrado. Preencha o cadastro de novo.';
const LOCKED = 'Muitas tentativas com código errado. Peça um novo código.';

const codeHash = (pendingId: string, kind: 'email' | 'phone', code: string) => sha256(`signup:${kind}:${pendingId}:${code}`);
const newCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
const phoneSentMsg = () => `Enviamos um código de 6 dígitos por ${phoneChannelLabel()} para o seu celular. Digite-o para concluir o cadastro.`;

authRouter.post('/register', registerIpLimiter, signupEmailLimiter, ah(async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(2, 'Informe seu nome').max(100),
    email, password,
    celular: z.string().max(30),
  }).parse(req.body);
  const celular = normalizeCelular(body.celular);
  if (!celular) throw badRequest(body.celular ? 'Celular inválido. Informe DDD + número, ex.: (11) 91234-5678.' : 'Informe o seu celular com DDD.');
  // Mesmo trabalho com ou sem conta existente: tempo de resposta uniforme (não revela quais e-mails têm conta).
  const passwordHash = await bcrypt.hash(body.password, BCRYPT_ROUNDS());
  const existing = await prisma.user.findUnique({ where: { email: body.email }, select: { id: true, name: true } });
  await prisma.pendingSignup.deleteMany({ where: { OR: [{ email: body.email }, { createdAt: { lt: new Date(Date.now() - PENDING_TTL_MS) } }] } });
  const signupToken = randomToken(32);
  const code = newCode();
  const pending = await prisma.pendingSignup.create({
    data: { tokenHash: sha256(signupToken), email: body.email, name: body.name, passwordHash, celular, codeHash: 'x', existingUser: !!existing, expiresAt: new Date(Date.now() + CODE_TTL_MS), ip: req.ip ?? null },
  });
  // Conta existente: o hash nunca bate com nenhum código (o dono recebe o aviso "você já tem conta").
  await prisma.pendingSignup.update({ where: { id: pending.id }, data: { codeHash: existing ? sha256(randomToken()) : codeHash(pending.id, 'email', code) } });
  if (existing) sendMailLater(accountExistsMail({ to: body.email, name: existing.name }));
  else sendMailLater(signupCodeMail({ to: body.email, name: body.name, code, minutes: CODE_TTL_MS / 60_000 }));
  res.status(202).json({ pending: true, step: 'email', signupToken, email: body.email, message: EMAIL_SENT_MSG, expiresInSec: CODE_TTL_MS / 1000, resendInSec: RESEND_COOLDOWN_MS / 1000 });
}));

const findPending = async (signupToken: string) => {
  const p = await prisma.pendingSignup.findUnique({ where: { tokenHash: sha256(signupToken) } });
  if (!p || p.createdAt.getTime() < Date.now() - PENDING_TTL_MS) throw new HttpError(400, PENDING_GONE, { code: 'PENDING_GONE' });
  return p;
};

async function failAttempt(id: string, field: 'attempts' | 'phoneAttempts', current: number) {
  const upd = await prisma.pendingSignup.updateMany({ where: { id, [field]: { lt: MAX_ATTEMPTS } }, data: { [field]: { increment: 1 } } });
  const left = MAX_ATTEMPTS - current - 1;
  if (upd.count === 0 || left <= 0) throw new HttpError(429, LOCKED, { code: 'CODE_LOCKED' });
  throw new HttpError(400, `Código incorreto. Você ainda tem ${left} tentativa${left === 1 ? '' : 's'}.`, { code: 'CODE_INVALID', attemptsLeft: left });
}

/** Cria a conta (usuário + teste grátis) a partir do cadastro pendente já confirmado. Uso único. */
async function createAccount(req: Request, res: Response, p: { id: string; email: string; name: string; passwordHash: string; celular: string }, phoneVerified: boolean) {
  const del = await prisma.pendingSignup.deleteMany({ where: { id: p.id } });
  if (del.count !== 1) throw new HttpError(400, PENDING_GONE, { code: 'PENDING_GONE' });
  const dup = await prisma.user.findFirst({ where: { OR: [{ email: p.email }, { celular: p.celular }] }, select: { id: true } });
  if (dup) throw new HttpError(409, DUP_MSG, { code: 'DUPLICATE' });
  let user;
  try {
    user = await prisma.user.create({ data: { email: p.email, name: p.name, passwordHash: p.passwordHash, celular: p.celular, emailVerifiedAt: new Date(), phoneVerifiedAt: phoneVerified ? new Date() : null, lastSeenAt: new Date() } });
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') throw new HttpError(409, DUP_MSG, { code: 'DUPLICATE' });
    throw e;
  }
  await ensureSuperAdmin(user);
  await startTrial(user.id);
  await audit('user.signup', { req, actorUserId: user.id, userId: user.id, meta: { phoneVerified } });
  const csrf = await createSession(res, req, user.id);
  const { trialDays } = await getSettings();
  sendMailLater(welcomeMail({ to: user.email, name: user.name, trialDays }));
  res.status(201).json(await meResponse(user.id, csrf));
}

async function issuePhoneCode(pendingId: string, celular: string, first: boolean) {
  const code = newCode();
  await prisma.pendingSignup.update({
    where: { id: pendingId },
    data: { phoneCodeHash: codeHash(pendingId, 'phone', code), phoneAttempts: 0, phoneSends: first ? 1 : { increment: 1 }, phoneLastSentAt: new Date(), phoneExpiresAt: new Date(Date.now() + CODE_TTL_MS) },
  });
  return sendPhoneCode(celular, code);
}

authRouter.post('/register/confirm', ipLimiter, ah(async (req, res) => {
  const body = z.object({ signupToken: z.string().min(20).max(200), code: z.string().trim().max(20) }).parse(req.body);
  const p = await findPending(body.signupToken);
  if (p.emailVerifiedAt) throw new HttpError(400, 'O e-mail já foi confirmado. Digite o código do celular.', { code: 'EMAIL_ALREADY_CONFIRMED', step: 'phone' });
  if (p.attempts >= MAX_ATTEMPTS) throw new HttpError(429, LOCKED, { code: 'CODE_LOCKED' });
  if (p.expiresAt < new Date()) throw new HttpError(400, 'O código expirou. Peça um novo código.', { code: 'CODE_EXPIRED' });
  const code = onlyDigits(body.code);
  const ok = code.length === 6 && !p.existingUser && safeEqual(codeHash(p.id, 'email', code), p.codeHash);
  if (!ok) await failAttempt(p.id, 'attempts', p.attempts);
  if (!phoneVerificationEnabled()) return createAccount(req, res, p, false);
  // E-mail confirmado: agora o código do celular (a conta ainda não existe).
  const dup = await prisma.user.findFirst({ where: { celular: p.celular }, select: { id: true } });
  if (dup) { await prisma.pendingSignup.deleteMany({ where: { id: p.id } }); throw new HttpError(409, DUP_MSG, { code: 'DUPLICATE' }); }
  await prisma.pendingSignup.update({ where: { id: p.id }, data: { emailVerifiedAt: new Date() } });
  const provider = phoneProvider();
  const sent = await issuePhoneCode(p.id, p.celular, true);
  // 2.5.0: WhatsApp por QR não conseguiu entregar (número sem WhatsApp, limite por hora, conexão caiu):
  // segue como antes da 2.5.0 (celular salvo sem confirmação) em vez de travar o cadastro.
  if (!sent && provider === 'qr') return createAccount(req, res, p, false);
  res.status(202).json({
    pending: true, step: 'phone', celular: maskCelular(p.celular), channel: phoneChannelLabel(),
    message: sent ? phoneSentMsg() : `Não conseguimos enviar o código por ${phoneChannelLabel()} agora. Toque em "Reenviar código" em instantes.`,
    expiresInSec: CODE_TTL_MS / 1000, resendInSec: RESEND_COOLDOWN_MS / 1000,
  });
}));

authRouter.post('/register/phone/confirm', ipLimiter, ah(async (req, res) => {
  const body = z.object({ signupToken: z.string().min(20).max(200), code: z.string().trim().max(20) }).parse(req.body);
  const p = await findPending(body.signupToken);
  if (!p.emailVerifiedAt || !p.phoneCodeHash) throw new HttpError(400, 'Confirme primeiro o código enviado ao e-mail.', { code: 'EMAIL_NOT_CONFIRMED', step: 'email' });
  if (p.phoneAttempts >= MAX_ATTEMPTS) throw new HttpError(429, LOCKED, { code: 'CODE_LOCKED' });
  if (!p.phoneExpiresAt || p.phoneExpiresAt < new Date()) throw new HttpError(400, 'O código expirou. Peça um novo código.', { code: 'CODE_EXPIRED' });
  const code = onlyDigits(body.code);
  if (!(code.length === 6 && safeEqual(codeHash(p.id, 'phone', code), p.phoneCodeHash))) await failAttempt(p.id, 'phoneAttempts', p.phoneAttempts);
  return createAccount(req, res, p, true);
}));

authRouter.post('/register/resend', ipLimiter, ah(async (req, res) => {
  const body = z.object({ signupToken: z.string().min(20).max(200), channel: z.enum(['email', 'phone']).default('email') }).parse(req.body);
  const p = await findPending(body.signupToken);
  const wait = (last: Date | null) => (last ? Math.ceil((last.getTime() + RESEND_COOLDOWN_MS - Date.now()) / 1000) : 0);
  const cooldown = (w: number) => new HttpError(429, `Aguarde ${w} segundo${w === 1 ? '' : 's'} para pedir outro código.`, { code: 'RESEND_COOLDOWN', retryInSec: w });
  if (body.channel === 'phone') {
    if (!p.emailVerifiedAt) throw new HttpError(400, 'Confirme primeiro o código enviado ao e-mail.', { code: 'EMAIL_NOT_CONFIRMED' });
    const w = wait(p.phoneLastSentAt);
    if (w > 0) throw cooldown(w);
    if (p.phoneSends >= MAX_SENDS) throw new HttpError(429, 'Limite de reenvios atingido. Preencha o cadastro de novo mais tarde.', { code: 'RESEND_LIMIT' });
    const upd = await prisma.pendingSignup.updateMany({ where: { id: p.id, phoneLastSentAt: p.phoneLastSentAt }, data: { phoneLastSentAt: new Date() } });
    if (upd.count === 1) await issuePhoneCode(p.id, p.celular, false);
    return void res.json({ ok: true, message: phoneSentMsg(), resendInSec: RESEND_COOLDOWN_MS / 1000 });
  }
  if (p.emailVerifiedAt) throw new HttpError(400, 'O e-mail já foi confirmado.', { code: 'EMAIL_ALREADY_CONFIRMED' });
  const w = wait(p.lastSentAt);
  if (w > 0) throw cooldown(w);
  if (p.sends >= MAX_SENDS) throw new HttpError(429, 'Limite de reenvios atingido. Preencha o cadastro de novo mais tarde.', { code: 'RESEND_LIMIT' });
  const code = newCode();
  const upd = await prisma.pendingSignup.updateMany({
    where: { id: p.id, lastSentAt: p.lastSentAt },
    data: { codeHash: p.existingUser ? sha256(randomToken()) : codeHash(p.id, 'email', code), attempts: 0, sends: { increment: 1 }, lastSentAt: new Date(), expiresAt: new Date(Date.now() + CODE_TTL_MS) },
  });
  if (upd.count === 1) {
    if (p.existingUser) {
      const u = await prisma.user.findUnique({ where: { email: p.email }, select: { name: true } });
      sendMailLater(accountExistsMail({ to: p.email, name: u?.name ?? p.name }));
    } else sendMailLater(signupCodeMail({ to: p.email, name: p.name, code, minutes: CODE_TTL_MS / 60_000 }));
  }
  res.json({ ok: true, message: EMAIL_SENT_MSG, resendInSec: RESEND_COOLDOWN_MS / 1000 });
}));

// ---------- Login ----------
export const LOGIN_FAIL_MSG = 'Credenciais inválidas. Confira o e-mail, celular ou login e a senha.';
const LOCK_AFTER = 5;
const LOCK_MIN = 15;

export async function findUserByIdentifier(raw: string) {
  const id = raw.trim();
  if (!id) return null;
  if (id.includes('@')) return prisma.user.findUnique({ where: { email: id.toLowerCase() } });
  // 2.4.0: login gerado no convite (letras, números, ponto), ex.: maria.silva.427
  if (/[a-z]/i.test(id)) return /^[a-z0-9._-]{3,60}$/i.test(id) ? prisma.user.findUnique({ where: { login: id.toLowerCase() } }) : null;
  if (/[^\d+()\-.\s]/.test(id)) return null;
  const cel = normalizeCelular(id);
  return cel ? prisma.user.findUnique({ where: { celular: cel } }) : null;
}

authRouter.post('/login', ipLimiter, loginLimiter, ah(async (req, res) => {
  const body = z.object({ identifier: z.string().trim().min(1, 'Informe seu e-mail ou celular.').max(200), password: z.string().min(1, 'Informe a senha.').max(200) }).parse(req.body);
  const user = await findUserByIdentifier(body.identifier);
  // Compara mesmo sem usuário: não vaza, pelo tempo de resposta, quais contas existem.
  const ok = await bcrypt.compare(body.password, user?.passwordHash ?? (await dummyHash()));
  if (user?.lockedUntil && user.lockedUntil > new Date()) {
    const min = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
    throw new HttpError(429, `Muitas tentativas erradas. Tente de novo em ${min} minuto${min === 1 ? '' : 's'} ou redefina a senha.`, { code: 'LOCKED' });
  }
  if (user && ok && user.disabledAt) throw new HttpError(401, 'Esta conta está desativada. Fale com o suporte.');
  if (!user || !ok) {
    if (user) {
      const failed = user.failedLogins + 1;
      await prisma.user.update({ where: { id: user.id }, data: failed >= LOCK_AFTER ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MIN * 60_000) } : { failedLogins: failed } });
    }
    throw new HttpError(401, LOGIN_FAIL_MSG);
  }
  await prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastSeenAt: new Date() } });
  await ensureSuperAdmin(user);
  const csrf = await createSession(res, req, user.id);
  res.json(await meResponse(user.id, csrf));
}));

authRouter.post('/logout', ah(async (req, res) => {
  await destroySession(req, res);
  res.json({ ok: true });
}));

authRouter.get('/me', requireAuth, ah(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(await meResponse(req.auth!.userId, req.auth!.csrfToken));
}));

authRouter.post('/preferences', requireAuth, ah(async (req, res) => {
  const body = z.object({ renewalReminders: z.boolean() }).parse(req.body);
  await prisma.user.update({ where: { id: req.auth!.userId }, data: { renewalReminders: body.renewalReminders } });
  res.json(await meResponse(req.auth!.userId, req.auth!.csrfToken));
}));

// ---------- Esqueci minha senha (link de 1 h, uso único) ----------
const RESET_TTL_MS = 60 * 60_000;
const FORGOT_MSG = 'Se existir uma conta com estes dados, enviamos um link para redefinir a senha para o e-mail cadastrado. Confira a caixa de entrada e o spam.';

export async function sendResetLink(req: Request, user: { id: string; email: string; name: string }) {
  const token = randomToken(32);
  await prisma.authToken.deleteMany({ where: { userId: user.id, kind: 'RESET_PASSWORD', usedAt: null } });
  await prisma.authToken.create({ data: { userId: user.id, kind: 'RESET_PASSWORD', tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_TTL_MS), ip: req.ip ?? null } });
  sendMailLater(resetMail({ to: user.email, name: user.name, url: appLink(`/redefinir-senha?token=${token}`) }));
}

authRouter.post('/forgot', forgotLimiter, ah(async (req, res) => {
  const body = z.object({ identifier: z.string().trim().min(1, 'Informe seu e-mail ou celular.').max(200) }).parse(req.body);
  // Resposta sempre igual: não revela se a conta existe.
  const user = await findUserByIdentifier(body.identifier);
  if (user && !user.disabledAt) await sendResetLink(req, user);
  res.json({ ok: true, message: FORGOT_MSG });
}));

authRouter.get('/reset/:token', ipLimiter, ah(async (req, res) => {
  const row = await prisma.authToken.findUnique({ where: { tokenHash: sha256(req.params.token) } });
  res.json({ valid: !!row && row.kind === 'RESET_PASSWORD' && !row.usedAt && row.expiresAt > new Date() });
}));

authRouter.post('/reset', ipLimiter, ah(async (req, res) => {
  const body = z.object({ token: z.string().min(20).max(200), password }).parse(req.body);
  const row = await prisma.authToken.findUnique({ where: { tokenHash: sha256(body.token) } });
  if (!row || row.kind !== 'RESET_PASSWORD' || row.usedAt || row.expiresAt < new Date()) throw new HttpError(400, 'Link inválido ou expirado. Peça um novo em "Esqueci minha senha".');
  const used = await prisma.authToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  if (used.count !== 1) throw new HttpError(400, 'Link inválido ou expirado. Peça um novo em "Esqueci minha senha".');
  const user = await prisma.user.update({ where: { id: row.userId }, data: { passwordHash: await bcrypt.hash(body.password, BCRYPT_ROUNDS()), failedLogins: 0, lockedUntil: null, mustChangePassword: false } });
  await prisma.session.deleteMany({ where: { userId: user.id } });
  await prisma.authToken.deleteMany({ where: { userId: user.id, kind: 'RESET_PASSWORD', usedAt: null } });
  sendMailLater(passwordChangedMail({ to: user.email, name: user.name }));
  res.clearCookie('kofre_sid', { path: '/' });
  res.json({ ok: true });
}));

// ---------- Confirmação de e-mail por link (reenviada pelo Master para contas sem e-mail confirmado) ----------
authRouter.get('/verificar-email', ipLimiter, ah(async (req, res) => {
  const token = String(req.query.token ?? '');
  const row = token.length >= 20 && token.length <= 200 ? await prisma.authToken.findUnique({ where: { tokenHash: sha256(token) } }) : null;
  if (!row || row.kind !== 'VERIFY_EMAIL' || row.usedAt || row.expiresAt < new Date()) return res.redirect(303, appLink('/?email=link-invalido'));
  const used = await prisma.authToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  if (used.count === 1) {
    const user = await prisma.user.update({ where: { id: row.userId }, data: { emailVerifiedAt: new Date() } });
    await ensureSuperAdmin(user);
    await audit('user.email_verified', { req, actorUserId: user.id, userId: user.id });
  }
  res.redirect(303, appLink('/?email=confirmado'));
}));
