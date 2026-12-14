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
import { auditar, diferencas } from '../erp/shared/auditoria.js';
import { isoValida } from '../erp/financeiro/parcelas.js';
import { agoraLocal } from '../erp/alertas/alertas.js';
import { calcularFolha, dividirPagamento } from '../lib/folha.js';
import { rotasAcesso, startRotasTrial, getRotasConfig } from '../billing/rotasProduto.js';
import { billingConfigured } from '../billing/mercadopago.js';
import { TIPOS_VEICULO, COMBUSTIVEIS, STATUS_ROTA, normalizarPlaca, placaValida, kmReal, alertaKm, vencimentosFrota, custosRotaCents, lucroRotaCents, totaisRotas } from './rotasRegras.js';
import { normalizarDias, temJanela } from './rotasJanela.js';
import { geocodificar } from './geocodificar.js';
import { enderecoParada, pareceEndereco } from './rotasNavegacao.js';
import { lerFotoIa, leituraIaPronta, chaveNfeValida, type TipoFoto } from './leituraNf.js';
import { detectImageMime } from '../lib/announcements.js';
import { mckQuotaHitToday } from '../ai/mckQuota.js';
import { soEnviados } from '../lib/soEnviados.js';

export const rotasRouter = Router();

const txt = (n: number) => z.string().trim().max(n).default('');
const dataOpc = z.union([z.literal(''), z.null(), z.string().refine(isoValida, 'Data inválida (use AAAA-MM-DD)')]).transform((v) => v || null).optional();
const intOpc = z.union([z.null(), z.number().int().min(0).max(9_999_999)]).optional();
/** v1.63.0: hora "HH:MM" ou vazio. */
const horaTxt = z.string().trim().regex(/^$|^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida (HH:MM)').default('');
/** v1.63.0: dias de recebimento ("SEG,TER,...") normalizados; vazio = não informado. */
const diasTxt = z.string().trim().max(40).default('').transform(normalizarDias);
const coordOpc = (max: number) => z.union([z.null(), z.number().min(-max).max(max)]).optional();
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
  const b = soEnviados(veiculoSchema.partial(), req.body);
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
  const b = soEnviados(motoristaSchema.partial(), req.body);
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
  // v1.63.0: janela de recebimento (HH:MM) e dias; coordenadas opcionais (ou geocodificadas no servidor)
  recebeInicio: horaTxt, recebeFim: horaTxt, recebeDias: diasTxt, recebeObs: txt(200),
  lat: coordOpc(90), lng: coordOpc(180),
});
rotasRouter.get('/locais', ah(async (req, res) => res.json(await prisma.frotaLocal.findMany({ where: { orgId: orgOf(req) }, orderBy: { nome: 'asc' } }))));
rotasRouter.post('/locais', ah(async (req, res) => {
  soGestor(req);
  const l = await prisma.frotaLocal.create({ data: { ...localSchema.parse(req.body), orgId: orgOf(req) } });
  res.status(201).json(await geocodificarLocal(l));
}));
rotasRouter.put('/locais/:id', ah(async (req, res) => {
  soGestor(req);
  const a = await prisma.frotaLocal.findFirst({ where: { id: req.params.id, orgId: orgOf(req) } }); if (!a) throw notFound('Local');
  const b = soEnviados(localSchema.partial(), req.body);
  // v1.63.0: endereço mudou sem coordenadas novas → apaga as antigas e geocodifica de novo
  const mudouEndereco = (['endereco', 'cidade', 'uf', 'cep'] as const).some((k) => b[k] !== undefined && b[k] !== a[k]);
  const extra = mudouEndereco && b.lat === undefined && b.lng === undefined ? { lat: null, lng: null, geoEm: null } : {};
  const l = await prisma.frotaLocal.update({ where: { id: a.id }, data: { ...b, ...extra } });
  res.json(await geocodificarLocal(l));
}));

/** v1.63.0: um local sem coordenadas é geocodificado (grátis) e o resultado fica guardado nele (cache). Nova tentativa só após 7 dias. */
const REPETIR_GEO_MS = 7 * 86_400_000;
async function geocodificarLocal<L extends { id: string; lat: number | null; lng: number | null; geoEm: Date | null; endereco: string; cidade: string; uf: string; cep: string }>(l: L): Promise<L> {
  if (l.lat != null && l.lng != null) return l;
  if (l.geoEm && Date.now() - l.geoEm.getTime() < REPETIR_GEO_MS) return l;
  if (!l.endereco && !l.cep) return l;
  const g = await geocodificar(l).catch(() => null);
  const data = { geoEm: new Date(), ...(g ? { lat: g.lat, lng: g.lng } : {}) };
  await prisma.frotaLocal.update({ where: { id: l.id }, data }).catch(() => undefined);
  return { ...l, ...data };
}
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
  // v1.63.1: cidade, UF, CEP e observação da parada
  cidade: txt(80), uf: z.string().trim().max(2).toUpperCase().default(''), cep: txt(10), observacao: txt(500),
});
/** v1.66.0: custos da rota (centavos) e a descrição de "outros". */
const centavos = z.number().int().min(0).max(1_000_000_00);
function custosCampos() {
  return { combustivelCents: centavos.default(0), pedagioCents: centavos.default(0), outrosCustosCents: centavos.default(0), outrosCustosDescricao: txt(200) };
}
const rotaSchema = z.object({
  data: z.string().refine(isoValida, 'Data inválida (use AAAA-MM-DD)'), horaPrevista: z.string().trim().regex(/^$|^([01]\d|2[0-3]):[0-5]\d$/, 'Hora inválida (HH:MM)').default(''),
  veiculoId: z.union([z.null(), z.string().max(40)]).optional(), motoristaId: z.union([z.null(), z.string().max(40)]).optional(),
  contratante: txt(120), kmPrevisto: intOpc, kmLimite: intOpc, freteCents: z.number().int().min(0).max(1_000_000_00).default(0), observacao: txt(1000),
  paradas: z.array(paradaSchema).max(60).default([]),
  // v1.66.0: custos da rota
  ...custosCampos(),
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
    // v1.63.0: a parada herda as coordenadas do Local quando o endereço é o dele
    const doLocal = l && !p.endereco ? { lat: l.lat, lng: l.lng } : { lat: null, lng: null };
    return { ...p, localId: p.localId ?? null, nome, endereco, quantidade: p.quantidade ?? null, seq: i + 1, ...doLocal };
  });
}
/** v1.63.0: fotos (data URL) ficam fora da listagem; vêm em /rotas/:id/paradas/:pid/fotos. */
const incluir = { paradas: { orderBy: { seq: 'asc' as const }, omit: { fotoNf: true, fotoCanhoto: true } } };
async function rotaVisivel(req: Request, id: string) {
  const orgId = orgOf(req);
  const r = await prisma.frotaRota.findFirst({ where: { id, orgId }, include: incluir });
  if (!r) throw notFound('Rota');
  const m = await motoristaDoUsuario(req);
  if (!gestor(req) && (!m || r.motoristaId !== m.id)) throw notFound('Rota');
  return r;
}
const visaoRota = (r: any) => ({ ...r, kmReal: kmReal(r.hodometroInicial, r.hodometroFinal), alerta: alertaKm(r), custosCents: custosRotaCents(r), lucroCents: lucroRotaCents(r) });

