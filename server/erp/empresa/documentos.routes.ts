/**
 * v1.60.0 — /api/erp/empresa/documentos: documentos da empresa (só Proprietário/Administrador).
 *  GET    /            lista (sem o arquivo) com status e dias até o vencimento
 *  GET    /tipos       tipos sugeridos
 *  GET    /:id/arquivo o arquivo (inline)
 *  POST   /            cria;  PUT /:id altera (arquivo: data URL = troca, null = remove, ausente = mantém);  DELETE /:id
 * Trocar o vencimento ou os dias de aviso zera o histórico de avisos (o ciclo recomeça).
 */
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db.js';
import { ah, badRequest, notFound } from '../../lib/http.js';
import { orgOf, requireRole } from '../../auth/session.js';
import { auditar } from '../shared/auditoria.js';
import { isoValida } from '../financeiro/parcelas.js';
import { agoraLocal, notificarProprietario } from '../alertas/alertas.js';
import { erpLiberado } from '../../billing/erpAccess.js';
import { ARQUIVO_MAX_BYTES, TIPOS_DOCUMENTO, TIPO_IDS, faixaAtual, linhaAviso, nomeDoTipo, statusDocumento, tipoPelosBytes } from './documentosEmpresa.js';
import { soEnviados } from '../../lib/soEnviados.js';

export const documentosEmpresaRouter = Router();
documentosEmpresaRouter.use(requireRole('OWNER', 'ADMIN'));

const SEM_ARQUIVO = { id: true, tipo: true, nome: true, numero: true, orgao: true, emissao: true, vencimento: true, avisoDias: true, observacao: true, arquivoNome: true, arquivoTipo: true, arquivoBytes: true, ultimoAvisoFaixa: true, createdAt: true, updatedAt: true } as const;

async function hojeDa(orgId: string) {
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { timezone: true } });
  return agoraLocal(org?.timezone || 'America/Sao_Paulo').dia;
}

function lerArquivo(dataUrl: string, nome?: string | null) {
  const m = /^data:([\w./+-]+);base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!m) throw badRequest('Arquivo inválido');
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length) throw badRequest('Arquivo vazio');
  if (buf.length > ARQUIVO_MAX_BYTES) throw badRequest('Arquivo muito grande: o máximo é 5 MB');
  const tipo = tipoPelosBytes(buf);
  if (!tipo) throw badRequest('Envie PDF, JPG, PNG ou WEBP');
  return { arquivo: `data:${tipo};base64,${buf.toString('base64')}`, arquivoTipo: tipo, arquivoBytes: buf.length, arquivoNome: (nome || 'documento').slice(0, 120) };
}

const data = z.union([z.literal(''), z.null(), z.string().refine(isoValida, 'Data inválida (use AAAA-MM-DD)')]).transform((v) => v || null);
const base = z.object({
  tipo: z.enum(TIPO_IDS),
  nome: z.string().trim().max(120).default(''),
  numero: z.string().trim().max(60).default(''),
  orgao: z.string().trim().max(120).default(''),
  emissao: data.optional(),
  vencimento: data.optional(),
  avisoDias: z.number().int().min(1, 'Aviso: de 1 a 365 dias').max(365, 'Aviso: de 1 a 365 dias').default(30),
  observacao: z.string().trim().max(500).default(''),
  arquivo: z.union([z.string().max(8_000_000), z.null()]).optional(),
  arquivoNome: z.string().trim().max(200).optional(),
});

function visao(d: any, hoje: string) {
  const { status, dias } = statusDocumento(d.vencimento, d.avisoDias, hoje);
  const { arquivo: _a, ultimoAvisoDia: _u, ...resto } = d;
  return { ...resto, status, dias, temArquivo: !!d.arquivoTipo };
}

documentosEmpresaRouter.get('/tipos', (_req, res) => res.json(TIPOS_DOCUMENTO));

