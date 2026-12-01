import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { ah, badRequest, HttpError, notFound } from '../lib/http.js';
import { audit } from '../lib/audit.js';
import { maskSecret } from '../lib/crypto.js';
import { checkMpCredential } from '../billing/mercadopago.js';
import {
  PRODUCTS, PLAN_PRODUCTS, CYCLES, type Product, type PlanProduct, type SubStatus, SettingsError,
  effectiveStatus, getSettings, getSubscription, getWebhookSecret, updateSettings,
  renew, block, unblock, activateManual, setValidUntil,
} from '../billing/service.js';
import { PLAN_MODULES, planApps, type PlanCatalog } from '../billing/planCatalog.js';
import { getRotasConfig, updateRotasConfig, validateRotasInput, valorMesRotas, startRotasTrial } from '../billing/rotasProduto.js';
import { COUPON_CYCLES, COUPON_PRODUCTS, CODE_RE, MIN_FINAL_CENTS, normalizeCode } from '../billing/coupons.js';
import { DEFAULT_SITE, getSiteSettings, updateSiteSettings } from '../lib/site-settings.js';
import { backupDestinations, backupFileName, createBackupFile, runBackup } from '../lib/backup.js';
import { masterAnnouncementsRouter } from './announcements.js';
import { masterReferralList } from '../billing/referrals.js';
import { mckUsageReport } from '../ai/mckQuota.js';
import { mckIaProviders } from '../ai/mckIa.js';

/**
 * Painel Master (superadmin da plataforma). Montado em /api/master com requireSuperAdmin.
 */
export const masterRouter = Router();

// Avisos com imagem (pop-up para os clientes): CRUD + upload da imagem.
masterRouter.use('/announcements', masterAnnouncementsRouter);

const TZ = 'America/Sao_Paulo';
const monthKey = (d: Date) => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit' }).formatToParts(d);
  return `${parts.find((p) => p.type === 'year')!.value}-${parts.find((p) => p.type === 'month')!.value}`;
};
const lastMonths = (n: number, now = new Date()) => {
  const [y, m] = monthKey(now).split('-').map(Number);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 15));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
};

const PAGE_SIZE = 20;
const pageOf = (req: Request) => Math.max(1, Math.floor(Number(req.query.page) || 1));
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

function subView(s: { product: string; status: string; cycle: string; validUntil: Date; source: string }) {
  const status = effectiveStatus(s);
  return { product: s.product, status, active: status === 'ATIVA' || status === 'TRIAL', cycle: s.cycle, validUntil: s.validUntil.toISOString(), source: s.source };
}

function paymentView(e: { id: string; orgId: string; product: string; kind: string; cycle: string | null; amountCents: number | null; mpPaymentId: string | null; actorUserId: string | null; prevValidUntil: Date | null; newValidUntil: Date | null; createdAt: Date }, orgNames?: Map<string, string>) {
  return {
    id: e.id, orgId: e.orgId, orgName: orgNames?.get(e.orgId) ?? null, product: e.product, kind: e.kind, cycle: e.cycle,
    amountCents: e.amountCents, mpPaymentId: e.mpPaymentId, actorUserId: e.actorUserId,
    prevValidUntil: iso(e.prevValidUntil), newValidUntil: iso(e.newValidUntil), createdAt: e.createdAt.toISOString(),
  };
}

async function orgNameMap(ids: string[]) {
  const orgs = await prisma.organization.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
  return new Map(orgs.map((o) => [o.id, o.name]));
}

/** Garante que toda organização tenha as assinaturas (cria TRIAL sob demanda, como no app). */
async function ensureSubs(orgIds: string[]) {
  const existing = await prisma.subscription.findMany({ where: { orgId: { in: orgIds } }, select: { orgId: true, product: true } });
  const have = new Set(existing.map((s) => `${s.orgId}|${s.product}`));
  for (const o of orgIds) for (const p of PRODUCTS) if (!have.has(`${o}|${p}`)) await getSubscription(o, p);
}

// ---------- Dashboard ----------
masterRouter.get('/dashboard', ah(async (_req, res) => {
  const totalClients = await prisma.organization.count();
  await ensureSubs((await prisma.organization.findMany({ select: { id: true } })).map((o) => o.id));
  const subs = await prisma.subscription.findMany();
  const empty = () => ({ ATIVA: 0, TRIAL: 0, VENCIDA: 0, BLOQUEADA: 0 } as Record<SubStatus, number>);
  const byProduct = Object.fromEntries([...PRODUCTS, 'ROTAS'].map((p) => [p, empty()])) as Record<Product | 'ROTAS', Record<SubStatus, number>>;
  const totals = empty();
  const { prices } = await getSettings();
  let mrrCents = 0;
  // v1.62.0: MCK ROTAS no MRR = veículos ativos × preço por veículo de cada empresa com o ROTAS ativo (pago).
  const rotasCfg = await getRotasConfig();
  const rotasAtivas = subs.filter((s) => s.product === 'ROTAS' && effectiveStatus(s) === 'ATIVA').map((s) => s.orgId);
  if (rotasAtivas.length) {
    const vs = await prisma.frotaVeiculo.groupBy({ by: ['orgId'], where: { orgId: { in: rotasAtivas }, status: 'ATIVO' }, _count: { _all: true } });
    for (const v of vs) mrrCents += valorMesRotas(v._count._all, rotasCfg.priceCents);
  }
  for (const s of subs) {
    const st = effectiveStatus(s);
    if (byProduct[s.product as Product | 'ROTAS']) byProduct[s.product as Product | 'ROTAS'][st]++;
    totals[st]++;
    if (st === 'ATIVA' && (PRODUCTS as readonly string[]).includes(s.product)) {
      const p = prices[s.product as Product];
      mrrCents += s.cycle === 'ANUAL' ? p.ANUAL / 12 : p.MENSAL;
    }
  }
  const paid = await prisma.billingEvent.findMany({ where: { kind: 'MP', amountCents: { not: null } }, orderBy: { createdAt: 'desc' } });
  const months = lastMonths(12);
  const byMonth = new Map(months.map((m) => [m, 0]));
  let revenueTotalCents = 0;
  for (const e of paid) {
    revenueTotalCents += e.amountCents!;
    const k = monthKey(e.createdAt);
    if (byMonth.has(k)) byMonth.set(k, byMonth.get(k)! + e.amountCents!);
  }
  const last10 = paid.slice(0, 10);
  const names = await orgNameMap(last10.map((e) => e.orgId));
  res.json({
    totalClients,
    byProduct,
    totals, // soma das assinaturas (por produto) em cada status
    revenueMonthCents: byMonth.get(months[months.length - 1]) ?? 0,
    revenueTotalCents,
    mrrCents: Math.round(mrrCents),
    revenueByMonth: months.map((month) => ({ month, amountCents: byMonth.get(month)! })),
    lastPayments: last10.map((e) => paymentView(e, names)),
  });
}));