const soDig = (s: string) => (s ?? '').replace(/\D/g, '');
const camposJanela = { recebeInicio: true, recebeFim: true, recebeDias: true, recebeObs: true } as const;
/**
 * v1.63.0: rota com a janela de recebimento e o CNPJ do Local de cada parada (para a previsão e o aviso na tela).
 * Usado nas respostas de uma rota só; a listagem continua leve.
 */
async function visaoComJanela(orgId: string, r: any) {
  const ids = [...new Set((r.paradas ?? []).map((p: any) => p.localId).filter(Boolean))] as string[];
  const locais = ids.length ? await prisma.frotaLocal.findMany({ where: { orgId, id: { in: ids } }, select: { id: true, cnpj: true, ...camposJanela } }) : [];
  const v = visaoRota(r);
  return { ...v, paradas: v.paradas.map((p: any) => { const l = locais.find((x) => x.id === p.localId); return { ...p, localCnpj: l?.cnpj ?? '', janela: l ? { recebeInicio: l.recebeInicio, recebeFim: l.recebeFim, recebeDias: l.recebeDias, recebeObs: l.recebeObs } : null }; }) };
}

const janelaSchema = z.object({ recebeInicio: horaTxt, recebeFim: horaTxt, recebeDias: diasTxt, recebeObs: txt(200) });
/**
 * v1.63.0: liga a parada ao Local do CNPJ e grava nele a janela de recebimento (vale para todas as rotas futuras).
 *  - CNPJ com 14 dígitos: atualiza todos os Locais da empresa com esse CNPJ; se não houver nenhum, cria um (destino) com o nome e o endereço da parada.
 *  - Sem CNPJ: grava só no Local da parada (se ela tiver um).
 * Devolve o id do Local ligado (ou null).
 */
