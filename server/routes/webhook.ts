import { Router, raw } from 'express';
import rateLimit from 'express-rate-limit';
import { prisma } from '../db.js';
import { decryptOrNull, safeEqual } from '../lib/crypto.js';
import { verifyHubSignature } from '../whatsapp/signature.js';
import { processWebhook } from '../whatsapp/inbound.js';
import { config } from '../config.js';
import { ah, safeErrorForLog } from '../lib/http.js';

/**
 * Webhook da WhatsApp Cloud API — uma URL por canal: /api/webhooks/whatsapp/:channelId
 * GET  → verificação (hub.mode=subscribe, hub.verify_token, hub.challenge)
 * POST → eventos, autenticados por X-Hub-Signature-256 (HMAC-SHA256 do corpo bruto com o App Secret).
 */
export const webhookRouter = Router();

const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: () => config.WEBHOOK_RATE_LIMIT,
  keyGenerator: (req) => `wh:${req.params.channelId ?? req.ip}`,
  standardHeaders: 'draft-7', legacyHeaders: false,
});

// v1.66.1: handlers com ah() — no Express 4 um erro de banco num handler async virava unhandledRejection e derrubava o servidor.
webhookRouter.get('/whatsapp/:channelId', limiter, ah(async (req, res) => {
  const channel = await prisma.channel.findUnique({ where: { id: req.params.channelId } });
  const mode = req.query['hub.mode'];
  const token = String(req.query['hub.verify_token'] ?? '');
  const challenge = String(req.query['hub.challenge'] ?? '');
  if (channel && mode === 'subscribe' && token && safeEqual(token, channel.verifyToken)) {
    return res.status(200).type('text/plain').send(challenge);
  }
  return res.sendStatus(403);
}));

webhookRouter.post('/whatsapp/:channelId', limiter, raw({ type: '*/*', limit: '2mb' }), ah(async (req, res) => {
  const channel = await prisma.channel.findUnique({ where: { id: req.params.channelId } });
  if (!channel) return res.sendStatus(404);
  const secret = decryptOrNull(channel.appSecretEnc);
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
  if (!secret || !verifyHubSignature(rawBody, req.header('x-hub-signature-256'), secret)) {
    // Grava o aviso uma vez (sem escrever no banco a cada requisição forjada).
    if (channel.lastError !== 'Webhook recebido com assinatura inválida') await prisma.channel.update({ where: { id: channel.id }, data: { lastError: 'Webhook recebido com assinatura inválida' } });
    return res.status(401).json({ error: 'Assinatura inválida' });
  }
  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).json({ error: 'JSON inválido' });
  }
  try {
    const result = await processWebhook(channel, body);
    return res.status(200).json(result);
  } catch (e) {
    console.error('[webhook] erro ao processar', safeErrorForLog(e));
    // 500 faz a Meta reenviar; a idempotência por message id evita duplicidade no reenvio.
    await prisma.channel.update({ where: { id: channel.id }, data: { lastError: `Erro ao processar webhook: ${(e as Error).message}` } }).catch(() => undefined);
    return res.status(500).json({ error: 'Falha ao processar' });
  }
}));
