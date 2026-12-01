/**
 * v1.62.0 — MCK ROTAS como PRODUTO PRÓPRIO (revenda), igual ao MCKBOT.
 *
 *  - Assinatura própria na tabela Subscription (product = 'ROTAS'), com o mesmo status de sempre
 *    (TRIAL, ATIVA, VENCIDA, BLOQUEADA) e o mesmo histórico em BillingEvent (product = 'ROTAS').
 *  - Cobrança POR VEÍCULO ATIVO: valor do mês = veículos com status ATIVO × preço por veículo (mínimo 1 veículo
 *    no pagamento). Preço, nome, "visível para venda" e dias de teste ficam no Painel Master
 *    (PlatformSettings.rotasJson, migração 0084). Padrão: MCK ROTAS, R$ 39,90 por veículo, visível, 7 dias.
 *  - O teste grátis NÃO nasce sozinho (ao contrário do MCKBOT): começa no cadastro pelo MCK ROTAS
 *    (/rotas/cadastro) ou quando a empresa pede (botão "Começar 7 dias grátis", uma vez por empresa).
 *  - Quem libera o /api/rotas: superadmin, a empresa da MCK, a assinatura MCK ROTAS ativa ou em teste, ou um plano
 *    do Master com o módulo "MCK ROTAS" marcado (assinaturas do plano ativas ou em teste; plano oculto: só pagas).
 *    Sem nada disso: leitura e exportação continuam; escrita responde 402 com o aviso do MCK ROTAS.
 */
import { prisma } from '../db.js';
import { effectiveStatus, getSettings, type SubStatus } from './service.js';
import { PLAN_CODES, planApps, type PlanCatalog } from './planCatalog.js';
import { isMckOrg } from '../sdr/access.js';

export const ROTAS = 'ROTAS' as const;
export const ROTAS_CODE = 'ROTAS_ASSINATURA';

export interface RotasConfig { name: string; priceCents: number; visible: boolean; trialDays: number }
export const DEFAULT_ROTAS: RotasConfig = { name: 'MCK ROTAS', priceCents: 3990, visible: true, trialDays: 7 };

const DAY = 24 * 60 * 60 * 1000;
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Lê o JSON salvo completando com o padrão. Nunca lança. */
export function parseRotasConfig(json: string | null | undefined): RotasConfig {
  let raw: any = {};
  try { raw = json ? JSON.parse(json) : {}; } catch { raw = {}; }
  if (!raw || typeof raw !== 'object') raw = {};
  const int = (v: unknown, min: number, max: number, d: number) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : d);
  return {
    name: clean(raw.name, 80) || DEFAULT_ROTAS.name,
    priceCents: int(raw.priceCents, 0, 100_000_000, DEFAULT_ROTAS.priceCents),
    visible: typeof raw.visible === 'boolean' ? raw.visible : DEFAULT_ROTAS.visible,
    trialDays: int(raw.trialDays, 0, 365, DEFAULT_ROTAS.trialDays),
  };
}

export type RotasInput = Partial<RotasConfig>;
export function validateRotasInput(input: RotasInput): string | null {
  if (input.name !== undefined && !clean(input.name, 1000)) return 'Informe o nome do MCK ROTAS.';
  if (input.name !== undefined && clean(input.name, 1000).length > 80) return 'O nome pode ter até 80 caracteres.';
  if (input.priceCents !== undefined && (!Number.isInteger(input.priceCents) || input.priceCents < 0)) return 'Preço por veículo inválido.';
  if (input.trialDays !== undefined && (!Number.isInteger(input.trialDays) || input.trialDays < 0 || input.trialDays > 365)) return 'Dias de teste: de 0 a 365.';
  return null;
}

export async function getRotasConfig(): Promise<RotasConfig> {
  const s = await prisma.platformSettings.findUnique({ where: { id: 'default' } });
  return parseRotasConfig((s as { rotasJson?: string } | null)?.rotasJson);
}

export async function updateRotasConfig(input: RotasInput): Promise<RotasConfig> {
  await getSettings(); // garante a linha 'default'
  const cur = await getRotasConfig();
  const next: RotasConfig = {
    name: input.name !== undefined ? clean(input.name, 80) : cur.name,
    priceCents: input.priceCents ?? cur.priceCents,
    visible: input.visible ?? cur.visible,
    trialDays: input.trialDays ?? cur.trialDays,
  };
  await prisma.platformSettings.update({ where: { id: 'default' }, data: { rotasJson: JSON.stringify(next) } });
  return next;
}

/** Veículos que entram na conta do mês: status ATIVO (manutenção e inativo não contam). */
export const veiculosAtivos = (orgId: string) => prisma.frotaVeiculo.count({ where: { orgId, status: 'ATIVO' } });
/** Valor do mês (centavos): veículos ativos × preço. Pura. */
export const valorMesRotas = (veiculos: number, priceCents: number) => Math.max(0, Math.floor(veiculos)) * Math.max(0, priceCents);
/** No pagamento, cobra pelo menos 1 veículo (empresa que ainda não cadastrou a frota). */
export const veiculosCobrados = (veiculos: number) => Math.max(1, Math.floor(veiculos));

