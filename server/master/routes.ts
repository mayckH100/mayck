import { Router, type Request } from 'express';
import { z } from 'zod';
import { randomToken, sha256 } from '../lib/crypto.js';
import { prisma } from '../db.js';
import { ah, badRequest, HttpError } from '../lib/http.js';
import { maskCelular } from '../lib/celular.js';
import { requireSuperAdmin } from '../auth/session.js';
import { audit, AUDIT_LABEL } from '../lib/audit.js';
import { appLink, sendMailLater, verifyEmailMail } from '../lib/mailer.js';
import {
  effectiveStatus, extendDays, getSettings, lastPayment, renew, resetTrial, setBlocked, updateSettings, SettingsError, startTrial,
} from '../billing/service.js';
import { CODE_RE, COUPON_TYPES, normalizeCode } from '../coupons/service.js';
import { masterNovidadesRouter } from '../novidades/routes.js';
import { masterWhatsappRouter } from './whatsapp.js';

/**
 * Painel Master (só SUPERADMIN_EMAILS), no modelo do Master do MCKBOT, adaptado à assinatura individual (sem organizações):
 * dashboard, clientes (busca, filtro, paginação, detalhe, ações), pagamentos do Mercado Pago, renovações,
 * atividade/auditoria, cupons, novidades (pop-up), configurações e exportação CSV.
 * Nenhum dado financeiro do aparelho (contas, rendas, gastos) passa por aqui.
 */
export const masterRouter = Router();
masterRouter.use(requireSuperAdmin);
masterRouter.use('/novidades', masterNovidadesRouter);
masterRouter.use('/whatsapp', masterWhatsappRouter);

const DAY = 86400_000;
const STATUS = ['TRIAL', 'ATIVA', 'VENCIDA', 'BLOQUEADA', 'MASTER'] as const;

/** Início do mês corrente no horário de Brasília (UTC−3, sem horário de verão desde 2019). */
export function monthStartSP(now = new Date()) {
  const sp = new Date(now.getTime() - 3 * 3600_000);
  return new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), 1, 3, 0, 0));
}

async function revenueSince(from: Date) {
  const evs = await prisma.billingEvent.findMany({ where: { createdAt: { gte: from }, kind: { in: ['MP', 'MP_ESTORNO'] } }, select: { kind: true, amountCents: true } });
  return evs.reduce((t, e) => t + (e.kind === 'MP' ? 1 : -1) * (e.amountCents ?? 0), 0);
}

/** (11) 91234-5678 — celular completo, só para o Master (detalhe e CSV). */
export function formatCelular(c: string | null | undefined) {
  if (!c) return null;
  const d = c.startsWith('55') ? c.slice(2) : c;
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d;
}

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ---------- Dashboard ----------
async function dashboard() {
  const now = new Date();
  const subs = await prisma.subscription.findMany({ where: { user: { isSuperAdmin: false } }, select: { userId: true, status: true, validUntil: true } });
  const count = { TRIAL: 0, ATIVA: 0, VENCIDA: 0, BLOQUEADA: 0 } as Record<string, number>;
  const ativos: string[] = [];
  let vencendo7d = 0;
  for (const s of subs) {
    const st = effectiveStatus(s, now);
    count[st]++;
    if (st === 'ATIVA') ativos.push(s.userId);
    if ((st === 'ATIVA' || st === 'TRIAL') && s.validUntil.getTime() <= now.getTime() + 7 * DAY) vencendo7d++;
  }
  const settings = await getSettings();
  // MRR estimado: para cada assinante ativo, o valor do último pagamento confirmado (sem valor, o preço atual).
  let mrr = 0;
  for (const id of ativos) mrr += (await lastPayment(id))?.amountCents ?? settings.priceCents;
  const from = monthStartSP(now);
  const [novos7d, novos30d, totalClientes] = await Promise.all([
    prisma.user.count({ where: { isSuperAdmin: false, createdAt: { gte: new Date(now.getTime() - 7 * DAY) } } }),
    prisma.user.count({ where: { isSuperAdmin: false, createdAt: { gte: new Date(now.getTime() - 30 * DAY) } } }),
    prisma.user.count({ where: { isSuperAdmin: false } }),
  ]);
  return {
    totals: {
      assinantesAtivos: count.ATIVA, emTeste: count.TRIAL, vencidas: count.VENCIDA, bloqueadas: count.BLOQUEADA, total: subs.length, totalClientes,
      novos7d, novos30d, vencendo7d, receitaMesCents: await revenueSince(from), mrrEstimadoCents: mrr, mesDesde: from.toISOString(),
    },
    settings,
  };
}
masterRouter.get('/resumo', ah(async (_req, res) => { res.json(await dashboard()); }));
masterRouter.get('/dashboard', ah(async (_req, res) => { res.json(await dashboard()); }));

