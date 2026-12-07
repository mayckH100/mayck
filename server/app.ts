import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import path from 'node:path';
import fs from 'node:fs';
import { prisma } from './db.js';
import { errorHandler, HttpError } from './lib/http.js';
import { csrfProtection, loadSession, requireAuth } from './auth/session.js';
import { authRouter } from './auth/routes.js';
import { billingRouter, billingWebhookRouter, requireActiveSubscription } from './billing/routes.js';
import { masterRouter } from './master/routes.js';
import { publicRouter } from './public.js';
import { perfilRouter } from './perfil/routes.js';
import { alertasRouter } from './alertas/routes.js';
import { novidadesRouter } from './novidades/routes.js';
import { versaoInfo } from './lib/versao.js';
import { compartilhadoRouter } from './compartilhado/routes.js';
import { qrManager } from './whatsapp/manager.js';
import { handleOptOutMessage } from './whatsapp/optout.js';
import { handleOptInMessage } from './whatsapp/optin.js';
import { handleReceiptMedia, handleReceiptReply } from './comprovantes/service.js';
import { comprovantesRouter } from './comprovantes/routes.js';
import { nuvemRouter } from './nuvem/routes.js';
import { iaRouter } from './ia/routes.js';

/**
 * Um único Web Service: API em /api e o build do app (dist/) servido na raiz, com fallback para o index.html.
 */
export function createApp(opts: { staticDir?: string | null } = {}) {
  const app = express();
  // Mensagens recebidas no WhatsApp por QR: 2.6.0 código da permissão (antes de tudo), 2.5.0 "SAIR" de clientes,
  // 2.7.0 fotos de comprovantes e as respostas SIM/NÃO/DESFAZER/correções.
  qrManager.setInboundHandler(async (m) => {
    if (m.media) { await handleReceiptMedia(m); return; }
    if (await handleOptInMessage(m)) return;
    if (await handleOptOutMessage(m)) return;
    await handleReceiptReply(m);
  });
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'img-src': ["'self'", 'data:', 'blob:'],
        'worker-src': ["'self'", 'blob:'],
        'script-src': ["'self'", "'wasm-unsafe-eval'"],
        'connect-src': ["'self'", 'blob:', 'data:'],
        'form-action': ["'self'", 'https://www.mercadopago.com.br', 'https://*.mercadopago.com.br'],
      },
    },
    crossOriginEmbedderPolicy: false,
  }));

  app.get('/healthz', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try { await prisma.$queryRaw`SELECT 1`; res.json({ ok: true, db: 'ok' }); } catch { res.status(503).json({ ok: false, db: 'erro' }); }
  });
  app.get('/api/versao', (_req, res) => { res.setHeader('Cache-Control', 'no-store'); res.json(versaoInfo()); });

  // Webhook do Mercado Pago: público, antes da sessão e do CSRF.
  app.use('/api/billing/mp/webhook', billingWebhookRouter);

  // 2.4.0: a sincronização do compartilhamento leva comprovantes (até ~1,5 MB cada, em base64): limite próprio maior.
  app.use('/api/compartilhado/sync', express.json({ limit: '8mb' }));
  // 2.8.0: cópia completa dos dados na nuvem (com comprovantes): até 20 MB.
  app.use('/api/nuvem', express.json({ limit: '21mb' }));
  app.use('/api', express.json({ limit: '1mb' }), cookieParser(), loadSession, csrfProtection);
  app.use('/api/public', publicRouter);
  app.use('/api/auth', authRouter);
  app.use('/api/billing', billingRouter);
  app.use('/api/master', masterRouter);
  app.use('/api/perfil', perfilRouter);
  app.use('/api/alertas', alertasRouter);
  app.use('/api/novidades', novidadesRouter);
  app.use('/api/compartilhado', compartilhadoRouter);
  app.use('/api/comprovantes', comprovantesRouter);
  app.use('/api/nuvem', nuvemRouter);
  app.use('/api/ia', iaRouter);
  // Rotas de dados do app (reservado para versões com sincronização): exigem assinatura ativa (402 se vencida).
  app.get('/api/app/acesso', requireAuth, requireActiveSubscription, (_req, res) => { res.json({ ok: true }); });
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Rota não encontrada')));

  const staticDir = opts.staticDir === undefined ? path.resolve(process.cwd(), 'dist') : opts.staticDir;
  if (staticDir && fs.existsSync(path.join(staticDir, 'index.html'))) {
    app.use(express.static(staticDir, {
      index: false,
      setHeaders: (res, file) => {
        if (file.endsWith('sw.js') || file.endsWith('.html') || file.endsWith('.webmanifest')) res.setHeader('Cache-Control', 'no-cache');
      },
    }));
    app.get('*', (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(staticDir, 'index.html')); });
  }

  app.use(errorHandler);
  return app;
}
