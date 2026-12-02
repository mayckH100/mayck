import { Router, type Request } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { randomInt } from 'node:crypto';
import { prisma } from '../db.js';
import { ah, badRequest, HttpError } from '../lib/http.js';
import { requireAuth } from '../auth/session.js';
import { requireActiveSubscription } from '../billing/routes.js';
import { normalizeCelular } from '../lib/celular.js';
import { audit } from '../lib/audit.js';
import { appLink, PLACEHOLDER_EMAIL_DOMAIN } from '../lib/mailer.js';

/**
 * 2.4.0 — Compartilhar com parceiro/família (só por convite).
 *
 * O dono liga o compartilhamento (cria o grupo) e convida pessoas pelo nome. O servidor cria a conta do convidado
 * na hora, com login (ex.: maria.silva.427) e senha legível gerados aqui; a senha aparece UMA vez para o dono.
 * O convidado usa a assinatura do dono (sem cobrança separada) e pode trocar a senha no Perfil.
 *
 * Os dados financeiros do grupo ficam em SharedRecord (um registro por linha do app, pelo uuid). Os aparelhos
 * enviam o que mudou (POST /sync) e buscam o que os outros mudaram (GET /sync?since=). Última gravação vence.
 * Quem não está em um grupo não envia nada (os dados continuam só no aparelho).
 */
export const compartilhadoRouter = Router();
compartilhadoRouter.use(requireAuth, requireActiveSubscription);

const BCRYPT_ROUNDS = () => (process.env.VITEST ? 4 : 12);
/** Tabelas do app que entram no compartilhamento. */
export const SHARED_TABLES = ['incomeTypes', 'incomes', 'incomeReceipts', 'bills', 'installments', 'payments', 'receipts'] as const;
/** Tamanho máximo do JSON de um registro (comprovante até ~1,5 MB vira ~2 MB em base64). */
export const MAX_RECORD_CHARS = 2_200_000;
const MAX_MEMBERS = 10;
const PULL_PAGE = 300;

// ---------- Senha e login gerados ----------
/** Sem caracteres ambíguos (0/O, 1/l/I). */
const PASS_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function generatePassword(len = 10): string {
  for (;;) {
    const p = Array.from({ length: len }, () => PASS_ALPHABET[randomInt(PASS_ALPHABET.length)]).join('');
    // pelo menos uma minúscula, uma maiúscula e um número (fica fácil de ler e difícil de adivinhar)
    if (/[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p)) return p;
  }
}

export function loginBase(name: string): string {
  const parts = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean)
    .filter((p) => !['da', 'de', 'do', 'das', 'dos', 'e'].includes(p));
  if (!parts.length) return 'membro';
  const base = parts.length > 1 ? `${parts[0]}.${parts[parts.length - 1]}` : parts[0];
  return base.slice(0, 40);
}

async function uniqueLogin(name: string): Promise<string> {
  const base = loginBase(name);
  for (let i = 0; i < 20; i++) {
    const login = `${base}.${randomInt(100, 1000)}`;
    if (!(await prisma.user.findUnique({ where: { login }, select: { id: true } }))) return login;
  }
  return `${base}.${randomInt(10000, 100000)}`;
}

// ---------- Grupo ----------
async function membershipOf(userId: string) {
  return prisma.householdMember.findUnique({ where: { userId }, include: { household: true } });
}

async function requireOwner(req: Request) {
  const m = await membershipOf(req.auth!.userId);
  if (!m || m.role !== 'dono') throw new HttpError(403, 'Só quem criou o compartilhamento pode fazer isso.');
  return m;
}

async function requireMember(req: Request) {
  const m = await membershipOf(req.auth!.userId);
  if (!m) throw new HttpError(403, 'Você não participa de um compartilhamento.', { code: 'NOT_SHARED' });
  return m;
}

async function householdView(userId: string) {
  const m = await membershipOf(userId);
  if (!m) return { household: null };
  const members = await prisma.householdMember.findMany({
    where: { householdId: m.householdId }, orderBy: { createdAt: 'asc' },
    include: { user: { select: { id: true, name: true, login: true, email: true, lastSeenAt: true, mustChangePassword: true } } },
  });
  const owner = members.find((x) => x.role === 'dono');
  return {
    household: {
      id: m.householdId, role: m.role, ownerName: owner?.user.name ?? null, createdAt: m.household.createdAt.toISOString(),
      appUrl: appLink(''),
      members: members.map((x) => ({
        id: x.id, role: x.role, name: x.user.name, login: x.user.login,
        email: x.user.email.endsWith('@' + PLACEHOLDER_EMAIL_DOMAIN) ? null : x.user.email,
        phone: m.role === 'dono' ? x.phone : null, lastSeenAt: x.user.lastSeenAt?.toISOString() ?? null,
        passwordPending: x.user.mustChangePassword, createdAt: x.createdAt.toISOString(), me: x.userId === userId,
      })),
    },
  };
}