export const rotasSubscription = (orgId: string) => prisma.subscription.findUnique({ where: { orgId_product: { orgId, product: ROTAS } } });

/** Começa o teste grátis do MCK ROTAS (uma vez por empresa). Devolve a assinatura (nova ou a que já existia). */
export async function startRotasTrial(orgId: string, actorUserId?: string) {
  const found = await rotasSubscription(orgId);
  if (found) return { sub: found, created: false };
  const { trialDays } = await getRotasConfig();
  const validUntil = new Date(Date.now() + trialDays * DAY);
  try {
    const sub = await prisma.subscription.create({ data: { orgId, product: ROTAS, status: 'TRIAL', cycle: 'MENSAL', validUntil, source: 'TRIAL' } });
    await prisma.billingEvent.create({ data: { orgId, product: ROTAS, kind: 'TRIAL', newValidUntil: validUntil, actorUserId: actorUserId ?? null } });
    return { sub, created: true };
  } catch {
    return { sub: (await rotasSubscription(orgId))!, created: false };
  }
}

type SubLike = { product: string; status: string; validUntil: Date };

/** Puro: algum plano do Master com o módulo ROTAS marcado está valendo pelas assinaturas? (mesma regra do ERP) */
export function rotasPorPlano(catalog: PlanCatalog, subs: SubLike[], now = new Date()): string | null {
  for (const code of PLAN_CODES) {
    const cfg = catalog[code];
    if (!cfg.modules.ROTAS) continue;
    const apps = planApps(cfg);
    if (!apps.length) continue;
    const ok = apps.every((p) => {
      const s = subs.find((x) => x.product === p);
      if (!s) return false;
      const st = effectiveStatus(s, now);
      return cfg.visible ? st === 'TRIAL' || st === 'ATIVA' : st === 'ATIVA';
    });
    if (ok) return code;
  }
  return null;
}

export type RotasMotivo = 'SUPERADMIN' | 'MCK' | 'ASSINATURA' | 'PLANO' | null;
export interface RotasAcesso {
  liberado: boolean;
  motivo: RotasMotivo;
  status: SubStatus | 'SEM_ASSINATURA';
  validUntil: string | null;
  cycle: string | null;
  plano: string | null;
  nome: string;
  precoVeiculoCents: number;
  veiculos: number;
  valorMesCents: number;
  podeTestar: boolean;
  trialDays: number;
  aviso: string | null;
}

export async function rotasAviso(status: RotasAcesso['status'] | null = null): Promise<string> {
  const cfg = await getRotasConfig();
  const preco = (cfg.priceCents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const quando = status === 'BLOQUEADA' ? 'está bloqueada' : status === 'VENCIDA' ? 'venceu' : status === 'SEM_ASSINATURA' ? 'ainda não foi contratada' : 'não está ativa';
  return `A assinatura do ${cfg.name} ${quando}. Para cadastrar e alterar rotas, veículos, motoristas e locais, assine o ${cfg.name} (${preco} por veículo ativo por mês). Seus dados continuam disponíveis para consulta e exportação.`;
}

/** Situação completa do MCK ROTAS para a empresa (tela de assinatura, aviso e guarda do servidor). */
export async function rotasAcesso(orgId: string, opts: { isSuperAdmin?: boolean; now?: Date } = {}): Promise<RotasAcesso> {
  const now = opts.now ?? new Date();
  const [cfg, sub, veiculos, { plans }] = await Promise.all([getRotasConfig(), rotasSubscription(orgId), veiculosAtivos(orgId), getSettings()]);
  const status = sub ? effectiveStatus(sub, now) : 'SEM_ASSINATURA';
  let motivo: RotasMotivo = null;
  let plano: string | null = null;
  if (opts.isSuperAdmin) motivo = 'SUPERADMIN';
  else if (status === 'TRIAL' || status === 'ATIVA') motivo = 'ASSINATURA';
  else {
    const subs = await prisma.subscription.findMany({ where: { orgId }, select: { product: true, status: true, validUntil: true } });
    const code = rotasPorPlano(plans, subs, now);
    if (code) { motivo = 'PLANO'; plano = plans[code as keyof typeof plans].name; }
    else if (await isMckOrg(orgId)) motivo = 'MCK';
  }
  const liberado = motivo !== null;
  return {
    liberado, motivo, status, validUntil: sub ? sub.validUntil.toISOString() : null, cycle: sub?.cycle ?? null, plano,
    nome: cfg.name, precoVeiculoCents: cfg.priceCents, veiculos, valorMesCents: valorMesRotas(veiculos, cfg.priceCents),
    podeTestar: !sub && cfg.trialDays > 0, trialDays: cfg.trialDays, aviso: liberado ? null : await rotasAviso(status),
  };
}

/** A empresa já pagou o MCK ROTAS alguma vez? (produto oculto continua renovável para ela) */
export async function rotasJaAssinou(orgId: string): Promise<boolean> {
  return !!(await prisma.billingEvent.findFirst({ where: { orgId, product: ROTAS, kind: { in: ['MP', 'MANUAL'] } }, select: { id: true } }));
}