// ---------- Clientes ----------
const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(STATUS).optional().or(z.literal('').transform(() => undefined)),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(5).max(200).default(50),
});

/** Todos os clientes filtrados (busca sem diferenciar maiúsculas/acentos, igual em PostgreSQL e SQLite; base pequena). */
async function filteredClients(q: { q?: string; status?: string }) {
  const term = q.q ? norm(q.q) : '';
  const digits = (q.q ?? '').replace(/\D/g, '');
  const users = (await prisma.user.findMany({ include: { subscription: true }, orderBy: { createdAt: 'desc' }, take: 10_000 }))
    .filter((u) => !term || norm(u.email).includes(term) || norm(u.name).includes(term) || (digits.length >= 3 && !!u.celular && u.celular.includes(digits)));
  const now = new Date();
  const rows = await Promise.all(users.map(async (u) => {
    const sub = u.subscription ?? (u.isSuperAdmin ? null : await startTrial(u.id, u.createdAt));
    return { u, sub, status: u.isSuperAdmin ? 'MASTER' : effectiveStatus(sub!, now) };
  }));
  return q.status ? rows.filter((r) => r.status === q.status) : rows;
}

masterRouter.get('/assinantes', ah(async (req, res) => {
  const q = listQuery.parse(req.query);
  const rows = await filteredClients(q);
  const page = rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize);
  const items = await Promise.all(page.map(async ({ u, sub, status }) => ({
    id: u.id, name: u.name, email: u.email, celular: maskCelular(u.celular), master: u.isSuperAdmin, createdAt: u.createdAt.toISOString(),
    emailVerified: !!u.emailVerifiedAt, phoneVerified: !!u.phoneVerifiedAt, lastSeenAt: u.lastSeenAt?.toISOString() ?? null,
    status, validUntil: sub?.validUntil.toISOString() ?? null, lastPayment: await lastPayment(u.id),
  })));
  res.json({ total: rows.length, page: q.page, pageSize: q.pageSize, pages: Math.max(1, Math.ceil(rows.length / q.pageSize)), items });
}));

