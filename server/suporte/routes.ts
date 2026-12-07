/**
 * v1.65.0 — Suporte (chamados).
 *  - /api/suporte (qualquer papel da empresa): abrir chamado, listar e ver os da PRÓPRIA empresa, escrever no chat.
 *  - /api/master/suporte (só superadmin, com a 2FA do Master): lista de todos, responder, concluir com relatório,
 *    reenviar uma via e escolher o canal de WhatsApp do suporte.
 */
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { ah, badRequest, HttpError, notFound } from '../lib/http.js';
import { audit } from '../lib/audit.js';
import { orgOf } from '../auth/session.js';
import { PROVIDER_QR } from '../whatsapp/messaging.js';
import { qrManager } from '../whatsapp/qr/manager.js';
import { STATUS_CHAMADO, STATUS_CHAMADO_LABEL, formatarProtocolo, formatarSla, resumir, type StatusChamado } from './relatorio.js';
import {
  VIAS, MAX_EMAILS_EXTRAS, avisarChamadoNovo, concluirChamado, criarChamado, emailResposta, enviarVia, getSuporteConfig, lerAcoes, lerVia,
  setSuporteConfig, type ViaEnvio,
} from './service.js';
import type { SuporteChamado, SuporteMensagem } from '@prisma/client';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

function resumo(c: SuporteChamado & { org?: { name: string } | null; mensagens?: Pick<SuporteMensagem, 'autor' | 'createdAt'>[] }) {
  const ultima = c.mensagens?.[0];
  return {
    id: c.id, protocolo: c.protocolo, protocoloLabel: formatarProtocolo(c.protocolo), orgId: c.orgId, empresa: c.org?.name ?? null,
    abertoEm: c.abertoEm.toISOString(), solicitanteNome: c.solicitanteNome, motivo: c.motivo, motivoResumo: resumir(c.motivo),
    status: c.status, statusLabel: STATUS_CHAMADO_LABEL[c.status as StatusChamado] ?? c.status,
    concluidoEm: iso(c.concluidoEm), slaMinutos: c.slaMinutos, slaLabel: c.slaMinutos === null ? null : formatarSla(c.slaMinutos),
    /** Última mensagem do chat é do cliente: o suporte deve responder. */
    aguardandoSuporte: c.status !== 'CONCLUIDO' && (!ultima || ultima.autor === 'CLIENTE'),
  };
}

function detalhe(c: SuporteChamado & { org: { name: string }; mensagens: SuporteMensagem[] }, master: boolean) {
  return {
    ...resumo({ ...c, mensagens: [...c.mensagens].reverse() }),
    solicitanteWhatsapp: c.solicitanteWhatsapp, solicitanteEmail: c.solicitanteEmail,
    relatorio: c.relatorio,
    mensagens: c.mensagens.map((m) => ({ id: m.id, autor: m.autor, autorNome: m.autorNome, texto: m.texto, relatorio: m.relatorio, createdAt: m.createdAt.toISOString() })),
    ...(master ? {
      primeiraRespostaEm: iso(c.primeiraRespostaEm),
      descricaoIncidente: c.descricaoIncidente || c.motivo, diagnostico: c.diagnostico, acoesCorretivas: lerAcoes(c.acoesCorretivas),
      envios: Object.fromEntries(VIAS.map((v) => [v, lerVia(v === 'chat' ? c.envioChat : v === 'whatsapp' ? c.envioWhatsapp : c.envioEmail)])),
    } : {}),
  };
}

const texto = (max: number) => z.string().trim().min(1).max(max);
const mensagemSchema = z.object({ texto: texto(4000) });

// =====================================================================
// Cliente
// =====================================================================
export const suporteRouter = Router();

/** Valores sugeridos no formulário: nome, telefone e e-mail do usuário logado. */
suporteRouter.get('/padrao', ah(async (req, res) => {
  const u = await prisma.user.findUnique({ where: { id: req.auth!.userId }, select: { name: true, email: true, phone: true, celular: true } });
  res.json({ solicitanteNome: u?.name ?? '', solicitanteWhatsapp: u?.celular ?? u?.phone ?? '', solicitanteEmail: u?.email ?? '' });
}));

