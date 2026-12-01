/**
 * v1.62.0 — MCK ROTAS (Fases 1 a 3 do documento mestre): /api/rotas
 *  /resumo                         painel (rotas do dia por status, veículos, motoristas, km, frete, vencimentos)
 *  /veiculos  /motoristas  /locais CRUD (proprietário/admin ou membro com o módulo "rotas")
 *  /rotas                          CRUD de rotas com paradas (coleta, entrega, parada) e sequência
 *  /rotas/:id/iniciar | /pausar | /concluir | /cancelar   (hodômetro inicial/final; km real = final − inicial)
 *  /rotas/:id/paradas/:pid/registrar   coleta/entrega feita, parcial, recusada, fechado, avaria
 * Motorista (membro AGENT ligado a um cadastro de motorista) só vê e mexe nas rotas dele.
 * Isolamento por empresa (orgId) em todas as consultas. GPS, IA, mapas e pedágio: fases seguintes (não simulados).
 */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { ah, badRequest, forbidden, notFound } from '../lib/http.js';
import { orgOf } from '../auth/session.js';
import { auditar } from '../erp/shared/auditoria.js';
import { isoValida } from '../erp/financeiro/parcelas.js';
import { agoraLocal } from '../erp/alertas/alertas.js';
import { calcularFolha, dividirPagamento } from '../lib/folha.js';
import { rotasAcesso, startRotasTrial, getRotasConfig } from '../billing/rotasProduto.js';
import { billingConfigured } from '../billing/mercadopago.js';
import { TIPOS_VEICULO, COMBUSTIVEIS, STATUS_ROTA, normalizarPlaca, placaValida, kmReal, alertaKm, vencimentosFrota } from './rotasRegras.js';

export const rotasRouter = Router();

const txt = (n: number) => z.string().trim().max(n).default('');
const dataOpc = z.union([z.literal(''), z.null(), z.string().refine(isoValida, 'Data inválida (use AAAA-MM-DD)')]).transform((v) => v || null).optional();
const intOpc = z.union([z.null(), z.number().int().min(0).max(9_999_999)]).optional();
const gestor = (req: Request) => req.auth?.role === 'OWNER' || req.auth?.role === 'ADMIN';

async function hojeDa(orgId: string) {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { timezone: true } });
  return agoraLocal(org?.timezone || 'America/Sao_Paulo').dia;
}
/** Motorista ligado ao usuário (só para quem não é gestor). null = gestor ou membro sem cadastro de motorista. */
async function motoristaDoUsuario(req: Request) {
  if (gestor(req)) return null;
  return prisma.frotaMotorista.findFirst({ where: { orgId: orgOf(req), userId: req.auth!.userId }, select: { id: true } });
}
const soGestor = (req: Request) => { if (!gestor(req)) throw forbidden('Só o proprietário ou um administrador altera cadastros do MCK ROTAS'); };