const csvCell = (v: unknown) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // evita fórmula no Excel/Sheets
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const brDate = (d: Date | string | null | undefined) => (d ? new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const brl = (c: number | null | undefined) => (c === null || c === undefined ? '' : (c / 100).toFixed(2).replace('.', ','));
const STATUS_TXT: Record<string, string> = { TRIAL: 'Teste', ATIVA: 'Ativa', VENCIDA: 'Vencida', BLOQUEADA: 'Bloqueada', MASTER: 'Master' };

/** Exportação CSV (separador ";" e BOM, abre direto no Excel em português). */
masterRouter.get('/assinantes.csv', ah(async (req, res) => {
  const q = listQuery.parse(req.query);
  const rows = await filteredClients(q);
  const header = ['Nome', 'E-mail', 'Celular', 'E-mail confirmado', 'Celular confirmado', 'Status', 'Vencimento', 'Cadastro', 'Último acesso', 'Último pagamento', 'Valor (R$)'];
  const lines = [header.join(';')];
  for (const { u, sub, status } of rows) {
    const lp = await lastPayment(u.id);
    lines.push([
      u.name, u.email, formatCelular(u.celular), u.emailVerifiedAt ? 'sim' : 'não', u.phoneVerifiedAt ? 'sim' : 'não', STATUS_TXT[status] ?? status,
      brDate(sub?.validUntil), brDate(u.createdAt), brDate(u.lastSeenAt), brDate(lp?.at), brl(lp?.amountCents),
    ].map(csvCell).join(';'));
  }
  await audit('master.export_csv', { req, meta: { total: rows.length, q: q.q ?? null, status: q.status ?? null } });
  const stamp = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="clientes-kofre-${stamp}.csv"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send('\uFEFF' + lines.join('\r\n') + '\r\n');
}));

const userOr404 = async (id: string) => {
  const u = await prisma.user.findUnique({ where: { id } });
  if (!u) throw new HttpError(404, 'Assinante não encontrado');
  return u;
};
const notMaster = (u: { isSuperAdmin: boolean }, msg: string) => { if (u.isSuperAdmin) throw badRequest(msg); };
const parseMeta = (m: string) => { try { return JSON.parse(m); } catch { return {}; } };

/** Detalhe do cliente. Só dados de conta e cobrança: nada de contas, rendas ou gastos do aparelho. */
masterRouter.get('/assinantes/:id', ah(async (req, res) => {
  const u = await userOr404(req.params.id);
  const sub = u.isSuperAdmin ? await prisma.subscription.findUnique({ where: { userId: u.id } }) : (await prisma.subscription.findUnique({ where: { userId: u.id } })) ?? await startTrial(u.id, u.createdAt);
  const [events, payments, coupons, activity, sessions] = await Promise.all([
    prisma.billingEvent.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.mpPayment.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.couponRedemption.findMany({ where: { userId: u.id }, include: { coupon: { select: { code: true } } }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.auditLog.findMany({ where: { userId: u.id }, orderBy: { createdAt: 'desc' }, take: 50 }),
    prisma.session.count({ where: { userId: u.id, expiresAt: { gt: new Date() } } }),
  ]);
  const now = new Date();
  res.json({
    user: {
      id: u.id, name: u.name, email: u.email, celular: formatCelular(u.celular), master: u.isSuperAdmin, createdAt: u.createdAt.toISOString(),
      emailVerified: !!u.emailVerifiedAt, emailVerifiedAt: u.emailVerifiedAt?.toISOString() ?? null,
      phoneVerified: !!u.phoneVerifiedAt, phoneVerifiedAt: u.phoneVerifiedAt?.toISOString() ?? null,
      lastSeenAt: u.lastSeenAt?.toISOString() ?? null, activeSessions: sessions, disabled: !!u.disabledAt, renewalReminders: u.renewalReminders,
    },
    subscription: u.isSuperAdmin || !sub ? { status: 'MASTER', validUntil: null, source: 'MASTER', blocked: false }
      : { status: effectiveStatus(sub, now), validUntil: sub.validUntil.toISOString(), source: sub.source, blocked: sub.status === 'BLOQUEADA', createdAt: sub.createdAt.toISOString() },
    lastPayment: await lastPayment(u.id),
    billing: events.map((e) => ({ id: e.id, kind: e.kind, amountCents: e.amountCents, mpPaymentId: e.mpPaymentId, byMaster: !!e.actorUserId, prevValidUntil: e.prevValidUntil?.toISOString() ?? null, newValidUntil: e.newValidUntil?.toISOString() ?? null, at: e.createdAt.toISOString() })),
    payments: payments.map((p) => ({ id: p.id, status: p.status, amountCents: p.amountCents, coupon: p.couponCode, at: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString() })),
    coupons: coupons.map((c) => ({ code: c.coupon.code, discountCents: c.discountCents, finalCents: c.finalCents, status: c.status, at: c.createdAt.toISOString() })),
    activity: activity.map((a) => ({ id: a.id, action: a.action, label: AUDIT_LABEL[a.action] ?? a.action, meta: parseMeta(a.meta), at: a.createdAt.toISOString() })),
  });
}));

masterRouter.post('/assinantes/:id/renovar', ah(async (req, res) => {
  const u = await userOr404(req.params.id);
  notMaster(u, 'Conta Master não precisa de renovação.');
  const r = await renew(u.id, { source: 'MANUAL', actorUserId: req.auth!.userId });
  await audit('master.renew', { req, userId: u.id, meta: { validUntil: r.subscription?.validUntil.toISOString() } });
  res.json({ ok: true, validUntil: r.subscription?.validUntil.toISOString() });
}));

const settingsErr = async <T>(fn: () => Promise<T>) => {
  try { return await fn(); } catch (e) {
    if (e instanceof SettingsError) throw badRequest(e.message);
    throw e;
  }
};

masterRouter.post('/assinantes/:id/estender', ah(async (req, res) => {
  const { days } = z.object({ days: z.coerce.number().int('Dias inteiros.').min(1, 'Informe de 1 a 3650 dias.').max(3650, 'Informe de 1 a 3650 dias.') }).parse(req.body);
  const u = await userOr404(req.params.id);
  notMaster(u, 'Conta Master não tem vencimento.');
  const r = await settingsErr(() => extendDays(u.id, days, req.auth!.userId));
  await audit('master.extend', { req, userId: u.id, meta: { days, prev: r.prev.toISOString(), validUntil: r.subscription.validUntil.toISOString() } });
  res.json({ ok: true, validUntil: r.subscription.validUntil.toISOString() });
}));

masterRouter.post('/assinantes/:id/reativar-teste', ah(async (req, res) => {
  const { days } = z.object({ days: z.coerce.number().int().min(1).max(365).optional() }).parse(req.body ?? {});
  const u = await userOr404(req.params.id);
  notMaster(u, 'Conta Master não usa teste.');
  const r = await settingsErr(() => resetTrial(u.id, days, req.auth!.userId));
  await audit('master.trial_reset', { req, userId: u.id, meta: { days: r.days, prev: r.prev.toISOString(), validUntil: r.subscription.validUntil.toISOString() } });
  res.json({ ok: true, validUntil: r.subscription.validUntil.toISOString(), days: r.days });
}));

masterRouter.post('/assinantes/:id/bloquear', ah(async (req, res) => {
  const { blocked } = z.object({ blocked: z.boolean() }).parse(req.body);
  const u = await userOr404(req.params.id);
  notMaster(u, 'Conta Master não pode ser bloqueada por aqui.');
  await setBlocked(u.id, blocked, req.auth!.userId);
  await audit(blocked ? 'master.block' : 'master.unblock', { req, userId: u.id });
  res.json({ ok: true, blocked });
}));

const VERIFY_TTL_H = 48;
masterRouter.post('/assinantes/:id/reenviar-confirmacao', ah(async (req, res) => {
  const u = await userOr404(req.params.id);
  if (u.emailVerifiedAt) throw badRequest('Este e-mail já está confirmado.');
  const token = randomToken(32);
  await prisma.authToken.deleteMany({ where: { userId: u.id, kind: 'VERIFY_EMAIL', usedAt: null } });
  await prisma.authToken.create({ data: { userId: u.id, kind: 'VERIFY_EMAIL', tokenHash: sha256(token), expiresAt: new Date(Date.now() + VERIFY_TTL_H * 3600_000), ip: req.ip ?? null } });
  sendMailLater(verifyEmailMail({ to: u.email, name: u.name, url: appLink(`/api/auth/verificar-email?token=${token}`), hours: VERIFY_TTL_H }));
  await audit('master.resend_verification', { req, userId: u.id });
  res.json({ ok: true });
}));

// ---------- Pagamentos (Mercado Pago) ----------
masterRouter.get('/pagamentos', ah(async (req, res) => {
  const q = z.object({ status: z.string().trim().max(30).optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
  const where = q.status ? { status: q.status } : {};
  const PAGE = 50;
  const [total, items] = await Promise.all([
    prisma.mpPayment.count({ where }),
    prisma.mpPayment.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * PAGE, take: PAGE }),
  ]);
  const ids = [...new Set(items.map((p) => p.userId).filter(Boolean) as string[])];
  const users = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } })).map((u) => [u.id, u]));
  const from = monthStartSP();
  const approvedMonth = await prisma.mpPayment.findMany({ where: { status: 'approved', createdAt: { gte: from } }, select: { amountCents: true } });
  res.json({
    total, page: q.page, pageSize: PAGE, pages: Math.max(1, Math.ceil(total / PAGE)),
    aprovadosMes: { count: approvedMonth.length, cents: approvedMonth.reduce((t, p) => t + p.amountCents, 0) },
    items: items.map((p) => ({ id: p.id, status: p.status, amountCents: p.amountCents, coupon: p.couponCode, at: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString(), user: p.userId ? users.get(p.userId) ?? { id: p.userId, name: '(conta excluída)', email: '' } : null })),
  });
}));

