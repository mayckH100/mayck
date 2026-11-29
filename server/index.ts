import { tickPrazosCompras } from './erp/compras/ciclo.js';
import { createApp } from './app.js';
import { iniciarErp } from './erp/routes.js';
import { config } from './config.js';
import { prisma } from './db.js';
import { scheduledTick } from './flows/engine.js';
import { qrManager } from './whatsapp/qr/manager.js';
import { tick as mckmensagemTick } from './mckmensagem/dispatcher.js';
import { tickLeadRetries } from './mckmensagem/qualificacao.js';
import { tickRepescagem } from './mckmensagem/repescagem.js';
import { tickAutomacoes } from './mckmensagem/automacoes/engine.js';
import { handleQrMessage, handleQrStatus } from './whatsapp/inbound.js';
import { syncSuperAdmins } from './auth/superadmin.js';
import { maybeDailyBackup, backupAutoEnabled } from './lib/backup.js';
import { tickAgendaReminders } from './agenda/service.js';
import { tickHandoffAlerts } from './whatsapp/handoffAlerts.js';
import { tickAlertasErp } from './erp/alertas/alertas.js';
import { tickDocumentosEmpresa } from './erp/empresa/documentos.routes.js';
import { tickRelatorioDiario } from './erp/relatorios/relatorio.js';
import { tickRenewalReminders } from './billing/reminders.js';
import { tickDownAlerts, maybeDownDigest } from './whatsapp/downAlerts.js';
import { tickWeeklyReport } from './lib/weeklyReport.js';
import { tickSdr } from './sdr/service.js';
import { startKeepAlive } from './lib/keepAlive.js';
import { startVoiceCloneLoop } from './ai/voice/clone/service.js';
import { tickMensagensAgendadas } from './inbox/service.js';
import { tickAquecimento } from './whatsapp/aquecimento/service.js';

const app = createApp();
const server = app.listen(config.PORT, () => {
  console.log(`MCKBOT ouvindo na porta ${config.PORT} (${config.NODE_ENV})`);
});

// SUPERADMIN_EMAILS: promove os e-mails listados a superadmin (nunca remove).
syncSuperAdmins()
  .then((n) => { if (n) console.log(`[superadmin] ${n} usuário(s) promovido(s) via SUPERADMIN_EMAILS`); })
  .catch((e) => console.error('[superadmin] falha ao aplicar SUPERADMIN_EMAILS', e));

// Agendador: retoma blocos "Aguardar" vencidos (só consulta o banco quando há espera pendente) e limpa sessões expiradas.
if (config.ENABLE_SCHEDULER === 'true') {
  // MCK ERP: despachante de eventos (outbox). Também roda logo após cada ação; o intervalo só cobre retentativas.
  iniciarErp();
  // v1.47.0: voz clonada (fila do servidor de voz e exclusões pendentes; não faz nada sem VOICE_WORKER_URL).
  startVoiceCloneLoop();
  setInterval(() => {
    scheduledTick().catch((e) => console.error('[agendador]', e));
  }, 5000).unref();
  // Agenda: lembrete por WhatsApp para o contato antes da reunião/tarefa (a cada minuto).
  let agendaRunning = false;
  setInterval(() => {
    if (agendaRunning) return;
    agendaRunning = true;
    tickAgendaReminders().catch((e) => console.error('[agenda]', e)).finally(() => { agendaRunning = false; });
  }, 60_000).unref();
  // "Aguardando atendente": um aviso por WhatsApp para o número reserva da organização (a cada minuto).
  let handoffRunning = false;
  setInterval(() => {
    if (handoffRunning) return;
    handoffRunning = true;
    tickHandoffAlerts().catch((e) => console.error('[aguardando]', e)).finally(() => { handoffRunning = false; });
  }, 60_000).unref();
  // MCK ERP: alertas diários por WhatsApp (contas a pagar, estoque mínimo, produto parado) e, v1.36.0, rotina diária de
  // prazos das ordens de compra (avisos de atraso/chega em breve; 1 por OC/tipo/dia), a cada 5 min.
  let erpAlertaRunning = false;
  setInterval(() => {
    if (erpAlertaRunning) return;
    erpAlertaRunning = true;
    tickAlertasErp().then(() => tickDocumentosEmpresa()).then(() => tickRelatorioDiario()).then(() => tickPrazosCompras()).catch((e) => console.error('[erp-alertas]', (e as Error).message)).finally(() => { erpAlertaRunning = false; });
  }, 5 * 60_000).unref();
  // Lembrete de vencimento (teste/plano) por e-mail ao titular, N dias antes; fora do horário 21h–8h (a cada 15 min).
  let reminderRunning = false;
  const reminderTick = () => {
    if (reminderRunning) return;
    reminderRunning = true;
    tickRenewalReminders().catch((e) => console.error('[lembrete-vencimento]', e)).finally(() => { reminderRunning = false; });
  };
  setTimeout(reminderTick, 3 * 60_000).unref();
  setInterval(reminderTick, 15 * 60_000).unref();
  // Resumo semanal por e-mail ao Proprietário: segunda a partir das 8h (Brasília), uma vez por semana (a cada 15 min).
  let weeklyRunning = false;
  setInterval(() => {
    if (weeklyRunning) return;
    weeklyRunning = true;
    tickWeeklyReport().catch((e) => console.error('[relatorio-semanal]', (e as Error).message)).finally(() => { weeklyRunning = false; });
  }, 15 * 60_000).unref();
  // Alerta de WhatsApp desconectado (> 5 min, ignora reinício/deploy) + resumo diário para o superadmin (a cada minuto).
  let downRunning = false;
  setInterval(() => {
    if (downRunning) return;
    downRunning = true;
    tickDownAlerts().then(() => maybeDownDigest()).catch((e) => console.error('[whatsapp-alerta]', (e as Error).message)).finally(() => { downRunning = false; });
  }, 60_000).unref();
  // SDR com IA: passos de cadência vencidos (horário comercial, limite diário e consentimento conferidos no envio).
  let sdrRunning = false;
  setInterval(() => {
    if (sdrRunning) return;
    sdrRunning = true;
    tickSdr().catch((e) => console.error('[sdr]', (e as Error).message)).finally(() => { sdrRunning = false; });
  }, 60_000).unref();
  // v1.41.0: mensagens agendadas no Inbox (a cada 30 s; cada mensagem sai uma vez só).
  let agendadasRunning = false;
  setInterval(() => {
    if (agendadasRunning) return;
    agendadasRunning = true;
    tickMensagensAgendadas().catch((e) => console.error('[inbox-agendadas]', (e as Error).message)).finally(() => { agendadasRunning = false; });
  }, 30_000).unref();
  // v1.45.0: aquecimento ativo dos números QR (conversas entre os números da própria empresa), a cada 30 s.
  // Cada resposta e cada nova conversa têm trava atômica no banco. AQUECIMENTO=off desliga na hora.
  let aquecimentoRunning = false;
  setInterval(() => {
    if (aquecimentoRunning || config.NODE_ENV === 'test') return;
    aquecimentoRunning = true;
    tickAquecimento().catch((e) => console.error('[aquecimento]', (e as Error).message)).finally(() => { aquecimentoRunning = false; });
  }, 30_000).unref();
  setInterval(() => {
    prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => undefined);
  }, 3600e3).unref();
}

