/**
 * Configuração do servidor (lida do ambiente a cada uso, para os testes poderem trocar valores).
 * Produção exige DATABASE_URL e SESSION_SECRET (ou JWT_SECRET); o resto tem padrão seguro.
 */
export const env = (k: string, d = '') => (process.env[k] ?? d).trim();
export const isProd = () => process.env.NODE_ENV === 'production';
export const isTest = () => process.env.NODE_ENV === 'test' || !!process.env.VITEST;
export const num = (k: string, d: number) => {
  const n = Number(process.env[k]);
  return Number.isFinite(n) && process.env[k] !== '' && process.env[k] !== undefined ? n : d;
};

export const config = {
  get port() { return num('PORT', 3000); },
  get sessionSecret() { return env('SESSION_SECRET') || env('JWT_SECRET') || (isProd() ? '' : 'dev-secret-nao-use-em-producao'); },
  get loginRateLimit() { return num('LOGIN_RATE_LIMIT', 10); },
  get forgotRateLimit() { return num('FORGOT_RATE_LIMIT', 5); },
  get signupRateLimit() { return num('SIGNUP_RATE_LIMIT', 5); },
  /** Lembrete de vencimento: quantos dias antes do fim do teste/plano (padrão 1, já que o teste é de 2 dias). */
  get reminderDays() { return Math.min(30, Math.max(1, num('RENEWAL_REMINDER_DAYS', 1))); },
  /** Quanto tempo o app aceita o status da assinatura em cache sem internet (horas). */
  get offlineGraceHours() { return Math.max(1, num('OFFLINE_GRACE_HOURS', 72)); },
};

/** Falha cedo em produção quando falta algo essencial. */
export function assertProductionConfig() {
  if (!isProd()) return;
  const missing: string[] = [];
  if (!env('DATABASE_URL')) missing.push('DATABASE_URL');
  if (!config.sessionSecret) missing.push('SESSION_SECRET (ou JWT_SECRET)');
  if (missing.length) throw new Error(`Variáveis obrigatórias em produção ausentes: ${missing.join(', ')}`);
  if (!env('MP_ACCESS_TOKEN')) console.warn('[config] MP_ACCESS_TOKEN ausente: o botão Pagar fica indisponível.');
  if (!env('MP_WEBHOOK_SECRET')) console.warn('[config] MP_WEBHOOK_SECRET ausente: avisos do Mercado Pago aceitos sem validar x-signature (o pagamento ainda é conferido na API do MP).');
  if (!env('PUBLIC_URL') && !env('RENDER_EXTERNAL_URL')) console.warn('[config] PUBLIC_URL ausente: links de e-mail e retorno do pagamento podem sair errados.');
}