// ---------------- Veículos ----------------
const veiculoSchema = z.object({
  placa: z.string().trim().transform(normalizarPlaca).refine(placaValida, 'Placa inválida (ex.: ABC1D23 ou ABC1234)'),
  marca: txt(60), modelo: txt(60), ano: z.union([z.null(), z.number().int().min(1950).max(2100)]).optional(),
  tipo: z.enum(TIPOS_VEICULO).default('CARRO'), capacidade: txt(60), combustivel: z.enum(COMBUSTIVEIS).default('FLEX'),
  hodometro: z.number().int().min(0).max(9_999_999).default(0), status: z.enum(['ATIVO', 'MANUTENCAO', 'INATIVO']).default('ATIVO'),
  licenciamentoVence: dataOpc, seguroVence: dataOpc, observacao: txt(500),
});
rotasRouter.get('/veiculos', ah(async (req, res) => res.json(await prisma.frotaVeiculo.findMany({ where: { orgId: orgOf(req) }, orderBy: { placa: 'asc' } }))));
rotasRouter.post('/veiculos', ah(async (req, res) => {
  soGestor(req);
  const orgId = orgOf(req); const b = veiculoSchema.parse(req.body);
  if (await prisma.frotaVeiculo.findFirst({ where: { orgId, placa: b.placa } })) throw badRequest('Já existe um veículo com essa placa');
  const v = await prisma.frotaVeiculo.create({ data: { ...b, orgId, ano: b.ano ?? null, licenciamentoVence: b.licenciamentoVence ?? null, seguroVence: b.seguroVence ?? null } });
  auditar(req, 'rotas.veiculo.criar', 'frota_veiculo', v.id, null, { placa: v.placa });
  res.status(201).json(v);
}));
rotasRouter.put('/veiculos/:id', ah(async (req, res) => {
  soGestor(req);
  const orgId = orgOf(req);
  const a = await prisma.frotaVeiculo.findFirst({ where: { id: req.params.id, orgId } }); if (!a) throw notFound('Veículo');
  const b = veiculoSchema.partial().parse(req.body);
  if (b.placa && b.placa !== a.placa && await prisma.frotaVeiculo.findFirst({ where: { orgId, placa: b.placa } })) throw badRequest('Já existe um veículo com essa placa');
  const v = await prisma.frotaVeiculo.update({ where: { id: a.id }, data: b as any });
  auditar(req, 'rotas.veiculo.alterar', 'frota_veiculo', v.id, { hodometro: a.hodometro, status: a.status }, { hodometro: v.hodometro, status: v.status });
  res.json(v);
}));
rotasRouter.delete('/veiculos/:id', ah(async (req, res) => {
  soGestor(req);
  const orgId = orgOf(req);
  const a = await prisma.frotaVeiculo.findFirst({ where: { id: req.params.id, orgId } }); if (!a) throw notFound('Veículo');
  if (await prisma.frotaRota.count({ where: { orgId, veiculoId: a.id } })) throw badRequest('Veículo tem rotas registradas: marque como Inativo em vez de excluir');
  await prisma.frotaVeiculo.delete({ where: { id: a.id } });
  auditar(req, 'rotas.veiculo.excluir', 'frota_veiculo', a.id, { placa: a.placa }, null);
  res.json({ ok: true });
}));

