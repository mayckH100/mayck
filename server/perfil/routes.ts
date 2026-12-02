import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../db.js';
import { ah, badRequest, HttpError } from '../lib/http.js';
import { requireAuth } from '../auth/session.js';
import { meResponse } from '../auth/routes.js';
import { passwordChangedMail, sendMailLater } from '../lib/mailer.js';

/**
 * Perfil: editar nome, trocar senha (pede a atual) e foto.
 * A foto chega já redimensionada pelo app (até 512×512, JPEG) e o servidor confere tipo (pelos bytes) e tamanho
 * (até 300 KB) antes de guardar no banco. Servida em /api/perfil/foto só para o próprio usuário.
 */
export const perfilRouter = Router();
perfilRouter.use(requireAuth);
export const AVATAR_MAX_BYTES = 300 * 1024;

perfilRouter.put('/', ah(async (req, res) => {
  const { name } = z.object({ name: z.string().trim().min(2, 'Informe seu nome').max(100) }).parse(req.body);
  await prisma.user.update({ where: { id: req.auth!.userId }, data: { name } });
  res.json(await meResponse(req.auth!.userId, req.auth!.csrfToken));
}));

perfilRouter.post('/senha', ah(async (req, res) => {
  const body = z.object({ atual: z.string().min(1, 'Informe a senha atual').max(200), nova: z.string().min(8, 'A nova senha precisa ter pelo menos 8 caracteres').max(200) }).parse(req.body);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.userId } });
  if (!(await bcrypt.compare(body.atual, user.passwordHash))) throw new HttpError(400, 'Senha atual incorreta.', { code: 'SENHA_ATUAL' });
  if (body.atual === body.nova) throw badRequest('A nova senha precisa ser diferente da atual.');
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(body.nova, process.env.VITEST ? 4 : 12), mustChangePassword: false } });
  // Encerra as outras sessões (fica só esta).
  await prisma.session.deleteMany({ where: { userId: user.id, id: { not: req.auth!.sessionId } } });
  sendMailLater(passwordChangedMail({ to: user.email, name: user.name }));
  res.json({ ok: true });
}));

function detectImage(buf: Buffer): string | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

perfilRouter.put('/foto', ah(async (req, res) => {
  const { dataUrl } = z.object({ dataUrl: z.string().max(600_000) }).parse(req.body);
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw badRequest('Envie uma imagem JPG, PNG ou WebP.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > AVATAR_MAX_BYTES) throw new HttpError(413, 'A foto ficou grande demais (máximo de 300 KB depois de reduzida).');
  const mime = detectImage(buf);
  if (!mime) throw badRequest('Arquivo não é uma imagem válida.');
  await prisma.user.update({ where: { id: req.auth!.userId }, data: { avatarData: buf, avatarMime: mime, avatarUpdatedAt: new Date() } });
  res.json(await meResponse(req.auth!.userId, req.auth!.csrfToken));
}));

perfilRouter.delete('/foto', ah(async (req, res) => {
  await prisma.user.update({ where: { id: req.auth!.userId }, data: { avatarData: null, avatarMime: null, avatarUpdatedAt: null } });
  res.json(await meResponse(req.auth!.userId, req.auth!.csrfToken));
}));

perfilRouter.get('/foto', ah(async (req, res) => {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: req.auth!.userId }, select: { avatarData: true, avatarMime: true } });
  if (!u.avatarData || !u.avatarMime) throw new HttpError(404, 'Sem foto');
  res.setHeader('Content-Type', u.avatarMime);
  res.setHeader('Cache-Control', 'private, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(Buffer.from(u.avatarData));
}));
