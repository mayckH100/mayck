import nodemailer, { type Transporter } from 'nodemailer';
import type { Request } from 'express';
import { httpFetch } from './fetcher.js';
import { mailStubbed, e2eHooksEnabled } from './testHooks.js';
import { isTest } from '../config.js';

/**
 * E-mails transacionais: API HTTP do Brevo (BREVO_API_KEY, recomendada no Render Free, que bloqueia SMTP)
 * ou SMTP genérico (qualquer provedor: Brevo, Gmail com senha de app, Zoho, Resend SMTP…).
 * Variáveis: BREVO_API_KEY ou SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS; sempre MAIL_FROM e APP_URL.
 * Sem SMTP configurado, nada quebra: o envio é apenas registrado no log.
 */

export interface MailAttachment { filename: string; content: Buffer; contentType?: string }
export interface MailMessage { to: string; subject: string; html: string; text: string; kind: string; attachments?: MailAttachment[]; /** Responder para (ex.: caixa de entrada do SDR). */ replyTo?: string }

/** Caixa de saída em memória — usada só nos testes automatizados (vitest e ganchos E2E_TEST_HOOKS fora de produção). */
export const outbox: MailMessage[] = [];

let transporter: Transporter | null = null;
let transporterKey = '';

/** API HTTP do Brevo (porta 443): funciona no Render Free, que bloqueia a saída SMTP. Tem prioridade sobre o SMTP. */
export function brevoConfigured() {
  return !!(process.env.BREVO_API_KEY && process.env.MAIL_FROM);
}

/** Há algum meio de envio de e-mail configurado (API HTTP do Brevo ou SMTP). */
export function smtpConfigured() {
  return brevoConfigured() || !!(process.env.SMTP_HOST && process.env.MAIL_FROM);
}

/** MAIL_FROM aceita "Nome <email@dominio>" ou só "email@dominio". */
export function parseFrom(from: string): { name?: string; email: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from);
  if (m) return m[1].trim() ? { name: m[1].trim(), email: m[2].trim() } : { email: m[2].trim() };
  return { email: from.trim() };
}

/** Envia pela API transacional do Brevo. Devolve o messageId ou lança erro com o motivo real. */
async function sendViaBrevo(msg: { to: string; subject: string; text: string; html?: string; attachments?: MailAttachment[]; replyTo?: string }): Promise<string> {
  const body: Record<string, unknown> = {
    sender: parseFrom(process.env.MAIL_FROM!),
    to: [{ email: msg.to }],
    subject: msg.subject,
    textContent: msg.text,
    ...(msg.html ? { htmlContent: msg.html } : {}),
    ...(msg.replyTo ? { replyTo: { email: msg.replyTo } } : {}),
    ...(msg.attachments?.length ? { attachment: msg.attachments.map((a) => ({ name: a.filename, content: a.content.toString('base64') })) } : {}),
  };
  const res = await httpFetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': process.env.BREVO_API_KEY!, accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { messageId?: string; message?: string; code?: string };
  if (res.status < 200 || res.status >= 300) throw new Error(`Brevo API ${res.status}: ${String(data.message ?? data.code ?? '').slice(0, 300)}`);
  return data.messageId ?? 'brevo';
}

function getTransporter(): Transporter | null {
  if (!smtpConfigured()) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  const key = [process.env.SMTP_HOST, port, process.env.SMTP_USER].join('|');
  if (!transporter || key !== transporterKey) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? '' } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
    transporterKey = key;
  }
  return transporter;
}

/** Só nos testes: faz sendMail/deliverMail usarem o caminho real (Brevo/SMTP, com fetch simulado) em vez da caixa em memória. */
let realSendInTests = false;
export function setRealSendInTests(on: boolean) {
  if (!isTest) throw new Error('setRealSendInTests só pode ser usado em testes');
  realSendInTests = on;
}
const useOutbox = () => mailStubbed() && !(isTest && realSendInTests);

export type DeliveryResult = { ok: true; provider: 'brevo' | 'smtp' | 'test' } | { ok: false; reason: 'not_configured' | 'failed'; error: string };