// ---------------- Motoristas ----------------
const motoristaSchema = z.object({
  nome: z.string().trim().min(2, 'Informe o nome').max(120), telefone: txt(30),
  email: z.union([z.literal(''), z.string().trim().email('E-mail inválido').max(120)]).default(''),
  cnhNumero: txt(20), cnhCategoria: txt(5), cnhVence: dataOpc, userId: z.union([z.null(), z.string().max(40)]).optional(),
  veiculoId: z.union([z.null(), z.string().max(40)]).optional(), status: z.enum(['ATIVO', 'INATIVO']).default('ATIVO'), observacao: txt(500),
  salarioCents: z.union([z.null(), z.number().int().min(0).max(100_000_000)]).optional(), dependentes: z.number().int().min(0).max(20).default(0),
  outrosDescontosCents: z.number().int().min(0).max(100_000_000).default(0),
  pagamentoDia: z.union([z.null(), z.number().int().min(1).max(31)]).optional(), adiantamentoDia: z.union([z.null(), z.number().int().min(1).max(31)]).optional(),
  adiantamentoPct: z.number().int().min(0).max(100).default(0),
});
async function conferirVinculos(orgId: string, b: { userId?: string | null; veiculoId?: string | null }, motoristaId?: string) {
  if (b.veiculoId && !(await prisma.frotaVeiculo.findFirst({ where: { id: b.veiculoId, orgId } }))) throw badRequest('Veículo não encontrado');
  if (b.userId) {
    if (!(await prisma.membership.findFirst({ where: { orgId, userId: b.userId } }))) throw badRequest('Usuário não é da sua equipe');
    const outro = await prisma.frotaMotorista.findFirst({ where: { orgId, userId: b.userId, ...(motoristaId ? { id: { not: motoristaId } } : {}) } });
    if (outro) throw badRequest('Esse usuário já está ligado a outro motorista');
  }
}
rotasRouter.get('/motoristas', ah(async (req, res) => {
  const orgId = orgOf(req);
  const [l, membros] = await Promise.all([
    prisma.frotaMotorista.findMany({ where: { orgId }, orderBy: { nome: 'asc' } }),
    gestor(req) ? prisma.membership.findMany({ where: { orgId }, select: { userId: true, role: true, user: { select: { name: true, email: true } } } }) : Promise.resolve([]),
  ]);
  const comFolha = l.map((m) => {
    if (!gestor(req)) return { ...m, salarioCents: null, outrosDescontosCents: 0, dependentes: 0, adiantamentoPct: 0 };
    const folha = m.salarioCents != null ? calcularFolha({ brutoCents: m.salarioCents, dependentes: m.dependentes, outrosDescontosCents: m.outrosDescontosCents }) : null;
    return { ...m, folha, pagamentos: folha ? dividirPagamento(folha, m.adiantamentoPct, m.adiantamentoDia, m.pagamentoDia) : [] };
  });
  res.json({ motoristas: comFolha, equipe: membros.map((m) => ({ userId: m.userId, nome: m.user.name, email: m.user.email, papel: m.role })) });
}));
rotasRouter.post('/motoristas', ah(async (req, res) => {
  soGestor(req);
  const orgId = orgOf(req); const b = motoristaSchema.parse(req.body);
  await conferirVinculos(orgId, b);
  const m = await prisma.frotaMotorista.create({ data: { ...b, orgId, cnhVence: b.cnhVence ?? null, userId: b.userId ?? null, veiculoId: b.veiculoId ?? null, salarioCents: b.salarioCents ?? null, pagamentoDia: b.pagamentoDia ?? null, adiantamentoDia: b.adiantamentoDia ?? null } });
  auditar(req, 'rotas.motorista.criar', 'frota_motorista', m.id, null, { nome: m.nome });
  res.status(201).json(m);
}));
rotasRouter.put('/motoristas/:id', ah(async (req, res) => {
  soGestor(req);
  const orgId = orgOf(req);
  const a = await prisma.frotaMotorista.findFirst({ where: { id: req.params.id, orgId } }); if (!a) throw notFound('Motorista');
  const b = motoristaSchema.partial().parse(req.body);
  await conferirVinculos(orgId, b, a.id);
  res.json(await prisma.frotaMotorista.update({ where: { id: a.id }, data: b as any }));
}));
rotasRouter.delete('/motoristas/:id', ah(async (req, res) => {
  soGestor(req);
  const orgId = orgOf(req);
  const a = await prisma.frotaMotorista.findFirst({ where: { id: req.params.id, orgId } }); if (!a) throw notFound('Motorista');
  if (await prisma.frotaRota.count({ where: { orgId, motoristaId: a.id } })) throw badRequest('Motorista tem rotas registradas: marque como Inativo em vez de excluir');
  await prisma.frotaMotorista.delete({ where: { id: a.id } });
  res.json({ ok: true });
}));

// ---------------- Locais (origens e destinos) ----------------
const localSchema = z.object({
  nome: z.string().trim().min(2, 'Informe o nome').max(120), papel: z.enum(['ORIGEM', 'DESTINO', 'AMBOS']).default('AMBOS'),
  cnpj: txt(20), endereco: txt(200), cidade: txt(80), uf: z.string().trim().max(2).toUpperCase().default(''), cep: txt(10),
  contato: txt(80), telefone: txt(30), instrucoes: txt(500),
});
rotasRouter.get('/locais', ah(async (req, res) => res.json(await prisma.frotaLocal.findMany({ where: { orgId: orgOf(req) }, orderBy: { nome: 'asc' } }))));
rotasRouter.post('/locais', ah(async (req, res) => {
  soGestor(req);
  const l = await prisma.frotaLocal.create({ data: { ...localSchema.parse(req.body), orgId: orgOf(req) } });
  res.status(201).json(l);
}));
rotasRouter.put('/locais/:id', ah(async (req, res) => {
  soGestor(req);
  const a = await prisma.frotaLocal.findFirst({ where: { id: req.params.id, orgId: orgOf(req) } }); if (!a) throw notFound('Local');
  res.json(await prisma.frotaLocal.update({ where: { id: a.id }, data: localSchema.partial().parse(req.body) }));
}));
rotasRouter.delete('/locais/:id', ah(async (req, res) => {
  soGestor(req);
  const a = await prisma.frotaLocal.findFirst({ where: { id: req.params.id, orgId: orgOf(req) } }); if (!a) throw notFound('Local');
  await prisma.frotaLocal.delete({ where: { id: a.id } });
  res.json({ ok: true });
}));