async function ligarLocalPorCnpj(orgId: string, p: { localId: string | null; nome: string; endereco: string }, cnpjInformado: string, nomeNf: string, janela: z.infer<typeof janelaSchema> | null): Promise<string | null> {
  const local = p.localId ? await prisma.frotaLocal.findFirst({ where: { id: p.localId, orgId } }) : null;
  const cnpj = soDig(cnpjInformado) || soDig(local?.cnpj ?? '');
  const dadosJanela = janela && temJanela(janela) ? janela : null;
  if (cnpj.length === 14) {
    const todos = await prisma.frotaLocal.findMany({ where: { orgId, cnpj: { not: '' } }, select: { id: true, cnpj: true } });
    let mesmos = todos.filter((l) => soDig(l.cnpj) === cnpj).map((l) => l.id);
    if (local && !soDig(local.cnpj)) { await prisma.frotaLocal.update({ where: { id: local.id }, data: { cnpj } }); mesmos = [...mesmos, local.id]; }
    if (!mesmos.length) {
      const novo = await prisma.frotaLocal.create({ data: { orgId, nome: (nomeNf || p.nome || `CNPJ ${cnpj}`).slice(0, 120), papel: 'DESTINO', cnpj, endereco: p.endereco.slice(0, 200), ...(dadosJanela ?? {}) } });
      return novo.id;
    }
    if (dadosJanela) await prisma.frotaLocal.updateMany({ where: { orgId, id: { in: mesmos } }, data: dadosJanela });
    return local && mesmos.includes(local.id) ? local.id : mesmos[0];
  }
  if (local && dadosJanela) await prisma.frotaLocal.update({ where: { id: local.id }, data: dadosJanela });
  return local?.id ?? null;
}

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
rotasRouter.get('/rotas/:id', ah(async (req, res) => res.json(await visaoComJanela(orgOf(req), await rotaVisivel(req, req.params.id)))));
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
      return res.status(201).json(await visaoComJanela(orgId, r));
    } catch (e: any) { if (e?.code !== 'P2002') throw e; }
  }
  throw badRequest('Não foi possível numerar a rota, tente de novo');
}));
rotasRouter.put('/rotas/:id', ah(async (req, res) => {
  soGestor(req);
  const orgId = orgOf(req);
  const a = await prisma.frotaRota.findFirst({ where: { id: req.params.id, orgId } }); if (!a) throw notFound('Rota');
  if (['CONCLUIDA', 'CANCELADA'].includes(a.status)) throw badRequest('Rota concluída ou cancelada não pode ser alterada');
  // v1.66.0: só os campos enviados (o partial do zod aplicava os defaults e zerava frete/custos e as paradas não enviadas)
  const enviado = (req.body ?? {}) as Record<string, unknown>;
  const b = Object.fromEntries(Object.entries(rotaSchema.partial().parse(enviado)).filter(([k]) => k in enviado)) as Partial<z.infer<typeof rotaSchema>>;
  const paradas = b.paradas ? await conferirRota(orgId, b as any) : null;
  if (paradas && a.status !== 'PLANEJADA' && a.status !== 'ATRIBUIDA' && a.status !== 'RASCUNHO') throw badRequest('Paradas só mudam antes de iniciar a rota');
  const { paradas: _p, ...dados } = b;
  const status = a.status === 'PLANEJADA' && b.motoristaId ? 'ATRIBUIDA' : a.status === 'ATRIBUIDA' && b.motoristaId === null ? 'PLANEJADA' : a.status;
  const r = await prisma.$transaction(async (tx) => {
    if (paradas) { await tx.frotaParada.deleteMany({ where: { rotaId: a.id } }); await tx.frotaParada.createMany({ data: paradas.map((p) => ({ ...p, rotaId: a.id })) }); }
    return tx.frotaRota.update({ where: { id: a.id }, data: { ...(dados as any), status }, include: incluir });
  });
  res.json(await visaoComJanela(orgId, r));
}));
rotasRouter.delete('/rotas/:id', ah(async (req, res) => {
  soGestor(req);
  const a = await prisma.frotaRota.findFirst({ where: { id: req.params.id, orgId: orgOf(req) } }); if (!a) throw notFound('Rota');
  if (a.status !== 'PLANEJADA' && a.status !== 'RASCUNHO' && a.status !== 'ATRIBUIDA') throw badRequest('Só exclui rota que ainda não começou; use Cancelar');
  await prisma.frotaRota.delete({ where: { id: a.id } });
  auditar(req, 'rotas.rota.excluir', 'frota_rota', a.id, { numero: a.numero }, null);
  res.json({ ok: true });
}));

/**
 * v1.63.0: completa as coordenadas das paradas que não têm (do Local, já guardadas como cache, ou geocodificando).
 * Usado pelo botão "Ordenar pela mais próxima". Falha de geocodificação não quebra: a parada fica sem coordenadas.
 */
rotasRouter.post('/rotas/:id/geocodificar', ah(async (req, res) => {
  const r = await rotaVisivel(req, req.params.id);
  const orgId = orgOf(req);
  const faltam = r.paradas.filter((p) => p.status === 'PENDENTE' && (p.lat == null || p.lng == null)).slice(0, 15);
  const locais = new Map<string, Awaited<ReturnType<typeof geocodificarLocal>> | null>();
  for (const p of faltam) {
    let c: { lat: number | null; lng: number | null } | null = null;
    if (p.localId) {
      if (!locais.has(p.localId)) {
        const l = await prisma.frotaLocal.findFirst({ where: { id: p.localId, orgId } });
        locais.set(p.localId, l ? await geocodificarLocal(l) : null);
      }
      const l = locais.get(p.localId);
      if (l?.lat != null && l.lng != null) c = { lat: l.lat, lng: l.lng };
    }
    // parada de um Local usa o cache do Local (inclusive a falha recente); só a parada avulsa é geocodificada pelo endereço
    if (!c && !(p.localId && locais.get(p.localId)) && enderecoParada(p)) { const g = await geocodificarParada(p); if (g) c = g; }
    if (c) await prisma.frotaParada.update({ where: { id: p.id }, data: c });
  }
  res.json(await visaoComJanela(orgOf(req), await rotaVisivel(req, r.id)));
}));

/**
 * v1.63.0: grava a nova ordem das paradas (gestor ou o motorista da rota), antes de iniciar.
 * v1.63.1: com a rota em andamento ou pausada, só o gestor, e só as paradas pendentes: `ids` traz as pendentes na nova ordem
 * e elas ocupam as mesmas posições que já tinham (as já registradas não mudam de número).
 */
rotasRouter.post('/rotas/:id/ordem', ah(async (req, res) => {
  const r = await rotaVisivel(req, req.params.id);
  const ids = z.object({ ids: z.array(z.string().max(40)).max(60) }).parse(req.body ?? {}).ids;
  const antesDeIniciar = ['RASCUNHO', 'PLANEJADA', 'ATRIBUIDA'].includes(r.status);
  if (!antesDeIniciar && !EM_CURSO.includes(r.status)) throw badRequest('A ordem das paradas não muda em rota encerrada');
  if (!antesDeIniciar) soGestor(req);
  const alvo = antesDeIniciar ? r.paradas : r.paradas.filter((p) => p.status === 'PENDENTE');
  const atuais = alvo.map((p) => p.id);
  if (ids.length !== atuais.length || new Set(ids).size !== ids.length || ids.some((x) => !atuais.includes(x))) throw badRequest(antesDeIniciar ? 'Lista de paradas não confere com a rota' : 'Lista de paradas pendentes não confere com a rota');
  const posicoes = antesDeIniciar ? ids.map((_, i) => i + 1) : alvo.map((p) => p.seq).sort((a, b) => a - b);
  await prisma.$transaction(ids.map((pid, i) => prisma.frotaParada.update({ where: { id: pid }, data: { seq: posicoes[i] } })));
  auditar(req, 'rotas.rota.ordem', 'frota_rota', r.id, { ordem: atuais }, { ordem: ids, emAndamento: !antesDeIniciar });
  res.json(await visaoComJanela(orgOf(req), await rotaVisivel(req, r.id)));
}));