// MCKMENSAGEM: disparador de campanhas para leads com consentimento (um passo por minuto).
if (config.ENABLE_MCKMENSAGEM_CRON === 'true' && config.NODE_ENV !== 'test') {
  let running = false;
  setInterval(() => {
    if (running) return;
    running = true;
    mckmensagemTick().catch((e) => console.error('[mckmensagem]', e))
      .then(() => tickLeadRetries()).catch((e) => console.error('[mckmensagem-ia]', e))
      .then(() => tickRepescagem()).catch((e) => console.error('[repescagem]', e))
      .finally(() => { running = false; });
  }, 60_000).unref();
}

// Automações e Cobranças: motor no processo (claim atômico no banco; retoma após restart). Ciclo curto de 15 s.
if (config.ENABLE_MCKMENSAGEM_CRON === 'true' && config.NODE_ENV !== 'test') {
  let rodando = false;
  const ciclo = () => {
    if (rodando) return;
    rodando = true;
    tickAutomacoes().catch((e) => console.error('[automacoes]', e)).finally(() => { rodando = false; });
  };
  setTimeout(ciclo, 10_000).unref();
  setInterval(ciclo, 15_000).unref();
}

// Backup diário automático do banco (cifrado), a partir das 3h de Brasília. Confere a cada 30 min (e 2 min após iniciar).
// Ligado por padrão quando há SMTP (e-mail para BACKUP_EMAIL ou SMTP_USER) ou GitHub privado configurado.
if (backupAutoEnabled() && config.NODE_ENV !== 'test') {
  const backupTick = () => { maybeDailyBackup().catch((e) => console.error('[backup]', e)); };
  setTimeout(backupTick, 2 * 60_000).unref();
  setInterval(backupTick, 30 * 60_000).unref();
}

// WhatsApp por QR code (Baileys): reconecta os canais com sessão salva no banco.
qrManager.setHandlers({
  inbound: async (channelId, msg) => { await handleQrMessage(channelId, msg); },
  status: async (channelId, update) => { await handleQrStatus(channelId, update); },
});
if (config.ENABLE_WHATSAPP_QR === 'true') {
  qrManager.restoreAll()
    .then((n) => { if (n) console.log(`[whatsapp-qr] restaurando ${n} sessão(ões) salva(s)`); })
    .catch((e) => console.error('[whatsapp-qr] falha ao restaurar sessões', e));
}

// App acordado: ping no próprio endereço público a cada 10 min em produção (com ou sem WhatsApp por QR).
// O Render Free hiberna após ~15 min sem tráfego e derruba o socket do WhatsApp. KEEP_ALIVE=false desliga.
startKeepAlive();

// Desligamento limpo (SIGTERM no deploy do Render): primeiro fecha o WhatsApp e espera as chaves do
// Signal serem gravadas e a trava da sessão ser liberada (no máximo 15 s); só depois fecha o banco.
let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  const limite = new Promise((r) => setTimeout(r, 15_000).unref());
  Promise.race([qrManager.shutdown().catch((e) => console.error('[whatsapp-qr] falha no desligamento', e)), limite])
    .finally(() => {
      server.close(() => prisma.$disconnect().finally(() => process.exit(0)));
      setTimeout(() => process.exit(0), 5000).unref();
    });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
