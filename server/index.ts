import { createApp } from './app.js';
import { assertProductionConfig, config } from './config.js';
import { syncSuperAdmins } from './auth/superadmin.js';
import { tickRenewalReminders } from './billing/reminders.js';
import { phoneProvider } from './lib/phone.js';
import { tickAlerts } from './alertas/service.js';
import { waConfigured } from './lib/whatsapp.js';
import { smtpConfigured } from './lib/mailer.js';
import { versaoInfo } from './lib/versao.js';
import { qrManager } from './whatsapp/manager.js';
import { tickComprovantes } from './comprovantes/service.js';
import { extractionEnabled, iaModel } from './comprovantes/extrator.js';

assertProductionConfig();
const app = createApp();
app.listen(config.port, async () => {
  const v = versaoInfo();
  console.info(`[kofre] ${v.app} ${v.versao} (${v.commit}) ouvindo na porta ${config.port}`);
  console.info(`[kofre] e-mail: ${smtpConfigured() ? 'configurado' : 'não configurado (dev: e-mails no console)'} · confirmação do celular: ${phoneProvider()}`);
  try { const n = await syncSuperAdmins(); if (n) console.info(`[kofre] ${n} conta(s) Master promovida(s) por SUPERADMIN_EMAILS`); } catch (e) { console.error('[kofre] syncSuperAdmins', (e as Error).message); }
  // 2.5.0: WhatsApp por QR Code — reconecta a sessão salva (cifrada no banco), se houver.
  qrManager.init().then((ok) => console.info(`[kofre] WhatsApp por QR Code: ${ok ? 'sessão salva, reconectando' : 'não conectado (conecte no Painel Master → WhatsApp)'}`));
  // Lembretes de vencimento: a cada hora (e logo após subir).
  const tick = () => tickRenewalReminders().catch((e) => console.error('[lembrete-vencimento]', (e as Error).message));
  setTimeout(tick, 30_000);
  setInterval(tick, 60 * 60_000).unref();
  // Alertas (vencimento, boleto novo, limite): agendador interno a cada 15 min; idempotente pelo AlertLog.
  console.info(`[kofre] WhatsApp Cloud API: ${waConfigured() ? 'configurada' : 'não configurada'}`);
  let running = false;
  const alertTick = async () => {
    if (running) return;
    running = true;
    try { const r = await tickAlerts(); if (r.enviados || r.falhas) console.info(`[alertas] enviados=${r.enviados} falhas=${r.falhas}`); }
    catch (e) { console.error('[alertas]', (e as Error).message); } finally { running = false; }
  };
  setTimeout(alertTick, 45_000);
  setInterval(alertTick, 15 * 60_000).unref();
  // 2.7.0: comprovantes pelo WhatsApp — pendentes vencidos (24 h) e imagens antigas (7 dias) saem a cada hora.
  console.info(`[kofre] leitura de comprovantes: ${extractionEnabled() ? `ativada (${iaModel()})` : 'desativada (falta GEMINI_API_KEY)'}`);
  const recTick = () => tickComprovantes().catch((e) => console.error('[comprovantes]', (e as Error).message));
  setTimeout(recTick, 60_000);
  setInterval(recTick, 60 * 60_000).unref();
});

// 2.5.0: desligamento limpo (deploy/reinício do Render): grava as chaves pendentes do WhatsApp e libera a trava
// para a instância nova conectar sem disputar a sessão.
let closing = false;
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    if (closing) return;
    closing = true;
    const t = setTimeout(() => process.exit(0), 8000);
    qrManager.shutdown().catch(() => undefined).finally(() => { clearTimeout(t); process.exit(0); });
  });
}