// ---------- Vencimentos (números por produto + listas para contato rápido) ----------
const WEEK = 7 * 24 * 60 * 60 * 1000;
const PRODUCT_NAME: Record<Product, string> = { MCKBOT: 'MCKBOT', MCKMENSAGEM: 'MCK Mensagens' };
/** Link wa.me com mensagem pronta; telefone BR sem DDI recebe 55. */
export function waLink(phone: string | null | undefined, text: string): string | null {
  let d = String(phone ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  if (d.length < 12 || d.length > 13) return null;
  return `https://wa.me/${d}?text=${encodeURIComponent(text)}`;
}
const dayBR = (d: Date) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);

masterRouter.get('/renewals', ah(async (_req, res) => {
  const now = new Date();
  await ensureSubs((await prisma.organization.findMany({ select: { id: true } })).map((o) => o.id));
  const subs = await prisma.subscription.findMany({ where: { product: { in: [...PRODUCTS] } } });
  const empty = () => ({ ativas: 0, emTeste: 0, vencendo7d: 0, vencidas: 0, bloqueadas: 0 });
  const counts = Object.fromEntries(PRODUCTS.map((p) => [p, empty()])) as Record<Product, ReturnType<typeof empty>>;
  const soon: typeof subs = [];
  const recent: typeof subs = [];
  for (const s of subs) {
    const st = effectiveStatus(s, now);
    const c = counts[s.product as Product];
    if (st === 'ATIVA') c.ativas++;
    else if (st === 'TRIAL') c.emTeste++;
    else if (st === 'VENCIDA') c.vencidas++;
    else c.bloqueadas++;
    const t = s.validUntil.getTime();
    if ((st === 'ATIVA' || st === 'TRIAL') && t <= now.getTime() + WEEK) { c.vencendo7d++; soon.push(s); }
    if (t <= now.getTime() && t >= now.getTime() - WEEK) recent.push(s);
  }
  soon.sort((a, b) => a.validUntil.getTime() - b.validUntil.getTime());
  recent.sort((a, b) => b.validUntil.getTime() - a.validUntil.getTime());
  const orgIds = [...new Set([...soon, ...recent].map((s) => s.orgId))];
  const [orgs, owners] = await Promise.all([
    prisma.organization.findMany({ where: { id: { in: orgIds } }, select: { id: true, name: true } }),
    prisma.membership.findMany({ where: { orgId: { in: orgIds }, role: 'OWNER' }, orderBy: { createdAt: 'asc' }, include: { user: { select: { name: true, email: true, celular: true, phone: true } } } }),
  ]);
  const orgName = new Map(orgs.map((o) => [o.id, o.name]));
  const ownerOfOrg = new Map<string, (typeof owners)[number]['user']>();
  for (const m of owners) if (!ownerOfOrg.has(m.orgId)) ownerOfOrg.set(m.orgId, m.user);
  const item = (s: (typeof subs)[number], past: boolean) => {
    const o = ownerOfOrg.get(s.orgId);
    const phone = o?.celular ?? o?.phone ?? null;
    const prod = PRODUCT_NAME[s.product as Product];
    const status = effectiveStatus(s, now);
    const text = past
      ? `Olá${o?.name ? `, ${o.name.split(' ')[0]}` : ''}! Aqui é da MCK Desenvolvimento. Vimos que o ${prod} da ${orgName.get(s.orgId) ?? 'sua empresa'} venceu em ${dayBR(s.validUntil)}. Podemos ajudar a renovar?`
      : `Olá${o?.name ? `, ${o.name.split(' ')[0]}` : ''}! Aqui é da MCK Desenvolvimento. O ${status === 'TRIAL' ? 'teste grátis' : 'plano'} do ${prod} da ${orgName.get(s.orgId) ?? 'sua empresa'} vence em ${dayBR(s.validUntil)}. Podemos ajudar a renovar?`;
    return {
      orgId: s.orgId, orgName: orgName.get(s.orgId) ?? null, ownerName: o?.name ?? null, ownerEmail: o?.email ?? null, phone,
      product: s.product, status, validUntil: s.validUntil.toISOString(), whatsappUrl: waLink(phone, text),
    };
  };
  res.json({
    generatedAt: now.toISOString(),
    counts,
    expiringThisWeek: soon.slice(0, 200).map((s) => item(s, false)),
    expiredLast7Days: recent.slice(0, 200).map((s) => item(s, true)),
  });
}));

