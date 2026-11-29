import { Router } from 'express';
import { ah } from './lib/http.js';
import { getSettings } from './billing/service.js';
import { phoneChannelLabel, phoneVerificationEnabled } from './lib/phone.js';

/** Rotas públicas (sem login): plano e preço para a vitrine da tela de login (mesma fonte que o Master edita). */
export const publicRouter = Router();
publicRouter.get('/plans', ah(async (_req, res) => {
  const { priceCents, trialDays } = await getSettings();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    trialDays,
    plans: [{
      id: 'MENSAL', label: 'Kofre Mensal', desc: 'Controle completo das suas contas e rendas, direto no celular.', priceCents,
      features: ['Contas a pagar e rendas ilimitadas', 'Leitura de boleto (linha digitável, câmera e PDF)', 'Comprovantes, pendências e avisos', 'Funciona offline; seus dados ficam no aparelho', 'Backup em arquivo quando quiser', 'Pix ou cartão pelo Mercado Pago'],
    }],
    phoneVerification: phoneVerificationEnabled() ? phoneChannelLabel() : null,
  });
}));
