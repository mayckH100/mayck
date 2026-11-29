import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { ah, badRequest, HttpError } from '../lib/http.js';
import { maskCelular } from '../lib/celular.js';
import { requireSuperAdmin } from '../auth/session.js';
import { effectiveStatus, getSettings, lastPayment, renew, setBlocked, updateSettings, SettingsError, startTrial } from '../billing/service.js';

/**
 * Painel Master (só SUPERADMIN_EMAILS): assinantes, busca, renovar +1 mês, bloquear/desbloquear,
 * preço e dias de teste, totais (assinantes ativos e receita do mês).
 */
export const masterRouter = Router();
masterRouter.use(requireSuperAdmin);

/** Início do mês corrente no horário de Brasília (UTC−3, sem horário de verão desde 2019). */
export function monthStartSP(now = new Date()) {
  const sp = new Date(now.getTime() - 3 * 3600_000);
  return new Date(Date.UTC(sp.getUTCFullYear(), sp.getUTCMonth(), 1, 3, 0, 0));
}

async function revenueSince(from: Date) {
  const evs = await prisma.billingEvent.findMany({ where: { createdAt: { gte: from }, kind: { in: ['MP', 'MP_ESTORNO'] } }, select: { kind: true, amountCents: true } });
  return evs.reduce((t, e) => t + (e.kind === 'MP' ? 1 : -1) * (e.amountCents ?? 0), 0);
}

masterRouter.get('/resumo', ah(async (_req, res) => {
  const now = new Date();
  const subs = await prisma.subscription.findMany({ where: { user: { isSuperAdmin: false } }, select: { status: true, validUntil: true } });
  const count = { TRIAL: 0, ATIVA: 0, VENCIDA: 0, BLOQUEADA: 0 } as Record<string, number>;
  for (const s of subs) count[effectiveStatus(s, now)]++;
  const from = monthStartSP(now);
  res.json({ totals: { assinantesAtivos: count.ATIVA, emTeste: count.TRIAL, vencidas: count.VENCIDA, bloqueadas: count.BLOQUEADA, total: subs.length, receitaMesCents: await revenueSince(from), mesDesde: from.toISOString() }, settings: await getSettings() });
}));

const STATUS = ['TRIAL', 'ATIVA', 'VENCIDA', 'BLOQUEADA'] as const;
masterRouter.get('/assinantes', ah(async (req, res) => {
  const q = z.object({ q: z.string().trim().max(100).optional(), status: z.enum(STATUS).optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
  // Busca sem diferenciar maiúsculas/acentos, igual em PostgreSQL e SQLite (filtro em memória; base pequena).
  const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const term = q.q ? norm(q.q) : '';
  const users = (await prisma.user.findMany({ include: { subscription: true }, orderBy: { createdAt: 'desc' }, take: 5000 }))
    .filter((u) => !term || norm(u.email).includes(term) || norm(u.name).includes(term));
  const now = new Date();
  let rows = await Promise.all(users.map(async (u) => {
    const sub = u.subscription ?? (u.isSuperAdmin ? null : await startTrial(u.id, u.createdAt));
    return {
      id: u.id, name: u.name, email: u.email, celular: maskCelular(u.celular), master: u.isSuperAdmin, createdAt: u.createdAt.toISOString(),
      status: u.isSuperAdmin ? 'MASTER' : effectiveStatus(sub!, now), validUntil: sub?.validUntil.toISOString() ?? null,
      lastPayment: await lastPayment(u.id),
    };
  }));
  if (q.status) rows = rows.filter((r) => r.status === q.status);
  const PAGE = 50;
  res.json({ total: rows.length, page: q.page, pageSize: PAGE, items: rows.slice((q.page - 1) * PAGE, q.page * PAGE) });
}));

const userOr404 = async (id: string) => {
  const u = await prisma.user.findUnique({ where: { id } });
  if (!u) throw new HttpError(404, 'Assinante não encontrado');
  return u;
};

masterRouter.post('/assinantes/:id/renovar', ah(async (req, res) => {
  const u = await userOr404(req.params.id);
  if (u.isSuperAdmin) throw badRequest('Conta Master não precisa de renovação.');
  const r = await renew(u.id, { source: 'MANUAL', actorUserId: req.auth!.userId });
  res.json({ ok: true, validUntil: r.subscription?.validUntil.toISOString() });
}));

masterRouter.post('/assinantes/:id/bloquear', ah(async (req, res) => {
  const { blocked } = z.object({ blocked: z.boolean() }).parse(req.body);
  const u = await userOr404(req.params.id);
  if (u.isSuperAdmin) throw badRequest('Conta Master não pode ser bloqueada por aqui.');
  await setBlocked(u.id, blocked, req.auth!.userId);
  res.json({ ok: true, blocked });
}));

masterRouter.put('/config', ah(async (req, res) => {
  const body = z.object({ priceCents: z.number().int().optional(), trialDays: z.number().int().optional() }).parse(req.body);
  try { res.json(await updateSettings(body)); } catch (e) {
    if (e instanceof SettingsError) throw badRequest(e.message);
    throw e;
  }
}));