// ---------- Clientes ----------
async function ownerOf(orgId: string) {
  const m = await prisma.membership.findFirst({ where: { orgId, role: 'OWNER' }, orderBy: { createdAt: 'asc' }, include: { user: true } });
  return m ? { id: m.user.id, name: m.user.name, email: m.user.email, disabled: !!m.user.disabledAt } : null;
}

async function clientSummary(org: { id: string; name: string; createdAt: Date; plan: string }) {
  const [owner, subs, channels, messages, users, lastPay] = await Promise.all([
    ownerOf(org.id),
    prisma.subscription.findMany({ where: { orgId: org.id }, orderBy: { product: 'asc' } }),
    prisma.channel.count({ where: { orgId: org.id } }),
    prisma.message.count({ where: { orgId: org.id } }),
    prisma.membership.count({ where: { orgId: org.id } }),
    prisma.billingEvent.findFirst({ where: { orgId: org.id, kind: 'MP' }, orderBy: { createdAt: 'desc' } }),
  ]);
  return {
    id: org.id, name: org.name, createdAt: org.createdAt.toISOString(), owner,
    subscriptions: subs.map(subView), channels, messages, users,
    lastPayment: lastPay ? paymentView(lastPay) : null,
  };
}

const STATUS = ['ATIVA', 'TRIAL', 'VENCIDA', 'BLOQUEADA'] as const;
masterRouter.get('/clients', ah(async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const status = STATUS.includes(req.query.status as any) ? (req.query.status as SubStatus) : null;
  const product = (PRODUCTS as readonly string[]).includes(String(req.query.product)) ? (req.query.product as Product) : null;
  const page = pageOf(req);
  const where = q
    ? { OR: [{ name: { contains: q } }, { id: q }, { memberships: { some: { user: { OR: [{ email: { contains: q.toLowerCase() } }, { name: { contains: q } }] } } } }] }
    : {};
  let orgs = await prisma.organization.findMany({ where, orderBy: { createdAt: 'desc' }, select: { id: true, name: true, createdAt: true, plan: true } });
  await ensureSubs(orgs.map((o) => o.id));
  if (status || product) {
    const subs = await prisma.subscription.findMany({ where: { orgId: { in: orgs.map((o) => o.id) }, ...(product ? { product } : {}) } });
    const ok = new Set(subs.filter((s) => !status || effectiveStatus(s) === status).map((s) => s.orgId));
    orgs = orgs.filter((o) => ok.has(o.id));
  }
  const total = orgs.length;
  const slice = orgs.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  res.json({ items: await Promise.all(slice.map(clientSummary)), total, page, pageSize: PAGE_SIZE });
}));

masterRouter.get('/clients/:orgId', ah(async (req, res) => {
  const org = await prisma.organization.findUnique({ where: { id: req.params.orgId } });
  if (!org) throw notFound('Cliente');
  await ensureSubs([org.id]);
  const [summary, members, events, auditLog] = await Promise.all([
    clientSummary(org),
    prisma.membership.findMany({ where: { orgId: org.id }, include: { user: true }, orderBy: { createdAt: 'asc' } }),
    prisma.billingEvent.findMany({ where: { orgId: org.id }, orderBy: { createdAt: 'desc' }, take: 200 }),
    prisma.auditLog.findMany({ where: { orgId: org.id }, orderBy: { createdAt: 'desc' }, take: 50 }),
  ]);
  res.json({
    ...summary,
    timezone: org.timezone,
    members: members.map((m) => ({ userId: m.user.id, name: m.user.name, email: m.user.email, role: m.role, isSuperAdmin: m.user.isSuperAdmin, disabled: !!m.user.disabledAt, joinedAt: m.createdAt.toISOString() })),
    billingEvents: events.map((e) => paymentView(e)),
    audit: auditLog.map(auditView),
  });
}));

const actionSchema = z.object({
  action: z.enum(['renew', 'set-date', 'block', 'unblock', 'activate', 'deactivate']),
  // v1.62.0: 'ROTAS' = assinatura do MCK ROTAS (as mesmas ações: bloquear/liberar, renovar, ativar, vencimento/estender teste).
  product: z.enum(['MCKBOT', 'MCKMENSAGEM', 'COMBO', 'ROTAS']),
  cycle: z.enum(['MENSAL', 'ANUAL']).optional(),
  validUntil: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
  reason: z.string().trim().max(500).optional(),
});
masterRouter.post('/clients/:orgId/actions', ah(async (req, res) => {
  const org = await prisma.organization.findUnique({ where: { id: req.params.orgId } });
  if (!org) throw notFound('Cliente');
  const body = actionSchema.parse(req.body);
  const actor = req.auth!.userId;
  const cycle = body.cycle ?? 'MENSAL';
  // MCK ROTAS: a assinatura não nasce sozinha; a ação do Master cria o teste antes (e o histórico mostra os dois).
  if (body.product === 'ROTAS') await startRotasTrial(org.id, actor);
  switch (body.action) {
    case 'renew': await renew(org.id, body.product, cycle, { source: 'MANUAL', actorUserId: actor }); break;
    case 'activate': await activateManual(org.id, body.product, cycle, actor); break;
    case 'set-date': {
      if (!body.validUntil) throw badRequest('Informe validUntil');
      // Data sem hora: vale até o fim do dia (horário de Brasília).
      const d = /^\d{4}-\d{2}-\d{2}$/.test(body.validUntil) ? new Date(`${body.validUntil}T23:59:59-03:00`) : new Date(body.validUntil);
      if (Number.isNaN(d.getTime())) throw badRequest('Data inválida');
      await setValidUntil(org.id, body.product, d, actor);
      break;
    }
    case 'block': case 'deactivate': await block(org.id, body.product, actor); break;
    case 'unblock': await unblock(org.id, body.product, actor); break;
  }
  await audit(req, `master.client.${body.action}`, { orgId: org.id, entity: 'subscription', entityId: org.id, meta: { product: body.product, cycle: body.cycle, validUntil: body.validUntil, reason: body.reason } });
  const subs = await prisma.subscription.findMany({ where: { orgId: org.id }, orderBy: { product: 'asc' } });
  res.json({ ok: true, subscriptions: subs.map(subView) });
}));