compartilhadoRouter.get('/', ah(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(await householdView(req.auth!.userId));
}));

/** Liga o compartilhamento: a pessoa vira dona de um grupo novo (idempotente para quem já é dona). */
compartilhadoRouter.post('/ativar', ah(async (req, res) => {
  const userId = req.auth!.userId;
  const m = await membershipOf(userId);
  if (m && m.role !== 'dono') throw new HttpError(409, 'Você já participa do compartilhamento de outra pessoa.');
  if (!m) {
    try {
      await prisma.household.create({ data: { ownerId: userId, members: { create: { userId, role: 'dono' } } } });
    } catch (e: any) {
      if (e?.code !== 'P2002') throw e;
    }
    await audit('shared.enable', { req, actorUserId: userId, userId });
  }
  res.status(m ? 200 : 201).json(await householdView(userId));
}));

/** Convida: cria a conta da pessoa (login + senha gerados) e a coloca no grupo. A senha volta só nesta resposta. */
compartilhadoRouter.post('/convites', ah(async (req, res) => {
  const own = await requireOwner(req);
  const body = z.object({
    name: z.string().trim().min(2, 'Informe o nome da pessoa.').max(100),
    email: z.string().trim().toLowerCase().email('E-mail inválido').max(200).optional().or(z.literal('')),
    phone: z.string().trim().max(30).optional().or(z.literal('')),
  }).parse(req.body);
  const count = await prisma.householdMember.count({ where: { householdId: own.householdId } });
  if (count >= MAX_MEMBERS) throw badRequest(`O compartilhamento aceita até ${MAX_MEMBERS} pessoas.`);
  let phone: string | null = null;
  if (body.phone) {
    phone = normalizeCelular(body.phone);
    if (!phone) throw badRequest('Celular inválido. Informe DDD + número, ex.: (11) 91234-5678.');
  }
  if (body.email && (await prisma.user.findUnique({ where: { email: body.email }, select: { id: true } })))
    throw new HttpError(409, 'Este e-mail já tem uma conta no Kofre. Convide sem e-mail: a pessoa entra com o login gerado.', { code: 'EMAIL_EXISTS' });
  const login = await uniqueLogin(body.name);
  const password = generatePassword();
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS());
  const user = await prisma.user.create({
    data: {
      name: body.name, email: body.email || `${login}@${PLACEHOLDER_EMAIL_DOMAIN}`, login, passwordHash, mustChangePassword: true,
      renewalReminders: false, membership: { create: { householdId: own.householdId, role: 'membro', phone, invitedBy: req.auth!.userId } },
    },
    include: { membership: true },
  });
  await audit('shared.invite', { req, actorUserId: req.auth!.userId, userId: user.id, meta: { login, withEmail: !!body.email } });
  res.status(201).json({ member: { id: user.membership!.id, name: user.name, login }, credentials: { name: user.name, login, password, appUrl: appLink(''), phone } });
}));

async function ownedMember(req: Request) {
  const own = await requireOwner(req);
  const m = await prisma.householdMember.findUnique({ where: { id: String(req.params.id) }, include: { user: true } });
  if (!m || m.householdId !== own.householdId) throw new HttpError(404, 'Pessoa não encontrada no compartilhamento.');
  if (m.role === 'dono') throw badRequest('Esta é a sua própria conta.');
  return m;
}

/** Gera uma senha nova para a pessoa (a antiga para de funcionar e as sessões dela são encerradas). */
compartilhadoRouter.post('/membros/:id/senha', ah(async (req, res) => {
  const m = await ownedMember(req);
  const password = generatePassword();
  await prisma.user.update({ where: { id: m.userId }, data: { passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS()), mustChangePassword: true, failedLogins: 0, lockedUntil: null } });
  await prisma.session.deleteMany({ where: { userId: m.userId } });
  await audit('shared.reset_password', { req, actorUserId: req.auth!.userId, userId: m.userId });
  res.json({ credentials: { name: m.user.name, login: m.user.login ?? m.user.email, password, appUrl: appLink(''), phone: m.phone } });
}));

