import { createApp } from './app.js';
import { assertProductionConfig, config } from './config.js';
import { syncSuperAdmins } from './auth/superadmin.js';
import { tickRenewalReminders } from './billing/reminders.js';
import { phoneProvider } from './lib/phone.js';
import { smtpConfigured } from './lib/mailer.js';
import { versaoInfo } from './lib/versao.js';

assertProductionConfig();
const app = createApp();
app.listen(config.port, async () => {
  const v = versaoInfo();
  console.info(`[kofre] ${v.app} ${v.versao} (${v.commit}) ouvindo na porta ${config.port}`);
  console.info(`[kofre] e-mail: ${smtpConfigured() ? 'configurado' : 'não configurado (dev: e-mails no console)'} · confirmação do celular: ${phoneProvider()}`);
  try { const n = await syncSuperAdmins(); if (n) console.info(`[kofre] ${n} conta(s) Master promovida(s) por SUPERADMIN_EMAILS`); } catch (e) { console.error('[kofre] syncSuperAdmins', (e as Error).message); }
  // Lembretes de vencimento: a cada hora (e logo após subir).
  const tick = () => tickRenewalReminders().catch((e) => console.error('[lembrete-vencimento]', (e as Error).message));
  setTimeout(tick, 30_000);
  setInterval(tick, 60 * 60_000).unref();
});