/**
 * Envio com resultado (sem lançar erro): diz se saiu, por qual provedor, ou por que não saiu.
 * Usado quando a tela precisa contar a verdade ao usuário (ex.: convite da equipe). Nunca registra o conteúdo.
 */
export async function deliverMail(msg: MailMessage): Promise<DeliveryResult> {
  if (useOutbox()) { outbox.push(msg); return { ok: true, provider: 'test' }; }
  if (brevoConfigured()) {
    try {
      await sendViaBrevo(msg);
      console.info(`[mail] "${msg.kind}" enviado para ${maskEmail(msg.to)} (Brevo API)`);
      return { ok: true, provider: 'brevo' };
    } catch (e) {
      const error = ((e as Error).message || 'Falha na API do Brevo').slice(0, 300);
      console.error(`[mail] falha ao enviar "${msg.kind}" para ${maskEmail(msg.to)} (Brevo API):`, error);
      return { ok: false, reason: 'failed', error };
    }
  }
  const t = getTransporter();
  if (!t) {
    console.warn(`[mail] nenhum provedor de e-mail configurado — "${msg.kind}" para ${maskEmail(msg.to)} não enviado.`);
    return { ok: false, reason: 'not_configured', error: 'Nenhum provedor de e-mail configurado' };
  }
  try {
    await t.sendMail({ from: process.env.MAIL_FROM, to: msg.to, subject: msg.subject, html: msg.html, text: msg.text, ...(msg.replyTo ? { replyTo: msg.replyTo } : {}) });
    console.info(`[mail] "${msg.kind}" enviado para ${maskEmail(msg.to)}`);
    return { ok: true, provider: 'smtp' };
  } catch (e) {
    const error = ((e as Error).message || 'Falha no SMTP').slice(0, 300);
    console.error(`[mail] falha ao enviar "${msg.kind}" para ${maskEmail(msg.to)}:`, error);
    return { ok: false, reason: 'failed', error };
  }
}

/** Envia sem lançar erro: falha de SMTP nunca derruba cadastro, recuperação ou troca de senha. */
export async function sendMail(msg: MailMessage): Promise<boolean> {
  if (mailStubbed()) { outbox.push(msg); if (outbox.length > 1000 && e2eHooksEnabled()) outbox.splice(0, outbox.length - 500); return true; }
  if (brevoConfigured()) {
    try {
      await sendViaBrevo(msg);
      console.info(`[mail] "${msg.kind}" enviado para ${maskEmail(msg.to)} (Brevo API)`);
      return true;
    } catch (e) {
      console.error(`[mail] falha ao enviar "${msg.kind}" para ${maskEmail(msg.to)} (Brevo API):`, (e as Error).message);
      return false;
    }
  }
  const t = getTransporter();
  if (!t) {
    console.warn(`[mail] SMTP não configurado — e-mail "${msg.kind}" para ${maskEmail(msg.to)} não enviado.`);
    return false;
  }
  try {
    await t.sendMail({ from: process.env.MAIL_FROM, to: msg.to, subject: msg.subject, html: msg.html, text: msg.text });
    console.info(`[mail] "${msg.kind}" enviado para ${maskEmail(msg.to)}`);
    return true;
  } catch (e) {
    console.error(`[mail] falha ao enviar "${msg.kind}" para ${maskEmail(msg.to)}:`, (e as Error).message);
    return false;
  }
}

/**
 * Envio com resultado detalhado (Automações do MCK Mensagens): devolve o id do provedor ou o erro real.
 * Usa o mesmo transporte SMTP configurado; sem SMTP, falha com motivo explícito (nunca simula envio).
 */
export async function sendMailResult(msg: { to: string; subject: string; text: string; html?: string; attachments?: MailAttachment[] }): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  if (mailStubbed()) { outbox.push({ ...msg, html: msg.html ?? msg.text, kind: 'automacao' }); return { ok: true, messageId: `test-${outbox.length}` }; }
  if (brevoConfigured()) {
    try { return { ok: true, messageId: await sendViaBrevo(msg) }; } catch (e) { return { ok: false, error: ((e as Error).message || 'Falha na API do Brevo').slice(0, 500) }; }
  }
  const t = getTransporter();
  if (!t) return { ok: false, error: 'SMTP não configurado (defina SMTP_HOST e MAIL_FROM)' };
  try {
    const r = await t.sendMail({ from: process.env.MAIL_FROM, to: msg.to, subject: msg.subject, text: msg.text, html: msg.html, attachments: msg.attachments });
    return { ok: true, messageId: r.messageId };
  } catch (e) {
    return { ok: false, error: ((e as Error).message || 'Falha no SMTP').slice(0, 500) };
  }
}