suporteRouter.get('/chamados', ah(async (req, res) => {
  const orgId = orgOf(req);
  const items = await prisma.suporteChamado.findMany({
    where: { orgId }, orderBy: { abertoEm: 'desc' }, take: 200,
    include: { mensagens: { orderBy: { createdAt: 'desc' }, take: 1, select: { autor: true, createdAt: true } } },
  });
  res.json({ items: items.map(resumo) });
}));

const abrirSchema = z.object({
  solicitanteNome: texto(120),
  solicitanteWhatsapp: z.string().trim().max(30).optional().default('').refine((v) => !v || v.replace(/\D/g, '').length >= 10, 'número inválido (DDD + número)'),
  solicitanteEmail: z.union([z.literal(''), z.string().trim().email().max(200)]).optional().default(''),
  motivo: texto(4000),
});

suporteRouter.post('/chamados', ah(async (req, res) => {
  const orgId = orgOf(req);
  const b = abrirSchema.parse(req.body);
  const recentes = await prisma.suporteChamado.count({ where: { orgId, abertoEm: { gte: new Date(Date.now() - 3600_000) } } });
  if (recentes >= 10) throw new HttpError(429, 'Muitos chamados abertos na última hora. Use o chat de um chamado aberto.');
  const c = await criarChamado({
    orgId, abertoPorUserId: req.auth!.userId, solicitanteNome: b.solicitanteNome, solicitanteWhatsapp: b.solicitanteWhatsapp,
    solicitanteEmail: b.solicitanteEmail.toLowerCase(), motivo: b.motivo,
  });
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true } });
  await audit(req, 'suporte.chamado.aberto', { entity: 'SuporteChamado', entityId: c.id, meta: { protocolo: formatarProtocolo(c.protocolo) } });
  void avisarChamadoNovo(c, org?.name ?? ''); // segundo plano: não atrasa a resposta
  res.status(201).json(resumo({ ...c, org, mensagens: [] }));
}));

async function chamadoDaEmpresa(orgId: string, id: string) {
  const c = await prisma.suporteChamado.findFirst({ where: { id, orgId }, include: { org: { select: { name: true } }, mensagens: { orderBy: { createdAt: 'asc' } } } });
  if (!c) throw notFound('Chamado');
  return c;
}

suporteRouter.get('/chamados/:id', ah(async (req, res) => {
  res.json(detalhe(await chamadoDaEmpresa(orgOf(req), req.params.id), false));
}));

suporteRouter.post('/chamados/:id/mensagens', ah(async (req, res) => {
  const orgId = orgOf(req);
  const c = await chamadoDaEmpresa(orgId, req.params.id);
  if (c.status === 'CONCLUIDO') throw new HttpError(409, 'Este chamado já foi concluído. Se precisar, abra um novo chamado.');
  const { texto: t } = mensagemSchema.parse(req.body);
  const u = await prisma.user.findUnique({ where: { id: req.auth!.userId }, select: { name: true } });
  await prisma.suporteMensagem.create({ data: { chamadoId: c.id, autor: 'CLIENTE', userId: req.auth!.userId, autorNome: u?.name ?? '', texto: t } });
  await audit(req, 'suporte.chamado.mensagem', { entity: 'SuporteChamado', entityId: c.id, meta: { protocolo: formatarProtocolo(c.protocolo) } });
  res.status(201).json(detalhe(await chamadoDaEmpresa(orgId, c.id), false));
}));

// =====================================================================
// Master (montado em /api/master/suporte, já atrás do requireSuperAdmin)
// =====================================================================
export const suporteMasterRouter = Router();

async function chamadoMaster(id: string) {
  const c = await prisma.suporteChamado.findUnique({ where: { id }, include: { org: { select: { name: true } }, mensagens: { orderBy: { createdAt: 'asc' } } } });
  if (!c) throw notFound('Chamado');
  return c;
}

