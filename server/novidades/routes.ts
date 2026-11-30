import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { ah, badRequest, HttpError } from '../lib/http.js';
import { audit } from '../lib/audit.js';
import { requireAuth } from '../auth/session.js';
import { effectiveStatus, getSubscription } from '../billing/service.js';

/**
 * Novidades (modelo do MCKBOT, só texto): o Master publica avisos e eles aparecem como pop-up para os usuários logados.
 *  - masterNovidadesRouter: /api/master/novidades (já protegido por requireSuperAdmin);
 *  - novidadesRouter: /api/novidades (usuário logado): avisos que valem para ele e ainda não foram fechados; marcação de visto.
 * Cada aviso aparece até a pessoa fechar (dismissedAt); "visto" (seenAt) é gravado na primeira exibição.
 */
export const AUDIENCES = ['TODOS', 'TRIAL', 'ATIVOS', 'VENCIDOS'] as const;
const DAY = 86400_000;

/** "AAAA-MM-DDTHH:mm" (campo datetime-local, horário de Brasília) ou ISO com fuso. */
export function parseSpDateTime(v: string | null | undefined): Date | null {
  if (!v) return null;
  const s = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? `${v}:00-03:00` : /^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00-03:00` : v;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}
/** Data para o campo datetime-local, no horário de Brasília (UTC−3). */
export const toSpLocalInput = (d: Date) => new Date(d.getTime() - 3 * 3600_000).toISOString().slice(0, 16);

/** Só https:// ou caminho do próprio app ("/…", nunca "//"). */
export function safeLink(raw: string): string | null {
  const v = raw.trim();
  if (/^\/(?!\/)[^\s]*$/.test(v)) return v;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch { return null; }
}

export function audienceMatches(audience: string, status: string) {
  if (audience === 'TODOS' || status === 'MASTER') return true;
  if (audience === 'TRIAL') return status === 'TRIAL';
  if (audience === 'ATIVOS') return status === 'ATIVA';
  if (audience === 'VENCIDOS') return status === 'VENCIDA' || status === 'BLOQUEADA';
  return false;
}

export function announcementState(a: { active: boolean; startsAt: Date; endsAt: Date }, now = new Date()) {
  if (!a.active) return 'INATIVA';
  if (a.startsAt > now) return 'AGENDADA';
  if (a.endsAt <= now) return 'ENCERRADA';
  return 'NO_AR';
}

// ======================= Master =======================
export const masterNovidadesRouter = Router();

const optText = (max: number) => z.string().max(max).optional().nullable().transform((v) => (v ?? '').trim() || null);
const annSchema = z.object({
  title: z.string().trim().min(1, 'Informe o título.').max(120, 'Título com no máximo 120 caracteres.'),
  body: z.string().trim().min(1, 'Escreva o texto do aviso.').max(1500, 'Texto com no máximo 1500 caracteres.'),
  linkUrl: optText(500),
  linkLabel: optText(40),
  audience: z.enum(AUDIENCES).default('TODOS'),
  startsAt: z.string().max(40).optional().nullable(),
  endsAt: z.string().max(40).optional().nullable(),
  active: z.boolean().default(true),
});

function annData(raw: unknown) {
  const b = annSchema.parse(raw);
  const startsAt = b.startsAt ? parseSpDateTime(b.startsAt) : new Date();
  const endsAt = b.endsAt ? parseSpDateTime(b.endsAt) : new Date((startsAt ?? new Date()).getTime() + 30 * DAY);
  if (!startsAt || !endsAt) throw badRequest('Datas inválidas. Use dia e hora (horário de Brasília).');
  if (endsAt.getTime() <= startsAt.getTime()) throw badRequest('O fim precisa ser depois do início.');
  let linkUrl: string | null = null;
  if (b.linkUrl) {
    linkUrl = safeLink(b.linkUrl);
    if (!linkUrl) throw badRequest('Link inválido: use um endereço https:// ou um caminho do app começando com /.');
  }
  return { title: b.title, body: b.body, linkUrl, linkLabel: linkUrl ? (b.linkLabel ?? 'Saiba mais') : null, audience: b.audience, startsAt, endsAt, active: b.active };
}

type Ann = Awaited<ReturnType<typeof prisma.announcement.findUniqueOrThrow>>;
async function statsFor(ids: string[]) {
  const out = new Map<string, { vistos: number; fechados: number }>();
  if (!ids.length) return out;
  const rows = await prisma.announcementView.findMany({ where: { announcementId: { in: ids } }, select: { announcementId: true, dismissedAt: true } });
  for (const r of rows) {
    const s = out.get(r.announcementId) ?? { vistos: 0, fechados: 0 };
    s.vistos++;
    if (r.dismissedAt) s.fechados++;
    out.set(r.announcementId, s);
  }
  return out;
}
const masterView = (a: Ann, st?: { vistos: number; fechados: number }) => ({
  id: a.id, title: a.title, body: a.body, linkUrl: a.linkUrl, linkLabel: a.linkLabel, audience: a.audience,
  startsAt: a.startsAt.toISOString(), endsAt: a.endsAt.toISOString(), startsAtLocal: toSpLocalInput(a.startsAt), endsAtLocal: toSpLocalInput(a.endsAt),
  active: a.active, state: announcementState(a), createdAt: a.createdAt.toISOString(), stats: st ?? { vistos: 0, fechados: 0 },
});
async function findAnn(id: string) {
  const a = await prisma.announcement.findUnique({ where: { id } });
  if (!a) throw new HttpError(404, 'Novidade não encontrada');
  return a;
}

masterNovidadesRouter.get('/', ah(async (_req, res) => {
  const items = await prisma.announcement.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
  const st = await statsFor(items.map((a) => a.id));
  res.json({ items: items.map((a) => masterView(a, st.get(a.id))), audiences: AUDIENCES });
}));

masterNovidadesRouter.post('/', ah(async (req, res) => {
  const d = annData(req.body);
  const a = await prisma.announcement.create({ data: { ...d, createdBy: req.auth!.userId } });
  await audit('master.announcement.create', { req, meta: { id: a.id, title: a.title, audience: a.audience } });
  res.status(201).json(masterView(a));
}));

masterNovidadesRouter.put('/:id', ah(async (req, res) => {
  await findAnn(req.params.id);
  const d = annData(req.body);
  const a = await prisma.announcement.update({ where: { id: req.params.id }, data: d });
  await audit('master.announcement.update', { req, meta: { id: a.id, title: a.title, audience: a.audience, active: a.active } });
  res.json(masterView(a, (await statsFor([a.id])).get(a.id)));
}));

masterNovidadesRouter.post('/:id/active', ah(async (req, res) => {
  const { active } = z.object({ active: z.boolean() }).parse(req.body);
  await findAnn(req.params.id);
  const a = await prisma.announcement.update({ where: { id: req.params.id }, data: { active } });
  await audit(active ? 'master.announcement.activate' : 'master.announcement.deactivate', { req, meta: { id: a.id, title: a.title } });
  res.json(masterView(a, (await statsFor([a.id])).get(a.id)));
}));

masterNovidadesRouter.delete('/:id', ah(async (req, res) => {
  const a = await findAnn(req.params.id);
  await prisma.announcementView.deleteMany({ where: { announcementId: a.id } });
  await prisma.announcement.delete({ where: { id: a.id } });
  await audit('master.announcement.delete', { req, meta: { id: a.id, title: a.title } });
  res.json({ ok: true });
}));

// ======================= Usuário logado =======================
export const novidadesRouter = Router();
novidadesRouter.use(requireAuth);

novidadesRouter.get('/', ah(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const now = new Date();
  const userId = req.auth!.userId;
  const status = req.auth!.isSuperAdmin ? 'MASTER' : effectiveStatus(await getSubscription(userId), now);
  const list = await prisma.announcement.findMany({
    where: { active: true, startsAt: { lte: now }, endsAt: { gt: now }, views: { none: { userId, dismissedAt: { not: null } } } },
    orderBy: { startsAt: 'desc' }, take: 20,
  });
  const items = list.filter((a) => audienceMatches(a.audience, status)).slice(0, 5)
    .map((a) => ({ id: a.id, title: a.title, body: a.body, linkUrl: a.linkUrl, linkLabel: a.linkLabel, startsAt: a.startsAt.toISOString() }));
  res.json({ items });
}));

/** Marca como visto (primeira exibição) e, com dismiss=true, como fechado (não aparece mais). */
novidadesRouter.post('/:id/visto', ah(async (req, res) => {
  const { dismiss } = z.object({ dismiss: z.boolean().default(false) }).parse(req.body ?? {});
  const a = await prisma.announcement.findUnique({ where: { id: req.params.id }, select: { id: true } });
  if (!a) throw new HttpError(404, 'Novidade não encontrada');
  const userId = req.auth!.userId;
  const now = new Date();
  try {
    await prisma.announcementView.upsert({
      where: { announcementId_userId: { announcementId: a.id, userId } },
      create: { announcementId: a.id, userId, seenAt: now, dismissedAt: dismiss ? now : null },
      update: dismiss ? { dismissedAt: now } : {},
    });
  } catch (e: any) {
    if (e?.code !== 'P2002') throw e;
    if (dismiss) await prisma.announcementView.updateMany({ where: { announcementId: a.id, userId }, data: { dismissedAt: now } });
  }
  res.json({ ok: true });
}));