/** Remove o acesso: a conta criada pelo convite é desativada e as sessões dela encerradas na hora. */
compartilhadoRouter.delete('/membros/:id', ah(async (req, res) => {
  const m = await ownedMember(req);
  await prisma.$transaction([
    prisma.householdMember.delete({ where: { id: m.id } }),
    prisma.user.update({ where: { id: m.userId }, data: { disabledAt: new Date() } }),
    prisma.session.deleteMany({ where: { userId: m.userId } }),
  ]);
  await audit('shared.remove', { req, actorUserId: req.auth!.userId, userId: m.userId });
  res.json(await householdView(req.auth!.userId));
}));

/** Dono: para de compartilhar. Remove todas as pessoas convidadas e apaga a cópia do servidor (os aparelhos mantêm os dados). */
compartilhadoRouter.delete('/', ah(async (req, res) => {
  const own = await requireOwner(req);
  const others = await prisma.householdMember.findMany({ where: { householdId: own.householdId, role: { not: 'dono' } }, select: { userId: true } });
  const ids = others.map((o) => o.userId);
  await prisma.$transaction([
    prisma.user.updateMany({ where: { id: { in: ids } }, data: { disabledAt: new Date() } }),
    prisma.session.deleteMany({ where: { userId: { in: ids } } }),
    prisma.household.delete({ where: { id: own.householdId } }),
  ]);
  await audit('shared.disable', { req, actorUserId: req.auth!.userId, userId: req.auth!.userId, meta: { removed: ids.length } });
  res.json({ household: null });
}));

// ---------- Sincronização ----------
const change = z.object({
  table: z.enum(SHARED_TABLES),
  uuid: z.string().min(8).max(120).regex(/^[A-Za-z0-9:._-]+$/),
  updatedAt: z.number().int().positive(),
  deleted: z.boolean().default(false),
  data: z.record(z.unknown()).nullable().optional(),
});

/** Recebe as mudanças do aparelho. Última gravação vence (pelo updatedAt do aparelho); empate mantém o que já está. */
compartilhadoRouter.post('/sync', ah(async (req, res) => {
  const m = await requireMember(req);
  const { changes } = z.object({ changes: z.array(change).max(500) }).parse(req.body);
  let applied = 0;
  const skipped: string[] = [];
  for (const c of changes) {
    const data = c.deleted ? '{}' : JSON.stringify(c.data ?? {});
    if (data.length > MAX_RECORD_CHARS) throw new HttpError(413, 'Registro grande demais para compartilhar.');
    const key = { householdId_tableName_uuid: { householdId: m.householdId, tableName: c.table, uuid: c.uuid } };
    const cur = await prisma.sharedRecord.findUnique({ where: key, select: { clientUpdatedAt: true } });
    const at = new Date(c.updatedAt);
    if (cur && cur.clientUpdatedAt.getTime() >= c.updatedAt) { skipped.push(`${c.table}:${c.uuid}`); continue; }
    await prisma.sharedRecord.upsert({
      where: key,
      create: { householdId: m.householdId, tableName: c.table, uuid: c.uuid, data, deleted: c.deleted, clientUpdatedAt: at, updatedBy: req.auth!.userId },
      update: { data, deleted: c.deleted, clientUpdatedAt: at, updatedBy: req.auth!.userId },
    });
    applied++;
  }
  res.json({ applied, skipped, serverTime: new Date().toISOString() });
}));

/** Entrega o que mudou no grupo desde `since` (ISO; vazio = tudo), em páginas. */
compartilhadoRouter.get('/sync', ah(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const m = await requireMember(req);
  const q = z.object({ since: z.string().max(40).optional(), after: z.string().max(60).optional() }).parse(req.query);
  const since = q.since ? new Date(q.since) : null;
  if (since && isNaN(since.getTime())) throw badRequest('since inválido');
  const rows = await prisma.sharedRecord.findMany({
    where: { householdId: m.householdId, ...(since ? { serverUpdatedAt: { gte: since } } : {}) },
    orderBy: [{ serverUpdatedAt: 'asc' }, { id: 'asc' }],
    ...(q.after ? { cursor: { id: q.after }, skip: 1 } : {}),
    take: PULL_PAGE,
  });
  res.json({
    records: rows.map((r) => ({
      table: r.tableName, uuid: r.uuid, deleted: r.deleted, updatedAt: r.clientUpdatedAt.getTime(), updatedBy: r.updatedBy,
      data: r.deleted ? null : JSON.parse(r.data),
    })),
    next: rows.length === PULL_PAGE ? rows[rows.length - 1].id : null,
    cursor: rows.length ? rows[rows.length - 1].serverUpdatedAt.toISOString() : q.since ?? null,
    serverTime: new Date().toISOString(),
  });
}));