// ---------- Renovações ----------
masterRouter.get('/renovacoes', ah(async (_req, res) => {
  const now = new Date();
  const subs = await prisma.subscription.findMany({
    where: { user: { isSuperAdmin: false }, validUntil: { lte: new Date(now.getTime() + 7 * DAY) } },
    include: { user: { select: { id: true, name: true, email: true, celular: true, lastSeenAt: true } } }, orderBy: { validUntil: 'asc' }, take: 2000,
  });
  const row = async (s: (typeof subs)[number]) => ({
    id: s.user.id, name: s.user.name, email: s.user.email, celular: maskCelular(s.user.celular), status: effectiveStatus(s, now),
    validUntil: s.validUntil.toISOString(), days: Math.ceil((s.validUntil.getTime() - now.getTime()) / DAY), lastPayment: await lastPayment(s.user.id),
    lastSeenAt: s.user.lastSeenAt?.toISOString() ?? null,
  });
  const vencendo = await Promise.all(subs.filter((s) => s.validUntil > now && s.status !== 'BLOQUEADA').map(row));
  const vencidos = (await Promise.all(subs.filter((s) => s.validUntil <= now && s.status !== 'BLOQUEADA').map(row))).reverse();
  res.json({ vencendo, vencidos });
}));

// ---------- Atividade (auditoria) ----------
masterRouter.get('/atividade', ah(async (req, res) => {
  const q = z.object({ page: z.coerce.number().int().min(1).default(1), tipo: z.enum(['master', 'sistema', '']).optional(), userId: z.string().max(40).optional() }).parse(req.query);
  const where = {
    ...(q.tipo === 'master' ? { action: { startsWith: 'master.' } } : q.tipo === 'sistema' ? { NOT: { action: { startsWith: 'master.' } } } : {}),
    ...(q.userId ? { userId: q.userId } : {}),
  };
  const PAGE = 50;
  const [total, items] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * PAGE, take: PAGE }),
  ]);
  const ids = [...new Set(items.flatMap((a) => [a.userId, a.actorUserId]).filter(Boolean) as string[])];
  const users = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } })).map((u) => [u.id, u]));
  res.json({
    total, page: q.page, pageSize: PAGE, pages: Math.max(1, Math.ceil(total / PAGE)),
    items: items.map((a) => ({
      id: a.id, action: a.action, label: AUDIT_LABEL[a.action] ?? a.action, meta: parseMeta(a.meta), at: a.createdAt.toISOString(),
      actor: a.actorUserId ? users.get(a.actorUserId) ?? { id: a.actorUserId, name: '(conta excluída)', email: '' } : null,
      target: a.userId ? users.get(a.userId) ?? { id: a.userId, name: '(conta excluída)', email: '' } : null,
    })),
  });
}));