// ---------- v1.62.0: Master central — todas as empresas de todos os apps ----------
/** Apps (colunas) da lista única: MCKBOT, MCK Mensagens, Plano Completo (MCK ERP) e MCK ROTAS. */
export const APPS_MASTER = ['MCKBOT', 'MCKMENSAGEM', 'COMBO', 'ROTAS'] as const;
type AppMaster = (typeof APPS_MASTER)[number];
type StatusApp = SubStatus | 'SEM';
interface ColunaApp { status: StatusApp; plano: string | null; valorMensalCents: number | null; validUntil: string | null; ciclo: string | null; veiculos?: number }

/** Status do Plano Completo a partir das duas assinaturas (o pior dos dois manda). */
function statusCombo(a: StatusApp, b: StatusApp): StatusApp {
  for (const st of ['SEM', 'BLOQUEADA', 'VENCIDA', 'TRIAL'] as const) if (a === st || b === st) return st;
  return 'ATIVA';
}

masterRouter.get('/empresas', ah(async (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const app = (APPS_MASTER as readonly string[]).includes(String(req.query.app)) ? (req.query.app as AppMaster) : null;
  const status = ([...STATUS, 'SEM'] as string[]).includes(String(req.query.status)) ? (req.query.status as StatusApp) : null;
  const page = pageOf(req);
  const where = q
    ? { OR: [{ name: { contains: q } }, { id: q }, { memberships: { some: { user: { OR: [{ email: { contains: q.toLowerCase() } }, { name: { contains: q } }] } } } }] }
    : {};
  const orgs = await prisma.organization.findMany({ where, orderBy: { createdAt: 'desc' }, select: { id: true, name: true, createdAt: true } });
  const ids = orgs.map((o) => o.id);
  await ensureSubs(ids); // MCKBOT e MCK Mensagens: teste sob demanda, como sempre (o MCK ROTAS não nasce sozinho)
  const now = new Date();
  const [subs, owners, frota, pagos, st, rotasCfg] = await Promise.all([
    prisma.subscription.findMany({ where: { orgId: { in: ids } } }),
    prisma.membership.findMany({ where: { orgId: { in: ids }, role: 'OWNER' }, orderBy: { createdAt: 'asc' }, include: { user: { select: { name: true, email: true, disabledAt: true } } } }),
    prisma.frotaVeiculo.groupBy({ by: ['orgId'], where: { orgId: { in: ids }, status: 'ATIVO' }, _count: { _all: true } }),
    // Último plano pago (Mercado Pago ou ativação/renovação manual com ciclo) de cada empresa: MCKBOT, MCKMENSAGEM ou COMBO.
    prisma.billingEvent.findMany({ where: { orgId: { in: ids }, product: { in: [...PLAN_PRODUCTS] }, OR: [{ kind: 'MP' }, { kind: 'MANUAL', cycle: { not: null } }] }, orderBy: { createdAt: 'desc' }, select: { orgId: true, product: true, cycle: true } }),
    getSettings(),
    getRotasConfig(),
  ]);
  const subsDe = new Map<string, typeof subs>();
  for (const x of subs) { const l = subsDe.get(x.orgId) ?? []; l.push(x); subsDe.set(x.orgId, l); }
  const donoDe = new Map<string, (typeof owners)[number]['user']>();
  for (const m of owners) if (!donoDe.has(m.orgId)) donoDe.set(m.orgId, m.user);
  const veicDe = new Map(frota.map((v) => [v.orgId, v._count._all]));
  const ultimoPago = new Map<string, { product: string; cycle: string | null }>();
  for (const e of pagos) if (!ultimoPago.has(e.orgId)) ultimoPago.set(e.orgId, e);
  const mensal = (code: PlanProduct, ciclo: string | null) => (ciclo === 'ANUAL' ? Math.round(st.prices[code].ANUAL / 12) : st.prices[code].MENSAL);
  const cicloNome = (c: string | null) => (c === 'ANUAL' ? 'anual' : 'mensal');

  const linhas = orgs.map((o) => {
    const l = subsDe.get(o.id) ?? [];
    const sub = (p: string) => l.find((x) => x.product === p);
    const stOf = (p: string): StatusApp => { const x = sub(p); return x ? effectiveStatus(x, now) : 'SEM'; };
    const pago = ultimoPago.get(o.id);
    const noCombo = pago?.product === 'COMBO';
    const col = (p: Product): ColunaApp => {
      const x = sub(p);
      const status = stOf(p);
      const plano = status === 'SEM' ? null : status === 'TRIAL' ? 'Teste grátis' : noCombo ? `Dentro do ${st.plans.COMBO.name}` : `${st.plans[p].name} ${cicloNome(x?.cycle ?? null)}`;
      return { status, plano, valorMensalCents: status === 'SEM' || status === 'TRIAL' || noCombo ? null : mensal(p, x?.cycle ?? null), validUntil: x ? x.validUntil.toISOString() : null, ciclo: x?.cycle ?? null };
    };
    const comboSt = statusCombo(stOf('MCKBOT'), stOf('MCKMENSAGEM'));
    const comboVence = [sub('MCKBOT'), sub('MCKMENSAGEM')].filter(Boolean).map((x) => x!.validUntil.getTime());
    const combo: ColunaApp = {
      status: comboSt,
      plano: noCombo ? `${st.plans.COMBO.name} ${cicloNome(pago!.cycle)}` : comboSt === 'TRIAL' ? 'Teste grátis' : null,
      valorMensalCents: noCombo && comboSt === 'ATIVA' ? mensal('COMBO', pago!.cycle) : null,
      validUntil: comboVence.length ? new Date(Math.min(...comboVence)).toISOString() : null, ciclo: noCombo ? pago!.cycle : null,
    };
    // Sem compra do Plano Completo, ter os dois apps pagos à parte não é "Plano Completo ativo": mostra sem plano.
    if (!noCombo && combo.status === 'ATIVA') combo.status = 'SEM';
    const rs = sub('ROTAS');
    const veiculos = veicDe.get(o.id) ?? 0;
    const rotasSt = stOf('ROTAS');
    const rotas: ColunaApp = {
      status: rotasSt, plano: rotasSt === 'SEM' ? null : rotasSt === 'TRIAL' ? 'Teste grátis' : `${rotasCfg.name} por veículo`,
      valorMensalCents: rotasSt === 'SEM' ? null : valorMesRotas(veiculos, rotasCfg.priceCents), validUntil: rs ? rs.validUntil.toISOString() : null, ciclo: rs?.cycle ?? null, veiculos,
    };
    const dono = donoDe.get(o.id);
    const apps: Record<AppMaster, ColunaApp> = { MCKBOT: col('MCKBOT'), MCKMENSAGEM: col('MCKMENSAGEM'), COMBO: combo, ROTAS: rotas };
    // Valor mensal da empresa: só o que está pago (ATIVA). Plano Completo substitui MCKBOT + MCK Mensagens.
    const totalMensalCents = (Object.values(apps) as ColunaApp[]).reduce((t, c) => t + (c.status === 'ATIVA' && c.valorMensalCents ? c.valorMensalCents : 0), 0);
    return {
      id: o.id, name: o.name, createdAt: o.createdAt.toISOString(),
      owner: dono ? { name: dono.name, email: dono.email, disabled: !!dono.disabledAt } : null,
      apps, totalMensalCents,
    };
  });
  const filtradas = linhas.filter((r) => {
    if (!app && !status) return true;
    const cols = app ? [r.apps[app]] : (Object.values(r.apps) as ColunaApp[]);
    return cols.some((c) => (status ? c.status === status : c.status !== 'SEM'));
  });
  const total = filtradas.length;
  res.json({
    items: filtradas.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), total, page, pageSize: PAGE_SIZE,
    apps: APPS_MASTER.map((id) => ({ id, name: id === 'ROTAS' ? rotasCfg.name : st.plans[id].name })),
    rotas: { precoVeiculoCents: rotasCfg.priceCents },
  });
}));