// ---------------- v1.63.1: editar, adicionar e remover paradas com a rota em andamento ----------------
const EM_CURSO: string[] = ['EM_ANDAMENTO', 'PAUSADA'];
const ENCERRADA: string[] = ['CONCLUIDA', 'CANCELADA', 'OCORRENCIA'];
const naoEncerrada = (r: { status: string }) => { if (ENCERRADA.includes(r.status)) throw badRequest('Rota concluída ou cancelada: as paradas não mudam mais'); };

/** Coordenadas de uma parada avulsa pelo endereço completo (rua + cidade/UF/CEP, ou o nome quando ele é o endereço). Falha → null. */
async function geocodificarParada(p: { nome?: string; endereco?: string; cidade?: string; uf?: string; cep?: string }) {
  const endereco = (p.endereco ?? '').trim() || (pareceEndereco(p.nome) ? (p.nome ?? '').trim() : '');
  if (!endereco && !soDig(p.cep ?? '')) return null;
  const g = await geocodificar({ endereco, cidade: p.cidade, uf: p.uf, cep: p.cep }).catch(() => null);
  return g ? { lat: g.lat, lng: g.lng } : null;
}
/** Coordenadas da parada: do Local (com cache) quando o endereço é o dele; senão geocodifica o endereço digitado. */
async function coordenadasParada(orgId: string, p: { localId: string | null; nome: string; endereco: string; cidade: string; uf: string; cep: string }, enderecoProprio: boolean) {
  if (p.localId && !enderecoProprio) {
    const l = await prisma.frotaLocal.findFirst({ where: { id: p.localId, orgId } });
    if (l) { const g = await geocodificarLocal(l); if (g.lat != null && g.lng != null) return { lat: g.lat, lng: g.lng }; return { lat: null, lng: null }; }
  }
  return (await geocodificarParada(p)) ?? { lat: null, lng: null };
}

const edicaoParadaSchema = z.object({
  tipo: z.enum(['COLETA', 'ENTREGA', 'PARADA']).optional(), localId: z.union([z.null(), z.string().max(40)]).optional(),
  nome: z.string().trim().max(120).optional(), endereco: z.string().trim().max(200).optional(), cidade: z.string().trim().max(80).optional(),
  uf: z.string().trim().max(2).toUpperCase().optional(), cep: z.string().trim().max(10).optional(), observacao: z.string().trim().max(500).optional(),
  quantidade: intOpc, unidade: z.string().trim().max(20).optional(), notaFiscal: z.string().trim().max(60).optional(),
  /** CNPJ do local: liga a parada ao Local desse CNPJ (ou cria um), quando a parada não tem Local. */
  cnpj: z.string().trim().max(20).optional(),
});
const CAMPOS_PARADA = ['tipo', 'localId', 'nome', 'endereco', 'cidade', 'uf', 'cep', 'observacao', 'quantidade', 'unidade', 'notaFiscal', 'lat', 'lng'] as const;
const fotoParada = (p: Record<string, unknown>) => Object.fromEntries(CAMPOS_PARADA.map((k) => [k, p[k]]));

/** Editar uma parada PENDENTE (gestor ou o motorista da rota), com a rota ainda não encerrada. Refaz a localização no mapa. */
rotasRouter.put('/rotas/:id/paradas/:pid', ah(async (req, res) => {
  const r = await rotaVisivel(req, req.params.id);
  naoEncerrada(r);
  const orgId = orgOf(req);
  const p = r.paradas.find((x) => x.id === req.params.pid); if (!p) throw notFound('Parada');
  if (p.status !== 'PENDENTE') throw badRequest('Parada já registrada não pode ser editada (use "Corrigir registro")');
  const b = edicaoParadaSchema.parse(req.body ?? {});
  if (b.cnpj && ![0, 14].includes(soDig(b.cnpj).length)) throw badRequest('CNPJ inválido: informe os 14 dígitos');
  let localId = b.localId !== undefined ? b.localId : p.localId;
  const local = localId ? await prisma.frotaLocal.findFirst({ where: { id: localId, orgId } }) : null;
  if (localId && !local) throw badRequest('Local da parada não encontrado');
  const trocouLocal = localId !== p.localId;
  const novo = {
    tipo: b.tipo ?? p.tipo, nome: b.nome ?? p.nome, endereco: b.endereco ?? p.endereco,
    cidade: b.cidade ?? p.cidade, uf: b.uf ?? p.uf, cep: b.cep ?? p.cep, observacao: b.observacao ?? p.observacao,
    quantidade: b.quantidade !== undefined ? b.quantidade : p.quantidade, unidade: b.unidade ?? p.unidade, notaFiscal: b.notaFiscal ?? p.notaFiscal,
  };
  // Local novo sem nome/endereço digitados: usa os dados dele (como na criação da rota)
  if (local && trocouLocal) {
    if (!b.nome) novo.nome = local.nome;
    if (!b.endereco) { novo.endereco = local.endereco; if (!b.cidade) novo.cidade = local.cidade; if (!b.uf) novo.uf = local.uf; if (!b.cep) novo.cep = local.cep; }
  }
  if (!novo.nome && !novo.endereco) throw badRequest('Informe o nome ou o endereço da parada');
  // CNPJ informado sem Local: liga (ou cria) o Local desse CNPJ
  const cnpj = soDig(b.cnpj ?? '');
  if (cnpj.length === 14 && !localId) localId = await ligarLocalPorCnpj(orgId, { localId: null, nome: novo.nome, endereco: novo.endereco }, cnpj, '', null);
  const camposEndereco = (['endereco', 'cidade', 'uf', 'cep'] as const).some((k) => novo[k] !== p[k]);
  const mudouEndereco = trocouLocal || localId !== p.localId || camposEndereco || (!novo.endereco && novo.nome !== p.nome);
  // endereço digitado (ou corrigido) vale mais que o do Local; trocar só o Local usa as coordenadas dele
  const enderecoProprio = !local || (trocouLocal ? !!b.endereco && b.endereco !== local.endereco : camposEndereco);
  const coords = mudouEndereco ? await coordenadasParada(orgId, { localId, ...novo }, enderecoProprio) : {};
  const u = await prisma.frotaParada.update({ where: { id: p.id }, omit: { fotoNf: true, fotoCanhoto: true }, data: { ...novo, localId, ...coords } });
  const d = diferencas(fotoParada(p as any), fotoParada(u as any));
  if (d.campos.length) auditar(req, 'rotas.parada.editar', 'frota_parada', p.id, { rota: r.numero, seq: p.seq, ...d.antes }, { ...d.depois, campos: d.campos, statusRota: r.status });
  res.json(await visaoComJanela(orgId, await rotaVisivel(req, r.id)));
}));