/** Verifica a conexão/autenticação SMTP sem enviar e-mail. */
export async function verifySmtp(): Promise<{ ok: boolean; error?: string }> {
  if (brevoConfigured()) {
    try {
      const res = await httpFetch('https://api.brevo.com/v3/account', { headers: { 'api-key': process.env.BREVO_API_KEY!, accept: 'application/json' } });
      return res.status === 200 ? { ok: true } : { ok: false, error: `Brevo API ${res.status}` };
    } catch (e) { return { ok: false, error: (e as Error).message }; }
  }
  const t = getTransporter();
  if (!t) return { ok: false, error: 'SMTP não configurado' };
  try { await t.verify(); return { ok: true }; } catch (e) { return { ok: false, error: (e as Error).message }; }
}

/** Dispara em segundo plano (não atrasa a resposta HTTP). */
export function sendMailLater(msg: MailMessage) {
  void sendMail(msg);
}

export function maskEmail(e: string) {
  const [u, d] = e.split('@');
  return `${(u ?? '').slice(0, 2)}***@${d ?? ''}`;
}

/**
 * URL pública do app para os links dos e-mails.
 * APP_URL (explícita) → RENDER_EXTERNAL_URL (definida pelo Render) → origem da requisição (apenas fora de produção,
 * para evitar envenenamento do link pelo cabeçalho Host).
 */
export function appUrl(req?: Request) {
  const explicit = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL;
  if (explicit) return explicit.replace(/\/+$/, '');
  if (req && process.env.NODE_ENV !== 'production') return `${req.protocol}://${req.get('host')}`;
  return 'http://localhost:3000';
}

