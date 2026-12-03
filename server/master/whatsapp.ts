import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.js';
import { ah, badRequest, HttpError } from '../lib/http.js';
import { audit } from '../lib/audit.js';
import { maskPhone, normalizePairingPhone, NoWhatsAppError, NotConnectedError, PairingError, qrManager } from '../whatsapp/manager.js';
import { RateLimitError } from '../whatsapp/limiter.js';
import { isOptedOut, withFooter } from '../whatsapp/optout.js';
import { extractionEnabled, iaModel } from '../comprovantes/extrator.js';

/**
 * 2.5.0 — Painel Master → WhatsApp (só superadmin; montado dentro do masterRouter, que já exige Master):
 * status, conectar por QR Code, conectar por código de pareamento, desconectar, mensagem de teste e configurações
 * ("Usar WhatsApp para alertas e verificação" e máximo de mensagens por hora).
 */
export const masterWhatsappRouter = Router();

const view = async () => {
  const i = qrManager.info();
  // 2.6.0: quantos clientes deram permissão (número confirmado + opt-in) para receber pelo WhatsApp.
  const optedInClients = await prisma.alertSettings.count({ where: { waPhone: { not: null }, waVerifiedAt: { not: null }, waOptInAt: { not: null } } });
  // 2.7.0: leitura de comprovantes (IA) ligada só com GEMINI_API_KEY.
  const comprovantes = { enabled: extractionEnabled(), model: extractionEnabled() ? iaModel() : null };
  return { ...i, phoneMasked: i.phone ? maskPhone(i.phone) : null, phone: i.phone ? `+${i.phone}` : null, optedInClients, comprovantes };
};

masterWhatsappRouter.get('/', ah(async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(await view());
}));

masterWhatsappRouter.post('/conectar-qr', ah(async (req, res) => {
  if (qrManager.isConnected()) throw new HttpError(409, 'O WhatsApp já está conectado. Desconecte antes de conectar outro número.');
  await qrManager.start();
  await audit('master.whatsapp.connect', { req, meta: { via: 'qr' } });
  res.json(await view());
}));

masterWhatsappRouter.post('/conectar-codigo', ah(async (req, res) => {
  const { phone } = z.object({ phone: z.string().max(40) }).parse(req.body);
  const n = normalizePairingPhone(phone);
  if (!n.ok) throw badRequest(n.error);
  try {
    const r = await qrManager.requestPairingCode(n.digits);
    await audit('master.whatsapp.connect', { req, meta: { via: 'codigo', phone: r.phone } }); // nunca o código
    res.json({ ...(await view()), pairingCode: r.code, pairingExpiresAt: r.expiresAt });
  } catch (e) {
    if (e instanceof PairingError) throw new HttpError(e.status, e.message);
    throw e;
  }
}));

masterWhatsappRouter.post('/desconectar', ah(async (req, res) => {
  const had = qrManager.info().phone;
  await qrManager.stop({ logout: true });
  await audit('master.whatsapp.disconnect', { req, meta: { phone: had ? maskPhone(had) : null } });
  res.json(await view());
}));

masterWhatsappRouter.post('/teste', ah(async (req, res) => {
  const body = z.object({ phone: z.string().max(40), text: z.string().trim().max(500).optional() }).parse(req.body);
  const n = normalizePairingPhone(body.phone);
  if (!n.ok) throw badRequest(n.error);
  if (!qrManager.canSend()) throw new HttpError(409, 'Conecte o WhatsApp antes de enviar a mensagem de teste.');
  if (await isOptedOut(n.digits)) throw new HttpError(409, 'Este número respondeu SAIR e não recebe mensagens do Kofre.');
  const text = withFooter(body.text || 'Mensagem de teste do Minha Caixa Kofre: o WhatsApp está conectado e funcionando. ✅');
  try {
    const r = await qrManager.sendText(n.digits, text, 'alta');
    await audit('master.whatsapp.test', { req, meta: { phone: maskPhone(n.digits) } });
    res.json({ ok: true, waMessageId: r.waMessageId, ...(await view()) });
  } catch (e) {
    if (e instanceof NoWhatsAppError) throw badRequest('Este número não tem WhatsApp.');
    if (e instanceof RateLimitError) throw new HttpError(429, e.message);
    if (e instanceof NotConnectedError) throw new HttpError(409, 'O WhatsApp não está conectado agora.');
    throw new HttpError(502, `O WhatsApp não aceitou a mensagem: ${(e as Error).message.slice(0, 150)}`);
  }
}));

masterWhatsappRouter.put('/config', ah(async (req, res) => {
  const body = z.object({
    useForAlerts: z.boolean().optional(),
    maxPerHour: z.number().int('Use um número inteiro.').min(1, 'Máximo por hora: de 1 a 300.').max(300, 'Máximo por hora: de 1 a 300.').optional(),
  }).parse(req.body);
  const before = { ...qrManager.settings };
  const after = await qrManager.updateSettings(body);
  await audit('master.whatsapp.config', { req, meta: { before, after } });
  res.json(await view());
}));