documentosEmpresaRouter.get('/', ah(async (req, res) => {
  const orgId = orgOf(req);
  const [l, hoje] = await Promise.all([prisma.erpDocumentoEmpresa.findMany({ where: { orgId }, select: SEM_ARQUIVO }), hojeDa(orgId)]);
  const ordem = { VENCIDO: 0, VENCE_HOJE: 1, VENCENDO: 2, EM_DIA: 3, SEM_VENCIMENTO: 4 } as const;
  const v = l.map((d) => visao(d, hoje)).sort((a, b) => ordem[a.status as keyof typeof ordem] - ordem[b.status as keyof typeof ordem] || (a.dias ?? 1e9) - (b.dias ?? 1e9) || a.nome.localeCompare(b.nome));
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({ hoje, documentos: v });
}));

documentosEmpresaRouter.get('/:id/arquivo', ah(async (req, res) => {
  const d = await prisma.erpDocumentoEmpresa.findFirst({ where: { id: req.params.id, orgId: orgOf(req) }, select: { arquivo: true, arquivoTipo: true, arquivoNome: true } });
  if (!d?.arquivo || !d.arquivoTipo) throw notFound('Arquivo');
  const buf = Buffer.from(d.arquivo.slice(d.arquivo.indexOf(',') + 1), 'base64');
  res.setHeader('Content-Type', d.arquivoTipo);
  res.setHeader('Content-Disposition', `inline; filename="${(d.arquivoNome || 'documento').replace(/[^\w.\- ]/g, '_')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(buf);
}));

documentosEmpresaRouter.post('/', ah(async (req, res) => {
  const orgId = orgOf(req);
  const b = base.parse(req.body);
  if (await prisma.erpDocumentoEmpresa.count({ where: { orgId } }) >= 200) throw badRequest('Limite de 200 documentos');
  const arq = b.arquivo ? lerArquivo(b.arquivo, b.arquivoNome) : {};
  const d = await prisma.erpDocumentoEmpresa.create({ data: {
    orgId, tipo: b.tipo, nome: b.nome || nomeDoTipo(b.tipo), numero: b.numero, orgao: b.orgao, emissao: b.emissao ?? null,
    vencimento: b.vencimento ?? null, avisoDias: b.avisoDias, observacao: b.observacao, ...arq,
  }, select: SEM_ARQUIVO });
  auditar(req, 'documento_empresa.criar', 'erp_documento_empresa', d.id, null, { tipo: d.tipo, nome: d.nome, vencimento: d.vencimento });
  res.status(201).json(visao(d, await hojeDa(orgId)));
}));

documentosEmpresaRouter.put('/:id', ah(async (req, res) => {
  const orgId = orgOf(req);
  const antes = await prisma.erpDocumentoEmpresa.findFirst({ where: { id: req.params.id, orgId }, select: SEM_ARQUIVO });
  if (!antes) throw notFound('Documento');
  const b = soEnviados(base.partial(), req.body);
  const arq = b.arquivo === null ? { arquivo: null, arquivoNome: null, arquivoTipo: null, arquivoBytes: null } : b.arquivo ? lerArquivo(b.arquivo, b.arquivoNome) : {};
  const novoVenc = b.vencimento === undefined ? antes.vencimento : b.vencimento;
  const novoAviso = b.avisoDias ?? antes.avisoDias;
  const reinicia = novoVenc !== antes.vencimento || novoAviso !== antes.avisoDias;
  const d = await prisma.erpDocumentoEmpresa.update({ where: { id: antes.id }, data: {
    ...(b.tipo ? { tipo: b.tipo } : {}), ...(b.nome !== undefined ? { nome: b.nome || nomeDoTipo(b.tipo ?? antes.tipo) } : {}),
    ...(b.numero !== undefined ? { numero: b.numero } : {}), ...(b.orgao !== undefined ? { orgao: b.orgao } : {}),
    ...(b.emissao !== undefined ? { emissao: b.emissao } : {}), ...(b.observacao !== undefined ? { observacao: b.observacao } : {}),
    vencimento: novoVenc, avisoDias: novoAviso, ...arq,
    ...(reinicia ? { ultimoAvisoFaixa: null, ultimoAvisoDia: null } : {}),
  }, select: SEM_ARQUIVO });
  auditar(req, 'documento_empresa.alterar', 'erp_documento_empresa', d.id, { vencimento: antes.vencimento, avisoDias: antes.avisoDias }, { vencimento: d.vencimento, avisoDias: d.avisoDias, arquivo: b.arquivo === undefined ? 'mantido' : b.arquivo ? 'trocado' : 'removido' });
  res.json(visao(d, await hojeDa(orgId)));
}));

documentosEmpresaRouter.delete('/:id', ah(async (req, res) => {
  const orgId = orgOf(req);
  const d = await prisma.erpDocumentoEmpresa.findFirst({ where: { id: req.params.id, orgId }, select: { id: true, nome: true } });
  if (!d) throw notFound('Documento');
  await prisma.erpDocumentoEmpresa.delete({ where: { id: d.id } });
  auditar(req, 'documento_empresa.excluir', 'erp_documento_empresa', d.id, { nome: d.nome }, null);
  res.json({ ok: true });
}));

/**
 * Tick (a cada 5 min, junto dos alertas do ERP): entre 8h e 20h locais, para cada documento que entrou numa faixa nova
 * (avisoDias, 15, 7, 1, 0 dias ou vencido), manda UM aviso por empresa por WhatsApp e e-mail ao proprietário.
 * Cada documento avisa no máximo uma vez por dia e uma vez por faixa. Nunca lança.
 */
export async function tickDocumentosEmpresa(now = new Date(), avisar = notificarProprietario) {
  try {
    const docs = await prisma.erpDocumentoEmpresa.findMany({ where: { vencimento: { not: null } }, select: { id: true, orgId: true, nome: true, vencimento: true, avisoDias: true, ultimoAvisoFaixa: true, ultimoAvisoDia: true } });
    const porOrg = new Map<string, typeof docs>();
    for (const d of docs) porOrg.set(d.orgId, [...(porOrg.get(d.orgId) ?? []), d]);
    for (const [orgId, lista] of porOrg) {
      const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { timezone: true } });
      const { dia, hora } = agoraLocal(org?.timezone || 'America/Sao_Paulo', now);
      if (hora < 8 || hora >= 20) continue;
      const novos = lista.filter((d) => { const f = faixaAtual(d.vencimento, d.avisoDias, dia); return f && f !== d.ultimoAvisoFaixa && d.ultimoAvisoDia !== dia; });
      if (!novos.length) continue;
      if (!(await erpLiberado(orgId, now))) continue;
      const marcados: typeof novos = [];
      for (const d of novos) {
        const f = faixaAtual(d.vencimento, d.avisoDias, dia)!;
        // Reserva atômica (evita aviso duplicado com mais de uma instância).
        const r = await prisma.erpDocumentoEmpresa.updateMany({ where: { id: d.id, ultimoAvisoFaixa: d.ultimoAvisoFaixa, vencimento: d.vencimento }, data: { ultimoAvisoFaixa: f, ultimoAvisoDia: dia } });
        if (r.count) marcados.push(d);
      }
      if (!marcados.length) continue;
      const linhas = marcados.map((d) => linhaAviso({ nome: d.nome, vencimento: d.vencimento! }, dia));
      await avisar(orgId, marcados.length === 1 ? 'Documento da empresa vencendo' : `${marcados.length} documentos da empresa vencendo`,
        `${linhas.join('\n')}\n\nRenove e atualize a data em MCK ERP › Documentos da empresa.`);
    }
  } catch (e) { console.error('[erp-documentos]', (e as Error).message); }
}