async function contadores() {
  const g = await prisma.suporteChamado.groupBy({ by: ['status'], _count: { _all: true } });
  const n = (s: string) => g.find((x) => x.status === s)?._count._all ?? 0;
  return { abertos: n('ABERTO'), emAtendimento: n('EM_ATENDIMENTO'), concluidos: n('CONCLUIDO') };
}

suporteMasterRouter.get('/contador', ah(async (_req, res) => { res.json(await contadores()); }));

suporteMasterRouter.get('/chamados', ah(async (req, res) => {
  const status = typeof req.query.status === 'string' && (STATUS_CHAMADO as readonly string[]).includes(req.query.status) ? req.query.status : undefined;
  const orgId = typeof req.query.orgId === 'string' && req.query.orgId ? req.query.orgId : undefined;
  const items = await prisma.suporteChamado.findMany({
    where: { ...(status ? { status } : {}), ...(orgId ? { orgId } : {}) }, orderBy: { abertoEm: 'desc' }, take: 300,
    include: { org: { select: { name: true } }, mensagens: { orderBy: { createdAt: 'desc' }, take: 1, select: { autor: true, createdAt: true } } },
  });
  const empresas = await prisma.suporteChamado.groupBy({ by: ['orgId'], _count: { _all: true } });
  const nomes = await prisma.organization.findMany({ where: { id: { in: empresas.map((e) => e.orgId) } }, select: { id: true, name: true } });
  res.json({ contadores: await contadores(), empresas: nomes.sort((a, b) => a.name.localeCompare(b.name)), items: items.map(resumo) });
}));

suporteMasterRouter.get('/chamados/:id', ah(async (req, res) => { res.json(detalhe(await chamadoMaster(req.params.id), true)); }));

suporteMasterRouter.post('/chamados/:id/mensagens', ah(async (req, res) => {
  const c = await chamadoMaster(req.params.id);
  if (c.status === 'CONCLUIDO') throw new HttpError(409, 'Chamado já concluído');
  const { texto: t } = mensagemSchema.parse(req.body);
  const agora = new Date();
  await prisma.suporteMensagem.create({ data: { chamadoId: c.id, autor: 'SUPORTE', userId: req.auth!.userId, autorNome: 'Suporte MCK', texto: t } });
  await prisma.suporteChamado.update({ where: { id: c.id }, data: { status: 'EM_ATENDIMENTO', ...(c.primeiraRespostaEm ? {} : { primeiraRespostaEm: agora }) } });
  const email = await emailResposta(c, t);
  await audit(req, 'master.suporte.resposta', { orgId: c.orgId, entity: 'SuporteChamado', entityId: c.id, meta: { protocolo: formatarProtocolo(c.protocolo), email: email.ok ? 'enviado' : email.erro } });
  res.status(201).json({ ...detalhe(await chamadoMaster(c.id), true), emailResposta: email });
}));

const relatorioSchema = z.object({
  descricaoIncidente: z.string().trim().max(4000).optional().default(''),
  diagnostico: z.string().trim().max(4000).optional().default(''),
  acoesCorretivas: z.array(z.string().trim().max(1000)).max(50).optional().default([]),
});

/** Salva o rascunho do relatório (sem concluir). */
suporteMasterRouter.put('/chamados/:id/relatorio', ah(async (req, res) => {
  const c = await chamadoMaster(req.params.id);
  if (c.status === 'CONCLUIDO') throw new HttpError(409, 'Chamado já concluído');
  const b = relatorioSchema.parse(req.body);
  await prisma.suporteChamado.update({ where: { id: c.id }, data: { descricaoIncidente: b.descricaoIncidente, diagnostico: b.diagnostico, acoesCorretivas: JSON.stringify(b.acoesCorretivas.filter(Boolean)) } });
  res.json(detalhe(await chamadoMaster(c.id), true));
}));