/** Adicionar parada (só o gestor), no fim da rota, com a rota ainda não encerrada. */
rotasRouter.post('/rotas/:id/paradas', ah(async (req, res) => {
  soGestor(req);
  const r = await rotaVisivel(req, req.params.id);
  naoEncerrada(r);
  if (r.paradas.length >= 60) throw badRequest('A rota já tem o máximo de 60 paradas');
  const orgId = orgOf(req);
  const corpo = paradaSchema.parse(req.body ?? {});
  const [p] = await conferirRota(orgId, { paradas: [corpo] });
  const seq = r.paradas.reduce((m, x) => Math.max(m, x.seq), 0) + 1;
  const proprio = !corpo.localId || !!corpo.endereco;
  const coords = p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : await coordenadasParada(orgId, p, proprio);
  const nova = await prisma.frotaParada.create({ data: { ...p, ...coords, seq, rotaId: r.id }, select: { id: true } });
  auditar(req, 'rotas.parada.adicionar', 'frota_parada', nova.id, null, { rota: r.numero, seq, tipo: p.tipo, nome: p.nome, endereco: p.endereco, statusRota: r.status });
  res.status(201).json(await visaoComJanela(orgId, await rotaVisivel(req, r.id)));
}));

/** Remover parada PENDENTE (só o gestor). As seguintes sobem uma posição. */
rotasRouter.delete('/rotas/:id/paradas/:pid', ah(async (req, res) => {
  soGestor(req);
  const r = await rotaVisivel(req, req.params.id);
  naoEncerrada(r);
  const p = r.paradas.find((x) => x.id === req.params.pid); if (!p) throw notFound('Parada');
  if (p.status !== 'PENDENTE') throw badRequest('Parada já registrada não pode ser removida');
  await prisma.$transaction([
    prisma.frotaParada.delete({ where: { id: p.id } }),
    ...r.paradas.filter((x) => x.seq > p.seq).sort((a, b) => a.seq - b.seq).map((x) => prisma.frotaParada.update({ where: { id: x.id }, data: { seq: x.seq - 1 } })),
  ]);
  auditar(req, 'rotas.parada.remover', 'frota_parada', p.id, { rota: r.numero, seq: p.seq, tipo: p.tipo, nome: p.nome, endereco: p.endereco }, { statusRota: r.status });
  res.json(await visaoComJanela(orgOf(req), await rotaVisivel(req, r.id)));
}));