// ---------------- Rotas ----------------
const paradaSchema = z.object({
  tipo: z.enum(['COLETA', 'ENTREGA', 'PARADA']), localId: z.union([z.null(), z.string().max(40)]).optional(),
  nome: txt(120), endereco: txt(200), quantidade: intOpc, unidade: txt(20), notaFiscal: txt(60),
});
const rotaSchema = z.object({
  data: z.string().refine(isoValida, 'Data inválida (use AAAA-MM-DD)'), horaPrevista: z.string().trim().regex(/^$|^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida (HH:MM)').default(''),
  veiculoId: z.union([z.null(), z.string().max(40)]).optional(), motoristaId: z.union([z.null(), z.string().max(40)]).optional(),
  contratante: txt(120), kmPrevisto: intOpc, kmLimite: intOpc, freteCents: z.number().int().min(0).max(1_000_000_00).default(0), observacao: txt(1000),
  paradas: z.array(paradaSchema).max(60).default([]),
});
async function conferirRota(orgId: string, b: { veiculoId?: string | null; motoristaId?: string | null; paradas?: z.infer<typeof paradaSchema>[] }) {
  if (b.veiculoId && !(await prisma.frotaVeiculo.findFirst({ where: { id: b.veiculoId, orgId } }))) throw badRequest('Veículo não encontrado');
  if (b.motoristaId && !(await prisma.frotaMotorista.findFirst({ where: { id: b.motoristaId, orgId } }))) throw badRequest('Motorista não encontrado');
  const ids = [...new Set((b.paradas ?? []).map((p) => p.localId).filter((x): x is string => !!x))];
  const locais = ids.length ? await prisma.frotaLocal.findMany({ where: { orgId, id: { in: ids } } }) : [];
  if (locais.length !== ids.length) throw badRequest('Local da parada não encontrado');
  return (b.paradas ?? []).map((p, i) => {
    const l = locais.find((x) => x.id === p.localId);
    const nome = p.nome || l?.nome || '';
    const endereco = p.endereco || (l ? [l.endereco, l.cidade, l.uf].filter(Boolean).join(', ') : '');
    if (!nome && !endereco) throw badRequest(`Parada ${i + 1}: informe o local, o nome ou o endereço`);
    return { ...p, localId: p.localId ?? null, nome, endereco, quantidade: p.quantidade ?? null, seq: i + 1 };
  });
}
const incluir = { paradas: { orderBy: { seq: 'asc' as const } } };
async function rotaVisivel(req: Request, id: string) {
  const orgId = orgOf(req);
  const r = await prisma.frotaRota.findFirst({ where: { id, orgId }, include: incluir });
  if (!r) throw notFound('Rota');
  const m = await motoristaDoUsuario(req);
  if (!gestor(req) && (!m || r.motoristaId !== m.id)) throw notFound('Rota');
  return r;
}
const visaoRota = (r: any) => ({ ...r, kmReal: kmReal(r.hodometroInicial, r.hodometroFinal), alerta: alertaKm(r) });

rotasRouter.get('/rotas', ah(async (req, res) => {
  const orgId = orgOf(req);
  const q = z.object({ de: z.string().refine(isoValida).optional(), ate: z.string().refine(isoValida).optional(), status: z.enum(STATUS_ROTA).optional() }).safeParse(req.query);
  if (!q.success) throw badRequest('Filtro inválido: use datas AAAA-MM-DD');
  const m = await motoristaDoUsuario(req);
  if (!gestor(req) && !m) return res.json([]);
  const l = await prisma.frotaRota.findMany({
    where: { orgId, ...(m ? { motoristaId: m.id } : {}), ...(q.data.status ? { status: q.data.status } : {}), ...((q.data.de || q.data.ate) ? { data: { ...(q.data.de ? { gte: q.data.de } : {}), ...(q.data.ate ? { lte: q.data.ate } : {}) } } : {}) },
    include: incluir, orderBy: [{ data: 'desc' }, { numero: 'desc' }], take: 300,
  });
  res.json(l.map(visaoRota));
}));
rotasRouter.get('/rotas/:id', ah(async (req, res) => res.json(visaoRota(await rotaVisivel(req, req.params.id)))));
rotasRouter.post('/rotas', ah(async (req, res) => {
  soGestor(req);
  const orgId = orgOf(req); const b = rotaSchema.parse(req.body);
  const paradas = await conferirRota(orgId, b);
  const { paradas: _p, ...dados } = b;
  for (let t = 0; t < 3; t++) {
    const ultimo = await prisma.frotaRota.findFirst({ where: { orgId }, orderBy: { numero: 'desc' }, select: { numero: true } });
    try {
      const r = await prisma.frotaRota.create({ data: {
        ...dados, orgId, numero: (ultimo?.numero ?? 0) + 1, veiculoId: b.veiculoId ?? null, motoristaId: b.motoristaId ?? null,
        kmPrevisto: b.kmPrevisto ?? null, kmLimite: b.kmLimite ?? null, status: b.motoristaId ? 'ATRIBUIDA' : 'PLANEJADA',
        paradas: { create: paradas },
      }, include: incluir });
      auditar(req, 'rotas.rota.criar', 'frota_rota', r.id, null, { numero: r.numero, paradas: paradas.length });
      return res.status(201).json(visaoRota(r));
    } catch (e: any) { if (e?.code !== 'P2002') throw e; }
  }
  throw badRequest('Não foi possível numerar a rota, tente de novo');
}));
rotasRouter.put('/rotas/:id', ah(async (req, res) => {
  soGestor(req);
  const orgId = orgOf(req);
  const a = await prisma.frotaRota.findFirst({ where: { id: req.params.id, orgId } }); if (!a) throw notFound('Rota');
  if (['CONCLUIDA', 'CANCELADA'].includes(a.status)) throw badRequest('Rota concluída ou cancelada não pode ser alterada');
  const b = rotaSchema.partial().parse(req.body);
  const paradas = b.paradas ? await conferirRota(orgId, b as any) : null;
  if (paradas && a.status !== 'PLANEJADA' && a.status !== 'ATRIBUIDA' && a.status !== 'RASCUNHO') throw badRequest('Paradas só mudam antes de iniciar a rota');
  const { paradas: _p, ...dados } = b;
  const status = a.status === 'PLANEJADA' && b.motoristaId ? 'ATRIBUIDA' : a.status === 'ATRIBUIDA' && b.motoristaId === null ? 'PLANEJADA' : a.status;
  const r = await prisma.$transaction(async (tx) => {
    if (paradas) { await tx.frotaParada.deleteMany({ where: { rotaId: a.id } }); await tx.frotaParada.createMany({ data: paradas.map((p) => ({ ...p, rotaId: a.id })) }); }
    return tx.frotaRota.update({ where: { id: a.id }, data: { ...(dados as any), status }, include: incluir });
  });
  res.json(visaoRota(r));
}));
rotasRouter.delete('/rotas/:id', ah(async (req, res) => {
  soGestor(req);
  const a = await prisma.frotaRota.findFirst({ where: { id: req.params.id, orgId: orgOf(req) } }); if (!a) throw notFound('Rota');
  if (a.status !== 'PLANEJADA' && a.status !== 'RASCUNHO' && a.status !== 'ATRIBUIDA') throw badRequest('Só exclui rota que ainda não começou; use Cancelar');
  await prisma.frotaRota.delete({ where: { id: a.id } });
  auditar(req, 'rotas.rota.excluir', 'frota_rota', a.id, { numero: a.numero }, null);
  res.json({ ok: true });
}));

const hodo = z.object({ hodometro: z.number().int().min(0).max(9_999_999).optional(), observacao: z.string().trim().max(500).optional() });
rotasRouter.post('/rotas/:id/iniciar', ah(async (req, res) => {
  const r = await rotaVisivel(req, req.params.id); const b = hodo.parse(req.body ?? {});
  if (!['PLANEJADA', 'ATRIBUIDA', 'PAUSADA'].includes(r.status)) throw badRequest('Essa rota não pode ser iniciada agora');
  if (r.status !== 'PAUSADA' && b.hodometro === undefined) throw badRequest('Informe o hodômetro inicial');
  const u = await prisma.frotaRota.update({ where: { id: r.id }, data: { status: 'EM_ANDAMENTO', ...(r.status !== 'PAUSADA' ? { hodometroInicial: b.hodometro, inicioEm: new Date() } : {}) }, include: incluir });
  auditar(req, 'rotas.rota.iniciar', 'frota_rota', r.id, { status: r.status }, { status: u.status, hodometro: b.hodometro });
  res.json(visaoRota(u));
}));
rotasRouter.post('/rotas/:id/pausar', ah(async (req, res) => {
  const r = await rotaVisivel(req, req.params.id);
  if (r.status !== 'EM_ANDAMENTO') throw badRequest('Só pausa rota em andamento');
  res.json(visaoRota(await prisma.frotaRota.update({ where: { id: r.id }, data: { status: 'PAUSADA' }, include: incluir })));
}));
rotasRouter.post('/rotas/:id/concluir', ah(async (req, res) => {
  const r = await rotaVisivel(req, req.params.id); const b = hodo.parse(req.body ?? {});
  if (!['EM_ANDAMENTO', 'PAUSADA'].includes(r.status)) throw badRequest('Só conclui rota em andamento');
  if (b.hodometro === undefined) throw badRequest('Informe o hodômetro final');
  if (r.hodometroInicial != null && b.hodometro < r.hodometroInicial) throw badRequest(`Hodômetro final menor que o inicial (${r.hodometroInicial} km)`);
  const pend = r.paradas.filter((p) => p.status === 'PENDENTE').length;
  const temOcorrencia = r.paradas.some((p) => ['PARCIAL', 'RECUSADA', 'FECHADO', 'AVARIA'].includes(p.status));
  const u = await prisma.$transaction(async (tx) => {
    const x = await tx.frotaRota.update({ where: { id: r.id }, data: { status: pend || temOcorrencia ? 'OCORRENCIA' : 'CONCLUIDA', hodometroFinal: b.hodometro, fimEm: new Date(), ...(b.observacao ? { observacao: [r.observacao, b.observacao].filter(Boolean).join('\n') } : {}) }, include: incluir });
    if (r.veiculoId) await tx.frotaVeiculo.updateMany({ where: { id: r.veiculoId, hodometro: { lt: b.hodometro! } }, data: { hodometro: b.hodometro } });
    return x;
  });
  auditar(req, 'rotas.rota.concluir', 'frota_rota', r.id, { status: r.status }, { status: u.status, hodometroFinal: b.hodometro, pendentes: pend });
  res.json(visaoRota(u));
}));
rotasRouter.post('/rotas/:id/cancelar', ah(async (req, res) => {
  soGestor(req);
  const r = await rotaVisivel(req, req.params.id);
  if (['CONCLUIDA', 'CANCELADA'].includes(r.status)) throw badRequest('Rota já encerrada');
  const motivo = z.object({ motivo: z.string().trim().min(3, 'Informe o motivo').max(300) }).parse(req.body ?? {}).motivo;
  const u = await prisma.frotaRota.update({ where: { id: r.id }, data: { status: 'CANCELADA', observacao: [r.observacao, `Cancelada: ${motivo}`].filter(Boolean).join('\n') }, include: incluir });
  auditar(req, 'rotas.rota.cancelar', 'frota_rota', r.id, { status: r.status }, { motivo });
  res.json(visaoRota(u));
}));
rotasRouter.post('/rotas/:id/paradas/:pid/registrar', ah(async (req, res) => {
  const r = await rotaVisivel(req, req.params.id);
  if (r.status !== 'EM_ANDAMENTO') throw badRequest('Inicie a rota antes de registrar coleta ou entrega');
  const p = r.paradas.find((x) => x.id === req.params.pid); if (!p) throw notFound('Parada');
  const b = z.object({
    status: z.enum(['FEITA', 'PARCIAL', 'RECUSADA', 'FECHADO', 'AVARIA']), quantidadeFeita: intOpc, recebedor: txt(120), ocorrencia: txt(500),
    hodometro: z.number().int().min(0).max(9_999_999).optional(),
  }).parse(req.body);
  if (b.status !== 'FEITA' && !b.ocorrencia) throw badRequest('Descreva a ocorrência');
  if (b.status === 'PARCIAL' && (b.quantidadeFeita == null || (p.quantidade != null && b.quantidadeFeita >= p.quantidade))) throw badRequest('Entrega parcial: informe a quantidade feita, menor que a prevista');
  const u = await prisma.frotaParada.update({ where: { id: p.id }, data: { status: b.status, quantidadeFeita: b.quantidadeFeita ?? (b.status === 'FEITA' ? p.quantidade : null), recebedor: b.recebedor, ocorrencia: b.ocorrencia, hodometro: b.hodometro ?? null, feitaEm: new Date() } });
  auditar(req, 'rotas.parada.registrar', 'frota_parada', p.id, { status: p.status }, { status: u.status });
  res.json(u);
}));

// ---------------- Painel ----------------
rotasRouter.get('/resumo', ah(async (req, res) => {
  const orgId = orgOf(req);
  const hoje = await hojeDa(orgId);
  const m = await motoristaDoUsuario(req);
  if (!gestor(req) && !m) return res.json({ hoje, motorista: false, rotasHoje: [], porStatus: {}, veiculos: 0, motoristas: 0, kmMes: 0, freteMesCents: 0, vencimentos: [] });
  const mes = hoje.slice(0, 7);
  const filtroM = m ? { motoristaId: m.id } : {};
  const [rotasHoje, doMes, veiculos, motoristas] = await Promise.all([
    prisma.frotaRota.findMany({ where: { orgId, data: hoje, ...filtroM }, include: incluir, orderBy: { numero: 'asc' } }),
    prisma.frotaRota.findMany({ where: { orgId, data: { gte: `${mes}-01`, lte: `${mes}-31` }, status: { not: 'CANCELADA' }, ...filtroM }, select: { status: true, hodometroInicial: true, hodometroFinal: true, freteCents: true } }),
    gestor(req) ? prisma.frotaVeiculo.findMany({ where: { orgId }, select: { placa: true, status: true, licenciamentoVence: true, seguroVence: true } }) : Promise.resolve([]),
    gestor(req) ? prisma.frotaMotorista.findMany({ where: { orgId }, select: { nome: true, status: true, cnhVence: true } }) : Promise.resolve([]),
  ]);
  const porStatus: Record<string, number> = {};
  for (const r of rotasHoje) porStatus[r.status] = (porStatus[r.status] ?? 0) + 1;
  res.json({
    hoje, motorista: !!m, rotasHoje: rotasHoje.map(visaoRota), porStatus,
    veiculos: veiculos.filter((v) => v.status === 'ATIVO').length, motoristas: motoristas.filter((x) => x.status === 'ATIVO').length,
    kmMes: doMes.reduce((s, r) => s + (kmReal(r.hodometroInicial, r.hodometroFinal) ?? 0), 0),
    freteMesCents: gestor(req) ? doMes.reduce((s, r) => s + r.freteCents, 0) : 0,
    vencimentos: vencimentosFrota(veiculos, motoristas, hoje, 30),
  });
}));

// ---------------- Assinatura do MCK ROTAS (v1.62.0: produto próprio, cobrança por veículo ativo) ----------------
/** Situação da assinatura: liberado, status, vencimento, veículos ativos × preço = valor do mês e o aviso. */
rotasRouter.get('/acesso', ah(async (req, res) => {
  res.json({ ...(await rotasAcesso(orgOf(req), { isSuperAdmin: !!req.auth?.isSuperAdmin })), gestor: gestor(req), configurado: billingConfigured() });
}));

/** Começa o teste grátis (uma vez por empresa; liberado mesmo sem assinatura). Só proprietário/administrador. */
rotasRouter.post('/assinatura/teste', ah(async (req, res) => {
  soGestor(req);
  const orgId = orgOf(req);
  const { trialDays } = await getRotasConfig();
  if (trialDays <= 0) throw badRequest('O teste grátis do MCK ROTAS não está disponível no momento.');
  const r = await startRotasTrial(orgId, req.auth!.userId);
  if (!r.created) throw badRequest('O teste grátis do MCK ROTAS já foi usado por esta empresa. Assine para continuar.');
  auditar(req, 'rotas.assinatura.teste', 'subscription', r.sub.id, null, { validUntil: r.sub.validUntil.toISOString() });
  res.status(201).json(await rotasAcesso(orgId));
}));

// ---------------- Exportar (CSV; liberado mesmo sem assinatura: os dados são do cliente) ----------------
const csvCel = (v: unknown) => { const s = v == null ? '' : String(v); return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (cab: string[], linhas: unknown[][]) => '\uFEFF' + [cab, ...linhas].map((l) => l.map(csvCel).join(';')).join('\r\n');
rotasRouter.get('/exportar/:tipo', ah(async (req, res) => {
  soGestor(req);
  const orgId = orgOf(req);
  const tipo = req.params.tipo;
  let corpo: string;
  if (tipo === 'veiculos') {
    const l = await prisma.frotaVeiculo.findMany({ where: { orgId }, orderBy: { placa: 'asc' } });
    corpo = csv(['Placa', 'Marca', 'Modelo', 'Ano', 'Tipo', 'Capacidade', 'Combustível', 'Hodômetro', 'Status', 'Licenciamento vence', 'Seguro vence', 'Observação'],
      l.map((v) => [v.placa, v.marca, v.modelo, v.ano, v.tipo, v.capacidade, v.combustivel, v.hodometro, v.status, v.licenciamentoVence, v.seguroVence, v.observacao]));
  } else if (tipo === 'motoristas') {
    const l = await prisma.frotaMotorista.findMany({ where: { orgId }, orderBy: { nome: 'asc' } });
    corpo = csv(['Nome', 'Telefone', 'E-mail', 'CNH', 'Categoria', 'CNH vence', 'Status', 'Observação'],
      l.map((m) => [m.nome, m.telefone, m.email, m.cnhNumero, m.cnhCategoria, m.cnhVence, m.status, m.observacao]));
  } else if (tipo === 'locais') {
    const l = await prisma.frotaLocal.findMany({ where: { orgId }, orderBy: { nome: 'asc' } });
    corpo = csv(['Nome', 'Papel', 'CNPJ', 'Endereço', 'Cidade', 'UF', 'CEP', 'Contato', 'Telefone', 'Instruções'],
      l.map((x) => [x.nome, x.papel, x.cnpj, x.endereco, x.cidade, x.uf, x.cep, x.contato, x.telefone, x.instrucoes]));
  } else if (tipo === 'rotas') {
    const l = await prisma.frotaRota.findMany({ where: { orgId }, include: incluir, orderBy: [{ data: 'desc' }, { numero: 'desc' }], take: 5000 });
    corpo = csv(['Número', 'Data', 'Hora prevista', 'Contratante', 'Status', 'Km previsto', 'Km real', 'Frete (R$)', 'Paradas', 'Observação'],
      l.map((r) => [r.numero, r.data, r.horaPrevista, r.contratante, r.status, r.kmPrevisto, kmReal(r.hodometroInicial, r.hodometroFinal), (r.freteCents / 100).toFixed(2).replace('.', ','), r.paradas.map((p) => `${p.seq}. ${p.nome}`).join(' | '), r.observacao]));
  } else throw notFound('Exportação');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="mck-rotas-${tipo}.csv"`);
  res.send(corpo);
}));
