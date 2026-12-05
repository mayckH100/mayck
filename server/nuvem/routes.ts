import { Router } from 'express';
import { gunzipSync, gzipSync } from 'node:zlib';
import { z } from 'zod';
import { prisma } from '../db.js';
import { ah, badRequest, HttpError } from '../lib/http.js';
import { requireAuth } from '../auth/session.js';
import { requireActiveSubscription } from '../billing/routes.js';
import { decryptText, deriveKey, encryptText } from '../lib/crypto.js';

/**
 * 2.8.0 — Seus dados na nuvem (/api/nuvem). O app envia o mesmo JSON do backup em arquivo; o servidor
 * compacta, cifra e guarda uma cópia por usuário. Só o dono lê. Exige assinatura ativa (402 se vencida).
 *  GET    /        → { exists, rev, sizeBytes, updatedAt, deviceName }
 *  GET    /dados   → { rev, updatedAt, json }
 *  PUT    /        → { json, baseRev, deviceName } grava; 409 se baseRev ≠ rev atual (outro aparelho gravou antes)
 *  DELETE /        → apaga a cópia
 */
export const nuvemRouter = Router();
nuvemRouter.use(requireAuth, requireActiveSubscription);
export const NUVEM_MAX_BYTES = 20 * 1024 * 1024;
const key = () => deriveKey('dados-nuvem');

const meta = (d: { rev: number; sizeBytes: number; updatedAt: Date; deviceName: string | null } | null) =>
  d ? { exists: true, rev: d.rev, sizeBytes: d.sizeBytes, updatedAt: d.updatedAt.toISOString(), deviceName: d.deviceName } : { exists: false, rev: 0, sizeBytes: 0, updatedAt: null, deviceName: null };

nuvemRouter.get('/', ah(async (req, res) => {
  const d = await prisma.dadosNuvem.findUnique({ where: { userId: req.auth!.userId }, select: { rev: true, sizeBytes: true, updatedAt: true, deviceName: true } });
  res.json(meta(d));
}));

nuvemRouter.get('/dados', ah(async (req, res) => {
  const d = await prisma.dadosNuvem.findUnique({ where: { userId: req.auth!.userId } });
  if (!d) throw new HttpError(404, 'Nenhuma cópia na nuvem.');
  const json = gunzipSync(Buffer.from(decryptText(d.payload, key()), 'base64')).toString('utf8');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ rev: d.rev, updatedAt: d.updatedAt.toISOString(), json });
}));

nuvemRouter.put('/', ah(async (req, res) => {
  const body = z.object({ json: z.string().min(2), baseRev: z.number().int().min(0), deviceName: z.string().trim().max(60).optional() }).parse(req.body);
  const size = Buffer.byteLength(body.json, 'utf8');
  if (size > NUVEM_MAX_BYTES) throw new HttpError(413, 'Seus dados passaram de 20 MB. Apague comprovantes antigos ou use o backup em arquivo.');
  let parsed: any;
  try { parsed = JSON.parse(body.json); } catch { throw badRequest('Dados inválidos.'); }
  if (parsed?.app !== 'minha-caixa-kofre') throw badRequest('Dados inválidos.');
  const userId = req.auth!.userId;
  const payload = encryptText(gzipSync(Buffer.from(body.json, 'utf8')).toString('base64'), key());
  const deviceName = body.deviceName || null;
  const cur = await prisma.dadosNuvem.findUnique({ where: { userId }, select: { rev: true } });
  if ((cur?.rev ?? 0) !== body.baseRev) throw new HttpError(409, 'Outro aparelho salvou dados mais novos na nuvem.', { code: 'CONFLITO', rev: cur?.rev ?? 0 });
  let saved;
  if (!cur) {
    saved = await prisma.dadosNuvem.create({ data: { userId, payload, sizeBytes: size, deviceName } });
  } else {
    // Grava só se ninguém gravou entre a leitura e agora.
    const r = await prisma.dadosNuvem.updateMany({ where: { userId, rev: body.baseRev }, data: { payload, sizeBytes: size, deviceName, rev: { increment: 1 } } });
    if (r.count === 0) throw new HttpError(409, 'Outro aparelho salvou dados mais novos na nuvem.', { code: 'CONFLITO' });
    saved = await prisma.dadosNuvem.findUniqueOrThrow({ where: { userId } });
  }
  res.json(meta(saved));
}));

nuvemRouter.delete('/', ah(async (req, res) => {
  await prisma.dadosNuvem.deleteMany({ where: { userId: req.auth!.userId } });
  res.json(meta(null));
}));