// ---------------- v1.66.0: editar rota concluída (gestor) ----------------
/** Rota concluída (ou com ocorrência): o gestor corrige frete, custos, contratante, observação e os dados das paradas. Auditado. */
const FINALIZADA: string[] = ['CONCLUIDA', 'OCORRENCIA'];
const edicaoFinalizadaSchema = z.object({
  freteCents: centavos.optional(), combustivelCents: centavos.optional(), pedagioCents: centavos.optional(), outrosCustosCents: centavos.optional(),
  outrosCustosDescricao: z.string().trim().max(200).optional(), contratante: z.string().trim().max(120).optional(), observacao: z.string().trim().max(1000).optional(),
  paradas: z.array(z.object({
    id: z.string().max(40), nome: z.string().trim().max(120).optional(), endereco: z.string().trim().max(200).optional(), cidade: z.string().trim().max(80).optional(),
    uf: z.string().trim().max(2).toUpperCase().optional(), cep: z.string().trim().max(10).optional(), observacao: z.string().trim().max(500).optional(),
    quantidade: intOpc, quantidadeFeita: intOpc, unidade: z.string().trim().max(20).optional(), notaFiscal: z.string().trim().max(60).optional(),
    recebedor: z.string().trim().max(120).optional(), ocorrencia: z.string().trim().max(500).optional(),
  })).max(60).optional(),
});
const CAMPOS_ROTA_FINALIZADA = ['freteCents', 'combustivelCents', 'pedagioCents', 'outrosCustosCents', 'outrosCustosDescricao', 'contratante', 'observacao'] as const;
const CAMPOS_PARADA_FINALIZADA = ['nome', 'endereco', 'cidade', 'uf', 'cep', 'observacao', 'quantidade', 'quantidadeFeita', 'unidade', 'notaFiscal', 'recebedor', 'ocorrencia'] as const;
rotasRouter.put('/rotas/:id/finalizada', ah(async (req, res) => {
  soGestor(req);
  const orgId = orgOf(req);
  const a = await prisma.frotaRota.findFirst({ where: { id: req.params.id, orgId }, include: incluir }); if (!a) throw notFound('Rota');
  if (!FINALIZADA.includes(a.status)) throw badRequest('Só rota concluída é editada por aqui; antes disso, use Editar ou Editar parada');
  const b = edicaoFinalizadaSchema.parse(req.body ?? {});
  const ps = b.paradas ?? [];
  if (new Set(ps.map((p) => p.id)).size !== ps.length || ps.some((p) => !a.paradas.some((x) => x.id === p.id))) throw badRequest('Parada não confere com a rota');
  const dadosRota = Object.fromEntries(CAMPOS_ROTA_FINALIZADA.filter((k) => b[k] !== undefined).map((k) => [k, b[k]]));
  const mudancas: { id: string; seq: number; data: Record<string, unknown>; d: ReturnType<typeof diferencas> }[] = [];
  for (const p of ps) {
    const atual = a.paradas.find((x) => x.id === p.id)!;
    const data = Object.fromEntries(CAMPOS_PARADA_FINALIZADA.filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
    const novo = { ...atual, ...data };
    if (!String(novo.nome ?? '').trim() && !String(novo.endereco ?? '').trim()) throw badRequest(`Parada ${atual.seq}: informe o nome ou o endereço`);
    const d = diferencas(Object.fromEntries(CAMPOS_PARADA_FINALIZADA.map((k) => [k, (atual as any)[k]])), Object.fromEntries(CAMPOS_PARADA_FINALIZADA.map((k) => [k, (novo as any)[k]])));
    if (d.campos.length) mudancas.push({ id: atual.id, seq: atual.seq, data, d });
  }
  const r = await prisma.$transaction(async (tx) => {
    for (const m of mudancas) await tx.frotaParada.update({ where: { id: m.id }, data: m.data, select: { id: true } });
    return tx.frotaRota.update({ where: { id: a.id }, data: dadosRota, include: incluir });
  });
  const dr = diferencas(Object.fromEntries(CAMPOS_ROTA_FINALIZADA.map((k) => [k, (a as any)[k]])), Object.fromEntries(CAMPOS_ROTA_FINALIZADA.map((k) => [k, (r as any)[k]])));
  if (dr.campos.length || mudancas.length) {
    auditar(req, 'rotas.rota.editar_concluida', 'frota_rota', a.id,
      { numero: a.numero, status: a.status, ...dr.antes, paradas: mudancas.map((m) => ({ seq: m.seq, ...m.d.antes })) },
      { ...dr.depois, campos: dr.campos, paradas: mudancas.map((m) => ({ seq: m.seq, campos: m.d.campos, ...m.d.depois })), lucroCents: lucroRotaCents(r) });
  }
  res.json(await visaoComJanela(orgId, r));
}));

const hodo = z.object({ hodometro: z.number().int().min(0).max(9_999_999).optional(), observacao: z.string().trim().max(500).optional() });
rotasRouter.post('/rotas/:id/iniciar', ah(async (req, res) => {
  const r = await rotaVisivel(req, req.params.id); const b = hodo.parse(req.body ?? {});
  if (!['PLANEJADA', 'ATRIBUIDA', 'PAUSADA'].includes(r.status)) throw badRequest('Essa rota não pode ser iniciada agora');
  if (r.status !== 'PAUSADA' && b.hodometro === undefined) throw badRequest('Informe o hodômetro inicial');
  const u = await prisma.frotaRota.update({ where: { id: r.id }, data: { status: 'EM_ANDAMENTO', ...(r.status !== 'PAUSADA' ? { hodometroInicial: b.hodometro, inicioEm: new Date() } : {}) }, include: incluir });
  auditar(req, 'rotas.rota.iniciar', 'frota_rota', r.id, { status: r.status }, { status: u.status, hodometro: b.hodometro });
  res.json(await visaoComJanela(orgOf(req), u));
}));
rotasRouter.post('/rotas/:id/pausar', ah(async (req, res) => {
  const r = await rotaVisivel(req, req.params.id);
  if (r.status !== 'EM_ANDAMENTO') throw badRequest('Só pausa rota em andamento');
  res.json(await visaoComJanela(orgOf(req), await prisma.frotaRota.update({ where: { id: r.id }, data: { status: 'PAUSADA' }, include: incluir })));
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
  res.json(await visaoComJanela(orgOf(req), u));
}));
rotasRouter.post('/rotas/:id/cancelar', ah(async (req, res) => {
  soGestor(req);
  const r = await rotaVisivel(req, req.params.id);
  if (['CONCLUIDA', 'CANCELADA'].includes(r.status)) throw badRequest('Rota já encerrada');
  const motivo = z.object({ motivo: z.string().trim().min(3, 'Informe o motivo').max(300) }).parse(req.body ?? {}).motivo;
  const u = await prisma.frotaRota.update({ where: { id: r.id }, data: { status: 'CANCELADA', observacao: [r.observacao, `Cancelada: ${motivo}`].filter(Boolean).join('\n') }, include: incluir });
  auditar(req, 'rotas.rota.cancelar', 'frota_rota', r.id, { status: r.status }, { motivo });
  res.json(await visaoComJanela(orgOf(req), u));
}));
rotasRouter.post('/rotas/:id/paradas/:pid/registrar', ah(async (req, res) => {
  const r = await rotaVisivel(req, req.params.id);
  if (r.status !== 'EM_ANDAMENTO') throw badRequest('Inicie a rota antes de registrar coleta ou entrega');
  const p = r.paradas.find((x) => x.id === req.params.pid); if (!p) throw notFound('Parada');
  const b = z.object({
    status: z.enum(['FEITA', 'PARCIAL', 'RECUSADA', 'FECHADO', 'AVARIA']), quantidadeFeita: intOpc, recebedor: txt(120), ocorrencia: txt(500),
    hodometro: z.number().int().min(0).max(9_999_999).optional(),
    // v1.63.0: horário de recebimento informado pelo motorista (grava no Local do CNPJ) e o CNPJ, quando a parada não tem
    janela: janelaSchema.optional(), cnpj: txt(20),
    // v1.63.0: dados da NF e do canhoto (lidos por IA e conferidos) e as fotos
    nf: nfSchema.optional(), canhoto: canhotoSchema.optional(),
    fotoNf: fotoSchema, fotoCanhoto: fotoSchema,
  }).parse(req.body);
  if (b.nf?.nfChave && !chaveNfeValida(b.nf.nfChave)) throw badRequest('Chave de acesso da NF inválida: confira os 44 números');
  if (b.cnpj && ![0, 14].includes(soDig(b.cnpj).length)) throw badRequest('CNPJ inválido: informe os 14 dígitos');
  if (b.status !== 'FEITA' && !b.ocorrencia) throw badRequest('Descreva a ocorrência');
  if (b.status === 'PARCIAL' && (b.quantidadeFeita == null || (p.quantidade != null && b.quantidadeFeita >= p.quantidade))) throw badRequest('Entrega parcial: informe a quantidade feita, menor que a prevista');
  // o CNPJ do destinatário da NF também liga (ou cria) o Local da parada
  const cnpjLocal = b.cnpj || (p.tipo !== 'COLETA' ? b.nf?.nfDestinatarioCnpj ?? '' : '');
  const localId = (b.janela || cnpjLocal) ? await ligarLocalPorCnpj(orgOf(req), p, soDig(cnpjLocal).length === 14 ? cnpjLocal : '', b.nf?.nfDestinatarioNome ?? '', b.janela ?? null) : p.localId;
  const fotos = { ...(b.fotoNf !== undefined ? { fotoNf: b.fotoNf ? validarFoto(b.fotoNf) : null } : {}), ...(b.fotoCanhoto !== undefined ? { fotoCanhoto: b.fotoCanhoto ? validarFoto(b.fotoCanhoto) : null } : {}) };
  const u = await prisma.frotaParada.update({ where: { id: p.id }, omit: { fotoNf: true, fotoCanhoto: true }, data: { ...(b.nf ?? {}), ...(b.canhoto ?? {}), ...fotos, ...(b.nf?.nfNumero && !p.notaFiscal ? { notaFiscal: b.nf.nfNumero } : {}), localId, status: b.status, quantidadeFeita: b.quantidadeFeita ?? (b.status === 'FEITA' ? p.quantidade : null), recebedor: b.recebedor, ocorrencia: b.ocorrencia, hodometro: b.hodometro ?? null, feitaEm: new Date() } });
  auditar(req, 'rotas.parada.registrar', 'frota_parada', p.id, { status: p.status }, { status: u.status });
  res.json(u);
}));

// ---------------- v1.63.0: NF e canhoto (foto lida por IA) ----------------
/** Foto em data URL de até 5 MB (o navegador já comprime). undefined = mantém; null/"" = apaga. */
const FOTO_MAX_BYTES = 5 * 1024 * 1024;
const fotoSchema = z.union([z.null(), z.string().max(Math.ceil(FOTO_MAX_BYTES * 4 / 3) + 100, 'Foto muito grande: o máximo é 5 MB')]).optional();
function validarFoto(dataUrl: string): string {
  const m = /^data:([a-z/+.-]+);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(dataUrl.trim());
  if (!m) throw badRequest('Envie a foto como imagem JPG, PNG ou WEBP');
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > FOTO_MAX_BYTES) throw badRequest('Foto muito grande: o máximo é 5 MB');
  const real = detectImageMime(bytes);
  if (!real) throw badRequest('O arquivo não é uma imagem JPG, PNG ou WEBP');
  return `data:${real};base64,${bytes.toString('base64')}`;
}
const cnpjTxt = z.string().trim().max(20).default('').transform(soDig).refine((c) => [0, 11, 14].includes(c.length), 'CNPJ inválido');
const nfSchema = z.object({
  nfNumero: z.string().trim().max(12).default('').transform(soDig), nfSerie: z.string().trim().max(4).default('').transform(soDig),
  nfChave: z.string().trim().max(60).default('').transform(soDig), nfEmitenteCnpj: cnpjTxt, nfEmitenteNome: txt(120), nfDestinatarioCnpj: cnpjTxt, nfDestinatarioNome: txt(120),
  nfValorCents: z.union([z.null(), z.number().int().min(0).max(100_000_000_00)]).optional(), nfVolumes: z.union([z.null(), z.number().int().min(0).max(1_000_000)]).optional(),
  nfPesoKg: z.union([z.null(), z.number().min(0).max(1_000_000)]).optional(),
});
const canhotoSchema = z.object({ canhotoRecebedor: txt(120), canhotoDocumento: txt(40), canhotoDataHora: txt(40), canhotoAssinado: z.union([z.null(), z.boolean()]).optional() });