// ---------- Usuários ----------
masterRouter.post('/users/:userId', ah(async (req, res) => {
  const body = z.object({ disabled: z.boolean().optional(), isSuperAdmin: z.boolean().optional() }).parse(req.body);
  const user = await prisma.user.findUnique({ where: { id: req.params.userId } });
  if (!user) throw notFound('Usuário');
  const self = user.id === req.auth!.userId;
  if (self && body.isSuperAdmin === false) throw new HttpError(400, 'Você não pode remover o seu próprio acesso de superadmin');
  if (self && body.disabled === true) throw new HttpError(400, 'Você não pode desativar a sua própria conta');
  const data: { disabledAt?: Date | null; isSuperAdmin?: boolean } = {};
  if (body.disabled !== undefined) data.disabledAt = body.disabled ? (user.disabledAt ?? new Date()) : null;
  if (body.isSuperAdmin !== undefined) data.isSuperAdmin = body.isSuperAdmin;
  const updated = await prisma.user.update({ where: { id: user.id }, data });
  if (body.disabled === true) await prisma.session.deleteMany({ where: { userId: user.id } });
  await audit(req, 'master.user.update', { orgId: null, entity: 'user', entityId: user.id, meta: body });
  res.json({ id: updated.id, email: updated.email, name: updated.name, isSuperAdmin: updated.isSuperAdmin, disabled: !!updated.disabledAt, disabledAt: iso(updated.disabledAt) });
}));