// ---------- Cupons ----------
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const couponSchema = z.object({
  code: z.string().trim().max(40).transform(normalizeCode).refine((v) => CODE_RE.test(v), 'Código: 3 a 30 caracteres, só letras, números, - e _'),
  partner: z.string().trim().max(120).nullable().optional(),
  type: z.enum(COUPON_TYPES),
  value: z.number().int().positive('Informe o desconto.').max(100_000_00),
  validUntil: z.string().datetime({ offset: true }).or(z.string().regex(dateOnly)).nullable().optional().or(z.literal('')),
  maxUses: z.number().int().positive().max(10_000_000).nullable().optional(),
  firstPaymentOnly: z.boolean().default(false),
  active: z.boolean().default(true),
}).superRefine((v, ctx) => {
  if (v.type === 'PERCENT' && (v.value < 1 || v.value > 99)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: 'Percentual entre 1 e 99' });
});
const toDate = (v: string | null | undefined) => {
  if (!v) return null;
  const d = dateOnly.test(v) ? new Date(`${v}T23:59:59-03:00`) : new Date(v); // data sem hora: vale até o fim do dia (Brasília)
  if (Number.isNaN(d.getTime())) throw badRequest('Data inválida');
  return d;
};
const couponData = (b: z.infer<typeof couponSchema>) => ({
  code: b.code, partner: b.partner?.trim() || null, type: b.type, value: b.value, validUntil: toDate(b.validUntil),
  maxUses: b.maxUses ?? null, firstPaymentOnly: b.firstPaymentOnly, active: b.active,
});
type CouponRow = Awaited<ReturnType<typeof prisma.coupon.findUniqueOrThrow>>;
async function couponStats(ids: string[]) {
  const rows = ids.length ? await prisma.couponRedemption.findMany({ where: { couponId: { in: ids } }, select: { couponId: true, status: true, discountCents: true } }) : [];
  const map = new Map<string, { uses: number; discountCents: number; any: boolean }>();
  for (const r of rows) {
    const s = map.get(r.couponId) ?? { uses: 0, discountCents: 0, any: false };
    s.any = true;
    if (r.status === 'CONFIRMADO') { s.uses++; s.discountCents += r.discountCents; }
    map.set(r.couponId, s);
  }
  return map;
}
const couponView = (c: CouponRow, st?: { uses: number; discountCents: number; any: boolean }) => ({
  id: c.id, code: c.code, partner: c.partner, type: c.type, value: c.value, validUntil: c.validUntil?.toISOString() ?? null,
  maxUses: c.maxUses, firstPaymentOnly: c.firstPaymentOnly, active: c.active, createdAt: c.createdAt.toISOString(),
  uses: st?.uses ?? 0, discountTotalCents: st?.discountCents ?? 0, used: !!st?.any,
  expired: !!c.validUntil && c.validUntil.getTime() < Date.now(),
});
const couponOr404 = async (id: string) => {
  const c = await prisma.coupon.findUnique({ where: { id } });
  if (!c) throw new HttpError(404, 'Cupom não encontrado');
  return c;
};