/** A leitura por IA está disponível? (para a tela avisar antes de tirar a foto) */
rotasRouter.get('/leitura-ia', ah(async (_req, res) => res.json({ disponivel: leituraIaPronta() })));

/** Lê a foto da NF ou do canhoto por IA (MCK IA / Gemini) e devolve os campos para o motorista conferir. Não grava nada. */
rotasRouter.post('/rotas/:id/paradas/:pid/ler-foto', ah(async (req, res) => {
  const r = await rotaVisivel(req, req.params.id);
  if (!r.paradas.some((x) => x.id === req.params.pid)) throw notFound('Parada');
  const b = z.object({ tipo: z.enum(['NF', 'CANHOTO']), imagem: z.string().max(Math.ceil(FOTO_MAX_BYTES * 4 / 3) + 100, 'Foto muito grande: o máximo é 5 MB') }).parse(req.body ?? {});
  const imagem = validarFoto(b.imagem);
  const orgId = orgOf(req);
  if (await mckQuotaHitToday(orgId).catch(() => false)) return res.json({ ok: false, motivo: 'cota', mensagem: 'Limite diário da MCK IA atingido. Preencha os campos à mão.' });
  const t0 = Date.now();
  const out = await lerFotoIa(imagem, b.tipo as TipoFoto);
  if (out.ok || out.motivo === 'falhou') {
    await prisma.aiUsage.create({ data: { orgId, provider: 'mck', model: out.ok ? out.modelo : 'gemini', success: out.ok, error: out.ok ? null : out.mensagem, latencyMs: Date.now() - t0, purpose: 'rotas-nf' } }).catch(() => undefined);
  }
  res.json(out);
}));

