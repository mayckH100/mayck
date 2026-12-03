import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { ah, badRequest, HttpError } from '../lib/http.js';
import { requireAuth } from '../auth/session.js';
import { CATEGORIAS, PAGAMENTOS, PAGAMENTO_LABEL, type Pagamento } from './extrator.js';
import { descricaoOf, doubtful, parseConfidence, semanticKeyOf } from './service.js';
import type { ComprovanteLancamento } from '@prisma/client';

/**
 * 2.7.0 — Caixa de entrada dos comprovantes enviados pelo WhatsApp (só os do próprio usuário):
 *  - GET  /api/comprovantes                 confirmados (a importar) + aguardando confirmação;
 *  - GET  /api/comprovantes/:id/arquivo     a imagem/PDF (vira o comprovante da despesa no app);
 *  - POST /api/comprovantes/:id/importado   o app criou a despesa (idempotente);
 *  - POST /api/comprovantes/:id/confirmar   confirma (com correções opcionais) um item aguardando;
 *  - POST /api/comprovantes/:id/cancelar    cancela um item aguardando ou confirmado (ainda não importado).
 */
export const comprovantesRouter = Router();
comprovantesRouter.use(requireAuth);

export function itemView(c: ComprovanteLancamento) {
  return {
    id: c.id, status: c.status, origem: 'whatsapp' as const,
    descricao: descricaoOf(c), estabelecimento: c.estabelecimento, valorCents: c.valorCents, data: c.data,
    categoria: c.categoria, pagamento: c.pagamento, pagamentoLabel: c.pagamento ? PAGAMENTO_LABEL[c.pagamento as Pagamento] ?? c.pagamento : null,
    duvidas: c.status === 'aguardando_confirmacao' ? doubtful(c) : [],
    confianca: parseConfidence(c.confidenceJson),
    temArquivo: !!c.imageData, arquivoMime: c.imageMime,
    createdAt: c.createdAt.toISOString(), expiresAt: c.expiresAt?.toISOString() ?? null,
  };
}

const own = async (userId: string, id: string) => {
  const c = await prisma.comprovanteLancamento.findFirst({ where: { id, userId } });
  if (!c) throw new HttpError(404, 'Comprovante não encontrado.');
  return c;
};

comprovantesRouter.get('/', ah(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const now = new Date();
  const items = await prisma.comprovanteLancamento.findMany({
    where: { userId: req.auth!.userId, OR: [{ status: 'confirmado' }, { status: 'aguardando_confirmacao', expiresAt: { gt: now } }] },
    orderBy: { createdAt: 'asc' }, take: 100,
  });
  res.json({
    confirmados: items.filter((i) => i.status === 'confirmado').map(itemView),
    aguardando: items.filter((i) => i.status === 'aguardando_confirmacao').map(itemView),
  });
}));

comprovantesRouter.get('/:id/arquivo', ah(async (req, res) => {
  const c = await own(req.auth!.userId, req.params.id);
  if (!c.imageData) throw new HttpError(404, 'O arquivo deste comprovante não está mais disponível.');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', c.imageMime || 'application/octet-stream');
  res.send(Buffer.from(c.imageData));
}));

comprovantesRouter.post('/:id/importado', ah(async (req, res) => {
  const c = await own(req.auth!.userId, req.params.id);
  if (c.status === 'importado') { res.json({ ok: true }); return; }
  if (c.status !== 'confirmado') throw new HttpError(409, 'Este comprovante não está confirmado.');
  await prisma.comprovanteLancamento.updateMany({ where: { id: c.id, status: 'confirmado' }, data: { status: 'importado', importedAt: new Date() } });
  res.json({ ok: true });
}));

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida');
comprovantesRouter.post('/:id/confirmar', ah(async (req, res) => {
  const body = z.object({
    valorCents: z.number().int().min(1, 'Informe o valor.').max(1_000_000_000).optional(),
    data: isoDate.optional(),
    estabelecimento: z.string().trim().max(80).nullish(),
    descricao: z.string().trim().max(60).nullish(),
    categoria: z.enum(CATEGORIAS).optional(),
    pagamento: z.enum(PAGAMENTOS).optional(),
  }).parse(req.body ?? {});
  const c = await own(req.auth!.userId, req.params.id);
  if (c.status !== 'aguardando_confirmacao' || !c.expiresAt || c.expiresAt <= new Date()) throw new HttpError(409, 'Este comprovante não está mais esperando confirmação.');
  const next = {
    valorCents: body.valorCents ?? c.valorCents, data: body.data ?? c.data,
    estabelecimento: body.estabelecimento !== undefined ? body.estabelecimento || null : c.estabelecimento,
    descricao: body.descricao !== undefined ? body.descricao || null : c.descricao,
    categoria: body.categoria ?? c.categoria, pagamento: body.pagamento ?? c.pagamento,
  };
  if (!next.valorCents || !next.data) throw badRequest('Informe o valor e a data antes de confirmar.');
  const updated = await prisma.comprovanteLancamento.update({
    where: { id: c.id },
    data: { ...next, semanticKey: semanticKeyOf(next.valorCents, next.data, next.estabelecimento), status: 'confirmado', confirmedAt: new Date(), expiresAt: null },
  });
  res.json(itemView(updated));
}));

comprovantesRouter.post('/:id/cancelar', ah(async (req, res) => {
  const c = await own(req.auth!.userId, req.params.id);
  if (c.status === 'cancelado') { res.json({ ok: true }); return; }
  if (c.status === 'importado') throw new HttpError(409, 'Esta despesa já entrou no app: exclua a conta por lá.');
  await prisma.comprovanteLancamento.update({ where: { id: c.id }, data: { status: 'cancelado', cancelledAt: new Date() } });
  res.json({ ok: true });
}));