// ---------- Templates ----------
export type AppBrand = 'mckbot' | 'mensagem' | 'rotas';
const BRANDS: Record<AppBrand, { name: string; color: string; base: string; logo: string }> = {
  mckbot: { name: 'MCKBOT', color: '#d90429', base: '', logo: '/logo-512.png' },
  mensagem: { name: 'MCK Mensagens', color: '#e10a2c', base: '/mensagem', logo: '/mensagem-logo-512.png' },
  // v1.62.0: MCK ROTAS (produto próprio). Mesmo app do MCKBOT (raiz); depois do login cai em /rotas.
  rotas: { name: 'MCK ROTAS', color: '#d90429', base: '', logo: '/logo-512.png' },
};
export const brandOf = (app: unknown): AppBrand => (app === 'mensagem' ? 'mensagem' : app === 'rotas' ? 'rotas' : 'mckbot');
export const appPath = (app: AppBrand, path: string, req?: Request) => `${appUrl(req)}${BRANDS[app].base}${path}`;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function layout(app: AppBrand, req: Request | undefined, title: string, paragraphs: string[], cta?: { label: string; url: string }, footnote?: string) {
  const b = BRANDS[app];
  const logo = `${appUrl(req)}${b.logo}`;
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:#0a0a0b;padding:20px 28px;border-bottom:4px solid ${b.color}">
<img src="${logo}" width="36" height="36" alt="" style="vertical-align:middle;border-radius:8px"> <span style="color:#fff;font-size:20px;font-weight:bold;vertical-align:middle;margin-left:8px">${b.name}</span></td></tr>
<tr><td style="padding:28px">
<h1 style="font-size:20px;margin:0 0 16px">${esc(title)}</h1>
${paragraphs.map((p) => `<p style="font-size:15px;line-height:1.55;margin:0 0 14px">${p}</p>`).join('\n')}
${cta ? `<p style="margin:24px 0"><a href="${esc(cta.url)}" style="background:${b.color};color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold;display:inline-block">${esc(cta.label)}</a></p>
<p style="font-size:12px;color:#71717a;word-break:break-all">Se o botão não funcionar, copie e cole este endereço no navegador:<br>${esc(cta.url)}</p>` : ''}
${footnote ? `<p style="font-size:12px;color:#71717a;margin-top:20px">${footnote}</p>` : ''}
</td></tr>
<tr><td style="background:#0a0a0b;color:#a1a1aa;font-size:12px;padding:14px 28px">${b.name} · mensagem automática, não responda este e-mail.</td></tr>
</table></td></tr></table></body></html>`;
  const strip = (s: string) => s.replace(/<[^>]+>/g, '');
  const text = [title, '', ...paragraphs.map(strip), cta ? `\n${cta.label}: ${cta.url}` : '', footnote ? `\n${strip(footnote)}` : ''].join('\n');
  return { html, text };
}

export function welcomeMail(o: { to: string; name: string; app: AppBrand; verifyUrl?: string; req?: Request }): MailMessage {
  const b = BRANDS[o.app];
  const { html, text } = layout(o.app, o.req, `Bem-vindo(a) ao ${b.name}, ${o.name}!`, [
    'Sua conta foi criada com sucesso. Você já pode entrar e começar a usar a plataforma — o período de teste grátis começa agora.',
    o.verifyUrl ? 'Para confirmar que este e-mail é seu, clique no botão abaixo. Isso não bloqueia o seu acesso.' : 'Para entrar, use seu e-mail, CPF/CNPJ ou celular e a senha que você criou.',
  ], o.verifyUrl ? { label: 'Confirmar meu e-mail', url: o.verifyUrl } : { label: `Abrir o ${b.name}`, url: appPath(o.app, '/', o.req) },
  'Se você não criou esta conta, ignore esta mensagem.');
  return { to: o.to, subject: `Sua conta no ${b.name} foi criada`, html, text, kind: 'welcome' };
}

export function resetMail(o: { to: string; name: string; app: AppBrand; url: string; req?: Request }): MailMessage {
  const b = BRANDS[o.app];
  const { html, text } = layout(o.app, o.req, 'Redefinição de senha', [
    `Olá, ${esc(o.name)}. Recebemos um pedido para redefinir a senha da sua conta no ${b.name}.`,
    'O link abaixo vale por <strong>1 hora</strong> e só pode ser usado uma vez.',
  ], { label: 'Definir nova senha', url: o.url }, 'Se você não pediu a redefinição, ignore este e-mail: sua senha continua a mesma.');
  return { to: o.to, subject: `Redefina sua senha do ${b.name}`, html, text, kind: 'reset' };
}

export function passwordChangedMail(o: { to: string; name: string; app: AppBrand; req?: Request }): MailMessage {
  const b = BRANDS[o.app];
  const when = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const { html, text } = layout(o.app, o.req, 'Sua senha foi alterada', [
    `Olá, ${esc(o.name)}. A senha da sua conta no ${b.name} foi alterada em ${when} (horário de Brasília).`,
    'Por segurança, todas as sessões abertas foram encerradas. Entre de novo com a nova senha.',
  ], { label: 'Entrar', url: appPath(o.app, '/login', o.req) }, 'Se não foi você, redefina a senha imediatamente pelo link "Esqueci minha senha" e fale com o suporte.');
  return { to: o.to, subject: `Senha alterada no ${b.name}`, html, text, kind: 'password_changed' };
}

const nowBr = () => new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });

/** Alerta de login em aparelho/navegador novo. */
export function newDeviceMail(o: { to: string; name: string; app: AppBrand; ip?: string | null; device: string; req?: Request }): MailMessage {
  const b = BRANDS[o.app];
  const { html, text } = layout(o.app, o.req, 'Novo acesso à sua conta', [
    `Olá, ${esc(o.name)}. Sua conta no ${b.name} acabou de ser acessada de um aparelho ou navegador que ainda não conhecíamos.`,
    `<strong>Quando:</strong> ${nowBr()} (horário de Brasília)<br><strong>Aparelho:</strong> ${esc(o.device)}<br><strong>IP:</strong> ${esc(o.ip ?? 'desconhecido')}`,
    'Se foi você, não precisa fazer nada.',
  ], { label: 'Ver sessões ativas', url: appPath('mckbot', '/perfil', o.req) },
  'Se NÃO foi você: troque a senha agora, encerre todas as sessões em Perfil &gt; Segurança e ative a verificação em duas etapas.');
  return { to: o.to, subject: `Novo acesso à sua conta ${b.name}`, html, text, kind: 'login_new_device' };
}

/** Aviso de bloqueio temporário por tentativas erradas. */
export function accountLockedMail(o: { to: string; name: string; app: AppBrand; minutes: number; ip?: string | null; req?: Request }): MailMessage {
  const b = BRANDS[o.app];
  const { html, text } = layout(o.app, o.req, 'Conta bloqueada temporariamente', [
    `Olá, ${esc(o.name)}. Houve várias tentativas erradas de entrar na sua conta no ${b.name} (último IP: ${esc(o.ip ?? 'desconhecido')}).`,
    `Por segurança, o login ficou bloqueado por <strong>${o.minutes} minuto(s)</strong>. Depois disso volta ao normal.`,
  ], { label: 'Redefinir minha senha', url: appPath(o.app, '/esqueci-senha', o.req) },
  'Se não foi você, redefina a senha e ative a verificação em duas etapas. Redefinir a senha também desbloqueia a conta.');
  return { to: o.to, subject: `Tentativas de acesso bloqueadas no ${b.name}`, html, text, kind: 'account_locked' };
}

/** Aviso de mudança na verificação em duas etapas. */
export function mfaChangedMail(o: { to: string; name: string; enabled: boolean; req?: Request }): MailMessage {
  const { html, text } = layout('mckbot', o.req, o.enabled ? 'Verificação em duas etapas ativada' : 'Verificação em duas etapas desativada', [
    `Olá, ${esc(o.name)}. A verificação em duas etapas da sua conta MCK foi <strong>${o.enabled ? 'ativada' : 'desativada'}</strong> em ${nowBr()} (horário de Brasília).`,
    o.enabled ? 'A partir de agora, além da senha, o login pede o código do seu app autenticador. Guarde os códigos de recuperação em local seguro.' : 'Agora o login pede só a senha. Recomendamos manter a proteção ligada.',
  ], undefined, 'Se não foi você, redefina a senha imediatamente e fale com o suporte.');
  return { to: o.to, subject: o.enabled ? 'Verificação em duas etapas ativada' : 'Verificação em duas etapas desativada', html, text, kind: o.enabled ? 'mfa_enabled' : 'mfa_disabled' };
}

/** Código de 6 dígitos para confirmar o e-mail no cadastro (a conta só é criada depois da confirmação). */
export function signupCodeMail(o: { to: string; name: string; app: AppBrand; code: string; minutes: number; req?: Request }): MailMessage {
  const b = BRANDS[o.app];
  const { html, text } = layout(o.app, o.req, `Seu código de confirmação: ${o.code}`, [
    `Olá, ${esc(o.name)}. Para concluir o cadastro no ${b.name}, digite este código na tela de confirmação:`,
    `<span style="font-size:30px;font-weight:bold;letter-spacing:8px;font-family:monospace">${o.code}</span>`,
    `O código vale por <strong>${o.minutes} minutos</strong>. Nunca compartilhe este código com ninguém: nossa equipe nunca pede o código.`,
  ], undefined, 'Se você não tentou criar uma conta, ignore este e-mail: nada será criado sem o código.');
  return { to: o.to, subject: `${o.code} é o seu código de confirmação do ${b.name}`, html, text, kind: 'signup_code' };
}

/** Alguém tentou cadastrar um e-mail que já tem conta: avisa o dono em vez de enviar código (evita vazar quais e-mails têm conta). */
export function accountExistsMail(o: { to: string; name: string; app: AppBrand; req?: Request }): MailMessage {
  const b = BRANDS[o.app];
  const { html, text } = layout(o.app, o.req, 'Você já tem uma conta', [
    `Olá, ${esc(o.name)}. Recebemos um pedido de cadastro no ${b.name} com este e-mail, mas ele já tem uma conta.`,
    'Para acessar, entre com seu e-mail, CPF/CNPJ ou celular e a senha. Se esqueceu a senha, use o link abaixo.',
  ], { label: 'Redefinir minha senha', url: appPath(o.app, '/esqueci-senha', o.req) },
  'Se não foi você, pode ignorar esta mensagem: nenhuma conta nova foi criada e sua senha continua a mesma.');
  return { to: o.to, subject: `Você já tem uma conta no ${b.name}`, html, text, kind: 'signup_account_exists' };
}

/**
 * Lembrete "seu teste/plano vence em X dias" (sem dados pessoais além do nome do titular e da organização,
 * que vão só no corpo do e-mail, nunca em log).
 */
export function renewalReminderMail(o: {
  to: string; name: string; orgName: string; app: AppBrand; trial: boolean; whenLabel: string; dateLabel: string; renewUrl: string; profileUrl: string;
}): MailMessage {
  const b = BRANDS[o.app];
  const what = o.trial ? 'O período de teste grátis' : 'O plano';
  const title = o.trial ? `Seu teste grátis do ${b.name} termina ${o.whenLabel}` : `Seu plano do ${b.name} vence ${o.whenLabel}`;
  const impact = o.app === 'mensagem' ? 'as campanhas e automações' : 'os robôs, fluxos e o atendimento automático';
  const { html, text } = layout(o.app, undefined, title, [
    `Olá, ${esc(o.name)}!`,
    `${what} do <strong>${b.name}</strong> da organização <strong>${esc(o.orgName)}</strong> vale até <strong>${esc(o.dateLabel)}</strong> (horário de Brasília).`,
    `Depois dessa data o acesso é cortado na hora e ${impact} param. Para não ficar sem, renove pelo botão abaixo.`,
  ], { label: 'Renovar agora', url: o.renewUrl },
  `Não quer mais receber estes lembretes? Desligue em Perfil → Lembretes de vencimento: ${esc(o.profileUrl)}`);
  return { to: o.to, subject: title, html, text, kind: 'renewal_reminder' };
}

const fmtBr = (d: Date) => d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Alerta de WhatsApp desconectado (Proprietário/Administrador). O link de reconexão é sempre a tela Canais WhatsApp do MCKBOT. */
export function waDownMail(o: { to: string; name: string; app: AppBrand; channel: string; orgName: string; since: Date; reminder?: boolean }): MailMessage {
  const b = BRANDS[o.app];
  const title = o.reminder ? `Lembrete: ${o.channel} continua desconectado` : `${o.channel} desconectou`;
  const { html, text } = layout(o.app, undefined, title, [
    `Olá, ${esc(o.name)}. O <strong>${esc(o.channel)}</strong>${o.orgName ? ` da organização <strong>${esc(o.orgName)}</strong>` : ''} está desconectado desde ${fmtBr(o.since)} (horário de Brasília).`,
    `Enquanto ele estiver fora do ar, o ${b.name} não envia nem recebe mensagens por esse número (robô, IA, campanhas e avisos ficam parados).`,
    'Para reconectar, abra Canais WhatsApp e leia o QR code (ou use o código de 8 caracteres) no celular do número.',
  ], { label: 'Reconectar o WhatsApp', url: appPath('mckbot', '/canais') },
  o.reminder ? 'Este é o único lembrete deste episódio. Para não receber estes e-mails, desligue a opção em Perfil.' : 'Você recebe um lembrete se continuar desconectado depois de 24 h. Para não receber estes e-mails, desligue a opção em Perfil.');
  return { to: o.to, subject: o.reminder ? `Lembrete: ${o.channel} continua desconectado` : `WhatsApp desconectado: ${o.channel}`, html, text, kind: o.reminder ? 'wa_down_reminder' : 'wa_down' };
}

/** "Indique e ganhe": quem indicou ganhou 1 mês grátis (a empresa indicada fez o primeiro pagamento). */
export function referralRewardMail(o: { to: string; name: string; orgName: string; referredName: string; days: number; until: string | null; link: string }): MailMessage {
  const title = 'Você ganhou 1 mês grátis!';
  const { html, text } = layout('mckbot', undefined, title, [
    `Olá, ${esc(o.name)}!`,
    `A empresa <strong>${esc(o.referredName)}</strong>, que você indicou, fez o primeiro pagamento. Como agradecimento, somamos <strong>${o.days} dias</strong> ao plano da organização <strong>${esc(o.orgName)}</strong>${o.until ? `, que agora vale até <strong>${esc(o.until)}</strong>` : ''}.`,
    'Cada nova empresa que assinar pelo seu link vale mais 1 mês grátis.',
  ], { label: 'Copiar meu link de indicação', url: o.link },
  'Você recebe este e-mail porque é Proprietário ou Administrador da organização.');
  return { to: o.to, subject: `${title} Uma empresa que você indicou assinou`, html, text, kind: 'referral_reward' };
}

/** Aviso de atendimento humano por e-mail (reserva quando o WhatsApp para os números de aviso falhou). */
export function handoffMail(o: { to: string; name: string; subject: string; title: string; lines: string[]; url?: string }): MailMessage {
  const { html, text } = layout('mckbot', undefined, o.title, [`Olá, ${esc(o.name)}.`, ...o.lines.map(esc)],
    o.url ? { label: 'Abrir a conversa', url: o.url } : undefined,
    'Configure os números que recebem este aviso por WhatsApp em Perfil › Organização › Números de aviso (WhatsApp).');
  return { to: o.to, subject: o.subject, html, text, kind: 'handoff_alert' };
}

/** Resumo diário para o superadmin: canais fora do ar há mais de 1 hora. */
export function waDownDigestMail(o: { to: string; items: { orgName: string; channel: string; since: Date }[]; now: Date }): MailMessage {
  const rows = o.items.map((i) => `• ${esc(i.orgName)} — ${esc(i.channel)} — desde ${fmtBr(i.since)}`);
  const { html, text } = layout('mckbot', undefined, `${o.items.length} WhatsApp(s) desconectado(s) há mais de 1 hora`, [
    `Resumo de ${o.now.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })} (horário de Brasília):`,
    rows.join('<br>\n'),
  ], { label: 'Abrir o Painel Master', url: appPath('mckbot', '/master') });
  return { to: o.to, subject: `Resumo: ${o.items.length} WhatsApp(s) desconectado(s) há mais de 1 hora`, html, text, kind: 'wa_down_digest' };
}

/** Convite para a equipe: quem convidou, organização, papel, o que a pessoa vai acessar e o botão com o link (7 dias, uso único). */
export function inviteMail(o: { to: string; inviterName: string; orgName: string; roleLabel: string; modules: string[]; channels: string[] | null; url: string; days: number; req?: Request }): MailMessage {
  const list = (items: string[]) => items.map((m) => `• ${esc(m)}`).join('<br>');
  const { html, text } = layout('mckbot', o.req, `Você foi convidado(a) para a equipe ${o.orgName}`, [
    `<strong>${esc(o.inviterName)}</strong> convidou você para fazer parte da equipe <strong>${esc(o.orgName)}</strong> no MCKBOT, como <strong>${esc(o.roleLabel)}</strong>.`,
    `<strong>O que você vai acessar:</strong><br>${o.modules.length ? list(o.modules) : '• Nenhum módulo liberado ainda (o administrador pode liberar depois)'}`,
    `<strong>Canais WhatsApp que você vai atender:</strong> ${o.channels ? (o.channels.length ? o.channels.map(esc).join(', ') : 'nenhum') : 'todos'}`,
    `Para aceitar, clique no botão abaixo. Se ainda não tem conta, você cria a sua senha na hora. O convite vale por <strong>${o.days} dias</strong> e só pode ser usado uma vez.`,
  ], { label: 'Aceitar convite', url: o.url }, 'Se você não esperava este convite, ignore este e-mail: nada acontece sem você aceitar.');
  return { to: o.to, subject: `${o.inviterName} convidou você para a equipe ${o.orgName} no MCKBOT`, html, text, kind: 'team_invite' };
}

/** Relatório semanal ao Proprietário (segunda 8h, Brasília): números da semana anterior, sem dados de clientes. */
export function weeklyReportMail(o: { to: string; name: string; orgName: string; periodLabel: string; conversas: number; respostasIa: number; transferencias: number; leadsQualificados: number }): MailMessage {
  const n = (v: number) => v.toLocaleString('pt-BR');
  const title = `Resumo da semana · ${o.orgName}`;
  const { html, text } = layout('mckbot', undefined, title, [
    `Olá, ${esc(o.name)}! Veja como foi o atendimento da <strong>${esc(o.orgName)}</strong> de ${esc(o.periodLabel)}:`,
    `💬 Conversas atendidas: <strong>${n(o.conversas)}</strong>`,
    `🤖 Respostas da IA: <strong>${n(o.respostasIa)}</strong>`,
    `🙋 Transferências para humano: <strong>${n(o.transferencias)}</strong>`,
    `⭐ Leads qualificados: <strong>${n(o.leadsQualificados)}</strong>`,
  ], { label: 'Abrir a Visão geral', url: appPath('mckbot', '/') },
  'Você recebe este resumo toda segunda-feira por ser Proprietário da organização. Para não receber mais, desligue em Perfil › Alertas › Resumo semanal por e-mail.');
  return { to: o.to, subject: `Resumo da semana: ${n(o.conversas)} conversas e ${n(o.respostasIa)} respostas da IA`, html, text, kind: 'weekly_report' };
}

// ---------- v1.65.0: Suporte (chamados) ----------
const pre = (t: string) => `<span style="white-space:pre-wrap;font-family:Consolas,Menlo,monospace;font-size:13px">${esc(t)}</span>`;

/** Assunto padronizado (fácil de filtrar): "[MCK Suporte] Chamado #0001 aberto - Empresa". */
export const suporteNovoAssunto = (protocolo: string, empresa: string) => `[MCK Suporte] Chamado ${protocolo} aberto - ${empresa.replace(/[\r\n]+/g, ' ').trim()}`;

/** Chamado novo: aviso para cada e-mail de SUPERADMIN_EMAILS + e-mails extras do Master (protocolo, empresa, solicitante e motivo). */
export function suporteNovoChamadoMail(o: { to: string; protocolo: string; empresa: string; solicitante: string; motivo: string }): MailMessage {
  const { html, text } = layout('mckbot', undefined, `Novo chamado de suporte ${o.protocolo}`, [
    `<strong>Protocolo:</strong> ${esc(o.protocolo)}`,
    `<strong>Empresa:</strong> ${esc(o.empresa)}`,
    `<strong>Solicitante:</strong> ${esc(o.solicitante)}`,
    `<strong>Motivo:</strong><br>${pre(o.motivo)}`,
  ], { label: 'Abrir no Painel Master', url: appPath('mckbot', '/master?aba=chamados') });
  return { to: o.to, subject: suporteNovoAssunto(o.protocolo, o.empresa), html, text, kind: 'suporte_novo' };
}

/** Resposta do suporte no chat do chamado, enviada ao e-mail do solicitante. */
export function suporteRespostaMail(o: { to: string; nome: string; protocolo: string; texto: string }): MailMessage {
  const { html, text } = layout('mckbot', undefined, `Resposta do suporte · chamado ${o.protocolo}`, [
    `Olá, ${esc(o.nome)}.`,
    `O suporte da MCK DESENVOLVIMENTO respondeu o seu chamado <strong>${esc(o.protocolo)}</strong>:`,
    pre(o.texto),
  ], { label: 'Abrir o chamado', url: appPath('mckbot', '/suporte') }, 'Para responder, abra o chamado no app (menu Suporte).');
  return { to: o.to, subject: `Resposta do suporte · chamado ${o.protocolo}`, html, text, kind: 'suporte_resposta' };
}

/** Relatório final do chamado (texto puro do relatório dentro do e-mail). */
export function suporteRelatorioMail(o: { to: string; nome: string; protocolo: string; relatorio: string }): MailMessage {
  const { html } = layout('mckbot', undefined, `Chamado ${o.protocolo} concluído`, [
    `Olá, ${esc(o.nome)}. O seu chamado foi concluído. Segue o relatório do atendimento:`,
    pre(o.relatorio),
  ], { label: 'Ver no app', url: appPath('mckbot', '/suporte') });
  return { to: o.to, subject: `Relatório de atendimento · chamado ${o.protocolo}`, html, text: o.relatorio, kind: 'suporte_relatorio' };
}