/** Fotos da parada (ficam fora da listagem por serem grandes). */
rotasRouter.get('/rotas/:id/paradas/:pid/fotos', ah(async (req, res) => {
  const r = await rotaVisivel(req, req.params.id);
  if (!r.paradas.some((x) => x.id === req.params.pid)) throw notFound('Parada');
  res.json(await prisma.frotaParada.findUnique({ where: { id: req.params.pid }, select: { fotoNf: true, fotoCanhoto: true } }));
}));

// ---------------- Painel ----------------
rotasRouter.get('/resumo', ah(async (req, res) => {
  const orgId = orgOf(req);
  const hoje = await hojeDa(orgId);
  const m = await motoristaDoUsuario(req);
  if (!gestor(req) && !m) return res.json({ hoje, motorista: false, rotasHoje: [], porStatus: {}, veiculos: 0, motoristas: 0, kmMes: 0, freteMesCents: 0, custosMesCents: 0, lucroMesCents: 0, vencimentos: [] });
  const mes = hoje.slice(0, 7);
  const filtroM = m ? { motoristaId: m.id } : {};
  const [rotasHoje, doMes, veiculos, motoristas] = await Promise.all([
    prisma.frotaRota.findMany({ where: { orgId, data: hoje, ...filtroM }, include: incluir, orderBy: { numero: 'asc' } }),
    prisma.frotaRota.findMany({ where: { orgId, data: { gte: `${mes}-01`, lte: `${mes}-31` }, status: { not: 'CANCELADA' }, ...filtroM }, select: { status: true, hodometroInicial: true, hodometroFinal: true, freteCents: true, combustivelCents: true, pedagioCents: true, outrosCustosCents: true } }),
    gestor(req) ? prisma.frotaVeiculo.findMany({ where: { orgId }, select: { placa: true, status: true, licenciamentoVence: true, seguroVence: true } }) : Promise.resolve([]),
    gestor(req) ? prisma.frotaMotorista.findMany({ where: { orgId }, select: { nome: true, status: true, cnhVence: true } }) : Promise.resolve([]),
  ]);
  const porStatus: Record<string, number> = {};
  for (const r of rotasHoje) porStatus[r.status] = (porStatus[r.status] ?? 0) + 1;
  res.json({
    hoje, motorista: !!m, rotasHoje: rotasHoje.map(visaoRota), porStatus,
    veiculos: veiculos.filter((v) => v.status === 'ATIVO').length, motoristas: motoristas.filter((x) => x.status === 'ATIVO').length,
    kmMes: doMes.reduce((s, r) => s + (kmReal(r.hodometroInicial, r.hodometroFinal) ?? 0), 0),
    // v1.66.0: frete, custos e lucro do mês (só o gestor vê valores)
    ...(() => { const t = totaisRotas(doMes); return gestor(req)
      ? { freteMesCents: t.freteCents, custosMesCents: t.custosCents, lucroMesCents: t.lucroCents, combustivelMesCents: t.combustivelCents, pedagioMesCents: t.pedagioCents, outrosMesCents: t.outrosCustosCents }
      : { freteMesCents: 0, custosMesCents: 0, lucroMesCents: 0, combustivelMesCents: 0, pedagioMesCents: 0, outrosMesCents: 0 }; })(),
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
    corpo = csv(['Número', 'Data', 'Hora prevista', 'Contratante', 'Status', 'Km previsto', 'Km real', 'Frete (R$)', 'Combustível (R$)', 'Pedágio (R$)', 'Outros custos (R$)', 'Lucro (R$)', 'Paradas', 'Observação'],
      l.map((r) => [r.numero, r.data, r.horaPrevista, r.contratante, r.status, r.kmPrevisto, kmReal(r.hodometroInicial, r.hodometroFinal), ...[r.freteCents, r.combustivelCents, r.pedagioCents, r.outrosCustosCents, lucroRotaCents(r)].map((c) => (c / 100).toFixed(2).replace('.', ',')), r.paradas.map((p) => `${p.seq}. ${p.nome}`).join(' | '), r.observacao]));
  } else throw notFound('Exportação');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="mck-rotas-${tipo}.csv"`);
  res.send(corpo);
}));