// ---------- Pagamentos e atividade ----------
masterRouter.get('/payments', ah(async (req, res) => {
  const page = pageOf(req);
  const [total, items] = await Promise.all([
    prisma.billingEvent.count(),
    prisma.billingEvent.findMany({ orderBy: { createdAt: 'desc' }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
  ]);
  const names = await orgNameMap(items.map((e) => e.orgId));
  res.json({ items: items.map((e) => paymentView(e, names)), total, page, pageSize: PAGE_SIZE });
}));

function auditView(a: { id: string; orgId: string | null; userId: string | null; action: string; entity: string | null; entityId: string | null; meta: string; ip: string | null; createdAt: Date }) {
  let meta: unknown = {};
  try { meta = JSON.parse(a.meta); } catch { /* texto inválido */ }
  return { id: a.id, orgId: a.orgId, userId: a.userId, action: a.action, entity: a.entity, entityId: a.entityId, meta, ip: a.ip, createdAt: a.createdAt.toISOString() };
}

masterRouter.get('/activity', ah(async (req, res) => {
  const page = pageOf(req);
  const [total, items] = await Promise.all([
    prisma.auditLog.count(),
    prisma.auditLog.findMany({ orderBy: { createdAt: 'desc' }, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE }),
  ]);
  const users = await prisma.user.findMany({ where: { id: { in: items.map((i) => i.userId).filter((x): x is string => !!x) } }, select: { id: true, email: true, name: true } });
  const um = new Map(users.map((u) => [u.id, u]));
  const names = await orgNameMap(items.map((i) => i.orgId).filter((x): x is string => !!x));
  res.json({
    items: items.map((a) => ({ ...auditView(a), userEmail: a.userId ? um.get(a.userId)?.email ?? null : null, userName: a.userId ? um.get(a.userId)?.name ?? null : null, orgName: a.orgId ? names.get(a.orgId) ?? null : null })),
    total, page, pageSize: PAGE_SIZE,
  });
}));

// ---------- Configurações ----------
/**
 * v1.25.0 — Assinantes de cada plano hoje (pelas assinaturas, conforme os módulos do plano): pagantes = todos os
 * apps do plano ATIVA; emTeste = todos ativos com algum em teste. Usado no aviso ao tirar o MCK ERP de um plano.
 */
async function planSubscriberStats(plans: PlanCatalog) {
  const subs = await prisma.subscription.findMany({ select: { orgId: true, product: true, status: true, validUntil: true } });
  const byOrg = new Map<string, typeof subs>();
  for (const s of subs) { const l = byOrg.get(s.orgId) ?? []; l.push(s); byOrg.set(s.orgId, l); }
  const now = new Date();
  const out = {} as Record<PlanProduct, { pagantes: number; emTeste: number }>;
  for (const code of PLAN_PRODUCTS) {
    const apps = planApps(plans[code]);
    let pagantes = 0, emTeste = 0;
    for (const list of byOrg.values()) {
      const st = apps.map((p) => { const x = list.find((y) => y.product === p); return x ? effectiveStatus(x, now) : null; });
      if (!apps.length || st.some((v) => v !== 'ATIVA' && v !== 'TRIAL')) continue;
      if (st.every((v) => v === 'ATIVA')) pagantes++; else emTeste++;
    }
    out[code] = { pagantes, emTeste };
  }
  return out;
}

async function settingsView() {
  const s = await getSettings();
  const secret = await getWebhookSecret();
  const mpCheck = await checkMpCredential();
  // v1.52.0: promoção do 1º mês (faixa do site) e preço antigo garantido do reajuste (só leitura).
  const promoAgora = s.promo.enabled && !!s.promo.ate && Date.now() <= Date.parse(s.promo.ate);
  const legacy = s.legacy ? { ate: s.legacy.ate.toISOString(), prices: s.legacy.prices, introOffer: s.legacy.introOffer } : null;
  const rotas = await getRotasConfig();
  return { rotas, prices: s.prices, plans: s.plans, introOffer: s.introOffer, promo: s.promo, promoValendo: promoAgora, legacy, planStats: await planSubscriberStats(s.plans), modules: PLAN_MODULES, trialDays: s.trialDays, mpWebhookSecret: maskSecret(secret), mpWebhookSecretConfigured: !!secret, mpConfigured: !!process.env.MP_ACCESS_TOKEN, mpCheck, products: PLAN_PRODUCTS, cycles: CYCLES };
}

masterRouter.get('/settings', ah(async (_req, res) => res.json(await settingsView())));

// 0 = ciclo fora de venda (o checkout recusa); negativo nunca.
const cents = z.number().int().min(0).max(100_000_000);
const planRow = z.object({
  name: z.string().max(200).optional(),
  desc: z.string().max(1000).optional(),
  features: z.array(z.string().max(500)).max(30).optional(),
  modules: z.object({ MCKBOT: z.boolean().optional(), MCKMENSAGEM: z.boolean().optional(), ERP: z.boolean().optional(), ROTAS: z.boolean().optional() }).optional(),
  visible: z.boolean().optional(),
});
const priceRow = z.object({ MENSAL: cents.optional(), ANUAL: cents.optional() });
masterRouter.put('/settings', ah(async (req, res) => {
  const body = z.object({
    trialDays: z.number().int().min(0).max(365).optional(),
    prices: z.object({ MCKBOT: priceRow.optional(), MCKMENSAGEM: priceRow.optional(), COMBO: priceRow.optional() }).optional(),
    plans: z.object({ MCKBOT: planRow.optional(), MCKMENSAGEM: planRow.optional(), COMBO: planRow.optional() }).optional(),
    // v1.27.0: promoção de entrada do Plano Completo (mensal, só cliente nova).
    introOffer: z.object({ enabled: z.boolean().optional(), priceCents: cents.optional(), months: z.number().int().min(1).max(12).optional() }).optional(),
    // v1.52.0: promoção do 1º mês (ex.: Black Friday) + faixa do topo do site.
    promo: z.object({
      enabled: z.boolean().optional(), codigo: z.string().trim().max(30).optional(), nome: z.string().trim().max(60).optional(),
      ate: z.string().trim().max(40).nullable().optional(), faixa: z.string().trim().max(200).optional(),
      precos: z.object({ MCKBOT: z.number().int().min(100).max(100_000_000).optional(), MCKMENSAGEM: z.number().int().min(100).max(100_000_000).optional(), COMBO: z.number().int().min(100).max(100_000_000).optional() }).optional(),
    }).optional(),
    mpWebhookSecret: z.string().trim().max(500).nullable().optional(),
    // v1.62.0: MCK ROTAS (produto próprio): nome, preço por veículo ativo/mês, visível para venda e dias de teste.
    rotas: z.object({ name: z.string().max(200).optional(), priceCents: cents.optional(), visible: z.boolean().optional(), trialDays: z.number().int().min(0).max(365).optional() }).optional(),
  }).parse(req.body);
  const before = body.plans ? (await getSettings()).plans : null;
  const { rotas, ...resto } = body;
  if (rotas) { const err = validateRotasInput(rotas); if (err) throw badRequest(err); }
  try {
    await updateSettings({ ...resto, mpWebhookSecret: body.mpWebhookSecret === undefined ? undefined : body.mpWebhookSecret || null });
    if (rotas) await updateRotasConfig(rotas);
  } catch (e) {
    if (e instanceof SettingsError) throw badRequest(e.message);
    throw e;
  }
  // Auditoria: o que mudou nos planos (módulos e "visível" de cada um), sem textos longos.
  const plansMeta = before && body.plans ? Object.fromEntries(Object.keys(body.plans).map((k) => [k, { modules: body.plans![k as PlanProduct]?.modules, visible: body.plans![k as PlanProduct]?.visible, name: body.plans![k as PlanProduct]?.name, before: { modules: before[k as PlanProduct].modules, visible: before[k as PlanProduct].visible } }])) : undefined;
  await audit(req, 'master.settings.update', { orgId: null, entity: 'platform_settings', entityId: 'default', meta: { trialDays: body.trialDays, prices: body.prices, rotas: body.rotas, plans: plansMeta, introOffer: body.introOffer, promo: body.promo, mpWebhookSecretChanged: body.mpWebhookSecret !== undefined } });
  res.json(await settingsView());
}));

// ---------- Cupons de desconto ----------
type CouponRow = { id: string; code: string; partner: string | null; type: string; value: number; product: string; cycles: string; validUntil: Date | null; maxUses: number | null; firstPaymentOnly?: boolean; active: boolean; createdAt: Date; updatedAt: Date };
async function couponStats(ids: string[]) {
  const rows = await prisma.couponRedemption.groupBy({
    by: ['couponId'], where: { couponId: { in: ids }, status: 'CONFIRMADO' },
    _count: { _all: true }, _sum: { finalCents: true, discountCents: true },
  });
  const anyUse = await prisma.couponRedemption.groupBy({ by: ['couponId'], where: { couponId: { in: ids } }, _count: { _all: true } });
  const used = new Set(anyUse.map((r) => r.couponId));
  return { map: new Map(rows.map((r) => [r.couponId, { uses: r._count._all, revenueCents: r._sum.finalCents ?? 0, discountCents: r._sum.discountCents ?? 0 }])), used };
}
function couponView(c: CouponRow, st?: { uses: number; revenueCents: number; discountCents: number }, everUsed = false) {
  const now = Date.now();
  const uses = st?.uses ?? 0;
  const state = !c.active ? 'INATIVO' : c.validUntil && c.validUntil.getTime() < now ? 'EXPIRADO' : c.maxUses !== null && uses >= c.maxUses ? 'ESGOTADO' : 'ATIVO';
  return {
    id: c.id, code: c.code, partner: c.partner, type: c.type, value: c.value, product: c.product, cycles: c.cycles,
    validUntil: iso(c.validUntil), maxUses: c.maxUses, firstPaymentOnly: !!c.firstPaymentOnly, active: c.active, state, uses,
    revenueCents: st?.revenueCents ?? 0, discountCents: st?.discountCents ?? 0, deletable: !everUsed,
    createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString(),
  };
}

// Indique e ganhe: todas as indicações (quem indicou, indicada, situação).
// MCK IA: uso por empresa (hoje e 7 dias) e provedores ativos. Só o superadmin vê provedores.
masterRouter.get('/mck-ia', ah(async (_req, res) => { res.json({ ...(await mckUsageReport()), providersActive: mckIaProviders() }); }));

masterRouter.get('/indicacoes', ah(async (_req, res) => { res.json(await masterReferralList()); }));

masterRouter.get('/coupons', ah(async (_req, res) => {
  const items = await prisma.coupon.findMany({ orderBy: { createdAt: 'desc' } });
  const { map, used } = await couponStats(items.map((c) => c.id));
  res.json({ items: items.map((c) => couponView(c, map.get(c.id), used.has(c.id))), products: COUPON_PRODUCTS, cycles: COUPON_CYCLES, minFinalCents: MIN_FINAL_CENTS });
}));

const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const couponSchema = z.object({
  code: z.string().trim().max(40).transform(normalizeCode).refine((v) => CODE_RE.test(v), 'Código: 3 a 30 caracteres, só letras, números, - e _'),
  partner: z.string().trim().max(120).nullable().optional(),
  type: z.enum(['PERCENT', 'FIXED']),
  value: z.number().int().positive().max(100_000_000),
  product: z.enum(COUPON_PRODUCTS),
  cycles: z.enum(COUPON_CYCLES).default('ALL'),
  // Data sem hora: vale até o fim do dia (horário de Brasília).
  validUntil: z.string().datetime({ offset: true }).or(z.string().regex(dateOnly)).nullable().optional(),
  maxUses: z.number().int().positive().max(10_000_000).nullable().optional(),
  // Só no primeiro pagamento da organização (cupom de parceria "primeiro mês").
  firstPaymentOnly: z.boolean().default(false),
  active: z.boolean().default(true),
}).superRefine((v, ctx) => {
  if (v.type === 'PERCENT' && (v.value < 1 || v.value > 99)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: 'Percentual entre 1 e 99' });
});
const toDate = (v: string | null | undefined) => {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const d = dateOnly.test(v) ? new Date(`${v}T23:59:59-03:00`) : new Date(v);
  if (Number.isNaN(d.getTime())) throw badRequest('Data inválida');
  return d;
};
const couponData = (b: z.infer<typeof couponSchema>) => ({
  code: b.code, partner: b.partner?.trim() || null, type: b.type, value: b.value, product: b.product, cycles: b.cycles,
  validUntil: toDate(b.validUntil) ?? null, maxUses: b.maxUses ?? null, firstPaymentOnly: b.firstPaymentOnly, active: b.active,
});

masterRouter.post('/coupons', ah(async (req, res) => {
  const b = couponSchema.parse(req.body);
  if (await prisma.coupon.findUnique({ where: { code: b.code } })) throw new HttpError(409, `Já existe um cupom com o código ${b.code}`);
  const c = await prisma.coupon.create({ data: { ...couponData(b), createdBy: req.auth!.userId } });
  await audit(req, 'master.coupon.create', { orgId: null, entity: 'coupon', entityId: c.id, meta: couponData(b) });
  res.status(201).json(couponView(c));
}));

masterRouter.put('/coupons/:id', ah(async (req, res) => {
  const cur = await prisma.coupon.findUnique({ where: { id: req.params.id } });
  if (!cur) throw notFound('Cupom');
  const b = couponSchema.parse(req.body);
  const { map, used } = await couponStats([cur.id]);
  if (b.code !== cur.code) {
    if (used.has(cur.id)) throw new HttpError(409, 'Este cupom já foi usado: o código não pode mudar. Crie um novo cupom.');
    if (await prisma.coupon.findUnique({ where: { code: b.code } })) throw new HttpError(409, `Já existe um cupom com o código ${b.code}`);
  }
  const data = couponData(b);
  const c = await prisma.coupon.update({ where: { id: cur.id }, data });
  const changed = Object.fromEntries(Object.entries(data).filter(([k, v]) => {
    const old = (cur as any)[k];
    return (old instanceof Date ? old.toISOString() : old) !== (v instanceof Date ? v.toISOString() : v);
  }));
  await audit(req, 'master.coupon.update', { orgId: null, entity: 'coupon', entityId: c.id, meta: { code: c.code, changed } });
  res.json(couponView(c, map.get(c.id), used.has(c.id)));
}));

masterRouter.post('/coupons/:id/active', ah(async (req, res) => {
  const { active } = z.object({ active: z.boolean() }).parse(req.body);
  const cur = await prisma.coupon.findUnique({ where: { id: req.params.id } });
  if (!cur) throw notFound('Cupom');
  const c = await prisma.coupon.update({ where: { id: cur.id }, data: { active } });
  await audit(req, active ? 'master.coupon.activate' : 'master.coupon.deactivate', { orgId: null, entity: 'coupon', entityId: c.id, meta: { code: c.code } });
  const { map, used } = await couponStats([c.id]);
  res.json(couponView(c, map.get(c.id), used.has(c.id)));
}));

/** Exclusão só para cupom nunca usado; usado, apenas desativar (mantém histórico e relatórios). */
masterRouter.delete('/coupons/:id', ah(async (req, res) => {
  const cur = await prisma.coupon.findUnique({ where: { id: req.params.id } });
  if (!cur) throw notFound('Cupom');
  if (await prisma.couponRedemption.count({ where: { couponId: cur.id } })) throw new HttpError(409, 'Cupom já usado não pode ser excluído. Desative-o.');
  await prisma.coupon.delete({ where: { id: cur.id } });
  await audit(req, 'master.coupon.delete', { orgId: null, entity: 'coupon', entityId: cur.id, meta: { code: cur.code } });
  res.json({ ok: true });
}));

// ---------- Site oficial (/empresa) ----------
masterRouter.get('/site', ah(async (_req, res) => res.json({ ...(await getSiteSettings()), defaults: DEFAULT_SITE })));

masterRouter.put('/site', ah(async (req, res) => {
  const b = z.object({
    contactEmail: z.string().trim().email('E-mail de contato inválido').max(200).optional(),
    whatsapp: z.string().trim().max(30).transform((v) => v.replace(/\D/g, '')).refine((v) => v === '' || (v.length >= 10 && v.length <= 15), 'WhatsApp: informe DDI + DDD + número, ex.: 5511999999999').optional(),
    facebookUrl: z.string().trim().max(300).refine((v) => v === '' || /^https:\/\/(www\.|m\.)?(facebook|fb)\.com\//i.test(v), 'Use um link https://www.facebook.com/...').optional(),
    tutorialsPublic: z.boolean().optional(),
    promoCoupon: z.string().trim().max(40).transform(normalizeCode).optional(),
    promoText: z.string().trim().max(200).optional(),
  }).parse(req.body);
  if (b.promoCoupon && !(await prisma.coupon.findUnique({ where: { code: b.promoCoupon } }))) throw badRequest(`Cupom ${b.promoCoupon} não existe. Crie o cupom antes de colocá-lo em destaque.`);
  const next = await updateSiteSettings({ ...b, facebookUrl: b.facebookUrl === '' ? DEFAULT_SITE.facebookUrl : b.facebookUrl });
  await audit(req, 'master.site.update', { orgId: null, entity: 'platform_settings', entityId: 'site', meta: b });
  res.json({ ...next, defaults: DEFAULT_SITE });
}));

// ---------------- Segurança: backups do banco ----------------
const backupView = (r: { id: string; trigger: string; status: string; startedAt: Date; finishedAt: Date | null; sizeBytes: number | null; rows: number | null; destination: string | null; location: string | null; error: string | null }) => ({
  ...r, startedAt: r.startedAt.toISOString(), finishedAt: r.finishedAt?.toISOString() ?? null,
});

masterRouter.get('/backups', ah(async (_req, res) => {
  const runs = await prisma.backupRun.findMany({ orderBy: { startedAt: 'desc' }, take: 20 });
  const lastOk = await prisma.backupRun.findFirst({ where: { status: 'OK' }, orderBy: { startedAt: 'desc' } });
  res.json({ destinations: backupDestinations(), runs: runs.map(backupView), lastOk: lastOk ? backupView(lastOk) : null });
}));

masterRouter.post('/backups/run', ah(async (req, res) => {
  let result;
  try { result = await runBackup('MANUAL', req.auth!.userId); } catch (e) { throw new HttpError(409, (e as Error).message); }
  res.json(backupView(result.run));
}));

masterRouter.get('/backups/download', ah(async (req, res) => {
  const { data, rows } = await createBackupFile();
  await audit(req, 'backup.download', { orgId: null, entity: 'backup', meta: { sizeBytes: data.length, rows } });
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${backupFileName()}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(data);
}));