masterRouter.get('/cupons', ah(async (_req, res) => {
  const items = await prisma.coupon.findMany({ orderBy: { createdAt: 'desc' } });
  const st = await couponStats(items.map((c) => c.id));
  res.json({ items: items.map((c) => couponView(c, st.get(c.id))), settings: await getSettings() });
}));

masterRouter.post('/cupons', ah(async (req, res) => {
  const b = couponSchema.parse(req.body);
  if (await prisma.coupon.findUnique({ where: { code: b.code } })) throw new HttpError(409, `Já existe um cupom com o código ${b.code}`);
  const data = couponData(b);
  const c = await prisma.coupon.create({ data: { ...data, createdBy: req.auth!.userId } });
  await audit('master.coupon.create', { req, meta: { id: c.id, code: c.code, type: c.type, value: c.value } });
  res.status(201).json(couponView(c));
}));

masterRouter.put('/cupons/:id', ah(async (req, res) => {
  const cur = await couponOr404(req.params.id);
  const b = couponSchema.parse(req.body);
  const st = (await couponStats([cur.id])).get(cur.id);
  if (b.code !== cur.code) {
    if (st?.any) throw new HttpError(409, 'Este cupom já foi usado: o código não pode mudar. Crie um novo cupom.');
    if (await prisma.coupon.findUnique({ where: { code: b.code } })) throw new HttpError(409, `Já existe um cupom com o código ${b.code}`);
  }
  const c = await prisma.coupon.update({ where: { id: cur.id }, data: couponData(b) });
  await audit('master.coupon.update', { req, meta: { id: c.id, code: c.code, type: c.type, value: c.value, active: c.active } });
  res.json(couponView(c, st));
}));

masterRouter.post('/cupons/:id/active', ah(async (req, res) => {
  const { active } = z.object({ active: z.boolean() }).parse(req.body);
  const cur = await couponOr404(req.params.id);
  const c = await prisma.coupon.update({ where: { id: cur.id }, data: { active } });
  await audit(active ? 'master.coupon.activate' : 'master.coupon.deactivate', { req, meta: { id: c.id, code: c.code } });
  res.json(couponView(c, (await couponStats([c.id])).get(c.id)));
}));

/** Exclusão só para cupom nunca usado; usado, apenas desativar (mantém o histórico). */
masterRouter.delete('/cupons/:id', ah(async (req, res) => {
  const cur = await couponOr404(req.params.id);
  if (await prisma.couponRedemption.count({ where: { couponId: cur.id } })) throw new HttpError(409, 'Cupom já usado não pode ser excluído. Desative-o.');
  await prisma.coupon.delete({ where: { id: cur.id } });
  await audit('master.coupon.delete', { req, meta: { id: cur.id, code: cur.code } });
  res.json({ ok: true });
}));

// ---------- Configurações ----------
masterRouter.get('/config', ah(async (_req, res) => { res.json(await getSettings()); }));

masterRouter.put('/config', ah(async (req: Request, res) => {
  const body = z.object({ priceCents: z.number().int().optional(), trialDays: z.number().int().optional() }).parse(req.body);
  const before = await getSettings();
  const after = await settingsErr(() => updateSettings(body));
  await audit('master.config', { req, meta: { before, after } });
  res.json(after);
}));