suporteMasterRouter.post('/chamados/:id/concluir', ah(async (req, res) => {
  const c = await chamadoMaster(req.params.id);
  if (c.status === 'CONCLUIDO') throw new HttpError(409, 'Chamado já concluído. Use "Reenviar" para mandar o relatório de novo.');
  const b = relatorioSchema.parse(req.body);
  if (!b.diagnostico) throw badRequest('Preencha o Diagnóstico / Causa raiz');
  if (!b.acoesCorretivas.some((a) => a.trim())) throw badRequest('Informe pelo menos uma ação corretiva');
  const r = await concluirChamado(c.id, { descricaoIncidente: b.descricaoIncidente, diagnostico: b.diagnostico, acoesCorretivas: b.acoesCorretivas, userId: req.auth!.userId });
  await audit(req, 'master.suporte.concluido', {
    orgId: c.orgId, entity: 'SuporteChamado', entityId: c.id,
    meta: { protocolo: formatarProtocolo(c.protocolo), ...Object.fromEntries(VIAS.map((v) => [v, r.resultados[v].ok ? 'ok' : 'falha'])) },
  });
  res.json({ ...detalhe(await chamadoMaster(c.id), true), resultados: r.resultados });
}));

const viaSchema = z.object({ via: z.enum(['chat', 'whatsapp', 'email']) });
suporteMasterRouter.post('/chamados/:id/reenviar', ah(async (req, res) => {
  const c = await chamadoMaster(req.params.id);
  if (c.status !== 'CONCLUIDO' || !c.relatorio) throw new HttpError(409, 'Só dá para reenviar o relatório de um chamado concluído');
  const { via } = viaSchema.parse(req.body);
  const r = await enviarVia(c.id, via as ViaEnvio);
  await audit(req, 'master.suporte.reenvio', { orgId: c.orgId, entity: 'SuporteChamado', entityId: c.id, meta: { protocolo: formatarProtocolo(c.protocolo), via, resultado: r.ok ? 'ok' : r.erro } });
  res.json({ ...detalhe(await chamadoMaster(c.id), true), resultado: r });
}));

// ---------- Configuração: canal de WhatsApp do suporte ----------
const mascarar = (p: string | null | undefined) => { const d = (p ?? '').replace(/\D/g, ''); return d.length >= 4 ? `final ${d.slice(-4)}` : null; };

suporteMasterRouter.get('/config', ah(async (_req, res) => {
  const { channelId, emailsExtras } = await getSuporteConfig();
  const chans = await prisma.channel.findMany({ where: { provider: PROVIDER_QR }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, displayPhone: true, status: true, orgId: true } });
  const orgs = await prisma.organization.findMany({ where: { id: { in: [...new Set(chans.map((c) => c.orgId))] } }, select: { id: true, name: true } });
  const nome = new Map(orgs.map((o) => [o.id, o.name]));
  res.json({
    channelId, emailsExtras, maxEmailsExtras: MAX_EMAILS_EXTRAS,
    canais: chans.map((c) => ({ id: c.id, name: c.name, empresa: nome.get(c.orgId) ?? '', final: mascarar(c.displayPhone), conectado: qrManager.canSend(c.id), status: c.status })),
  });
}));

const configSchema = z.object({
  channelId: z.string().min(1).nullable().optional(),
  emailsExtras: z.array(z.string().trim().toLowerCase().email().max(200)).max(MAX_EMAILS_EXTRAS, `no máximo ${MAX_EMAILS_EXTRAS} e-mails`).optional(),
});

suporteMasterRouter.put('/config', ah(async (req, res) => {
  const b = configSchema.parse(req.body);
  if (b.channelId) {
    const ch = await prisma.channel.findUnique({ where: { id: b.channelId }, select: { provider: true } });
    if (!ch) throw notFound('Canal');
    if (ch.provider !== PROVIDER_QR) throw badRequest('Escolha um WhatsApp conectado por QR code');
  }
  const emailsExtras = b.emailsExtras ? [...new Set(b.emailsExtras)] : undefined;
  await setSuporteConfig({ channelId: b.channelId, emailsExtras });
  await audit(req, 'master.suporte.config', { orgId: null, meta: { channelId: b.channelId, emailsExtras: emailsExtras?.length } });
  res.json(await getSuporteConfig());
}));
