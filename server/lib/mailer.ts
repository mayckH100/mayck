import nodemailer, { type Transporter } from 'nodemailer';
import { env, isProd, isTest } from '../config.js';

/**
 * E-mails transacionais (adaptado do MCKBOT): API HTTP do Brevo (BREVO_API_KEY, recomendada no Render Free,
 * que bloqueia a saída SMTP) ou SMTP genérico (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS). Remetente: SMTP_FROM
 * (ou MAIL_FROM). Sem provedor configurado, nada quebra: fora de produção o e-mail inteiro vai para o console;
 * em produção só um aviso (sem conteúdo). Nos testes, tudo vai para a caixa em memória `outbox`.
 */

export interface MailMessage { to: string; subject: string; html: string; text: string; kind: string }

/** Caixa de saída em memória — só nos testes. */
export const outbox: MailMessage[] = [];

const mailFrom = () => env('SMTP_FROM') || env('MAIL_FROM');
export const brevoConfigured = () => !!(env('BREVO_API_KEY') && mailFrom());
export const smtpConfigured = () => brevoConfigured() || !!(env('SMTP_HOST') && mailFrom());

export function parseFrom(from: string): { name?: string; email: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from);
  if (m) return m[1].trim() ? { name: m[1].trim(), email: m[2].trim() } : { email: m[2].trim() };
  return { email: from.trim() };
}

async function sendViaBrevo(msg: MailMessage) {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': env('BREVO_API_KEY'), accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ sender: parseFrom(mailFrom()), to: [{ email: msg.to }], subject: msg.subject, textContent: msg.text, htmlContent: msg.html }),
  });
  if (res.status < 200 || res.status >= 300) {
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(`Brevo API ${res.status}: ${String(data.message ?? '').slice(0, 300)}`);
  }
}

let transporter: Transporter | null = null;
let transporterKey = '';
function getTransporter(): Transporter | null {
  if (!env('SMTP_HOST') || !mailFrom()) return null;
  const port = Number(env('SMTP_PORT') || 587);
  const key = [env('SMTP_HOST'), port, env('SMTP_USER')].join('|');
  if (!transporter || key !== transporterKey) {
    transporter = nodemailer.createTransport({
      host: env('SMTP_HOST'), port, secure: port === 465,
      auth: env('SMTP_USER') ? { user: env('SMTP_USER'), pass: env('SMTP_PASS') } : undefined,
      connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
    });
    transporterKey = key;
  }
  return transporter;
}

export function maskEmail(e: string) {
  const [u, d] = e.split('@');
  return `${(u ?? '').slice(0, 2)}***@${d ?? ''}`;
}

/** Domínio dos e-mails internos de quem entrou por convite sem e-mail (RFC 2606: .invalid nunca existe). */
export const PLACEHOLDER_EMAIL_DOMAIN = 'membro.kofre.invalid';
export const isPlaceholderEmail = (e: string) => e.toLowerCase().endsWith('@' + PLACEHOLDER_EMAIL_DOMAIN);

/** Envia sem lançar erro: falha de e-mail nunca derruba cadastro, recuperação ou pagamento. */
export async function sendMail(msg: MailMessage): Promise<boolean> {
  // 2.4.0: quem entrou por convite sem e-mail tem um endereço interno (domínio reservado .invalid): nada é enviado.
  if (isPlaceholderEmail(msg.to)) return false;
  if (isTest()) { outbox.push(msg); return true; }
  try {
    if (brevoConfigured()) {
      await sendViaBrevo(msg);
    } else {
      const t = getTransporter();
      if (!t) {
        if (isProd()) console.warn(`[mail] nenhum provedor de e-mail configurado — "${msg.kind}" para ${maskEmail(msg.to)} não enviado.`);
        else console.info(`\n[mail:dev] ===== ${msg.kind} =====\nPara: ${msg.to}\nAssunto: ${msg.subject}\n\n${msg.text}\n[mail:dev] =====================\n`);
        return !isProd();
      }
      await t.sendMail({ from: mailFrom(), to: msg.to, subject: msg.subject, html: msg.html, text: msg.text });
    }
    console.info(`[mail] "${msg.kind}" enviado para ${maskEmail(msg.to)}`);
    return true;
  } catch (e) {
    console.error(`[mail] falha ao enviar "${msg.kind}" para ${maskEmail(msg.to)}:`, (e as Error).message);
    return false;
  }
}

/** Dispara em segundo plano (não atrasa a resposta HTTP). */
export function sendMailLater(msg: MailMessage) { void sendMail(msg); }

/** URL pública do app (links dos e-mails e retorno do Mercado Pago): PUBLIC_URL → APP_URL → RENDER_EXTERNAL_URL. */
export function publicUrl(req?: { protocol: string; get(h: string): string | undefined }) {
  const explicit = env('PUBLIC_URL') || env('APP_URL') || env('RENDER_EXTERNAL_URL');
  if (explicit) return explicit.replace(/\/+$/, '');
  if (req && !isProd()) return `${req.protocol}://${req.get('host')}`;
  return 'http://localhost:3000';
}

// ---------- Templates (mesmo layout dos e-mails do MCKBOT, com as cores do Kofre) ----------
const BRAND = { name: 'Minha Caixa Kofre', color: '#0f5132', accent: '#f4c542', logo: '/icons/icon-192.png' };
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const nowBr = () => new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
export const fmtBRL = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
export const dateBr = (d: Date) => d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function layout(title: string, paragraphs: string[], cta?: { label: string; url: string }, footnote?: string) {
  const logo = `${publicUrl()}${BRAND.logo}`;
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:24px 0"><tr><td align="center">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:${BRAND.color};padding:20px 28px;border-bottom:4px solid ${BRAND.accent}">
<img src="${logo}" width="36" height="36" alt="" style="vertical-align:middle;border-radius:8px"> <span style="color:#fff;font-size:20px;font-weight:bold;vertical-align:middle;margin-left:8px">Minha Caixa <span style="color:${BRAND.accent}">Kofre</span></span></td></tr>
<tr><td style="padding:28px">
<h1 style="font-size:20px;margin:0 0 16px">${esc(title)}</h1>
${paragraphs.map((p) => `<p style="font-size:15px;line-height:1.55;margin:0 0 14px">${p}</p>`).join('\n')}
${cta ? `<p style="margin:24px 0"><a href="${esc(cta.url)}" style="background:${BRAND.color};color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold;display:inline-block">${esc(cta.label)}</a></p>
<p style="font-size:12px;color:#71717a;word-break:break-all">Se o botão não funcionar, copie e cole este endereço no navegador:<br>${esc(cta.url)}</p>` : ''}
${footnote ? `<p style="font-size:12px;color:#71717a;margin-top:20px">${footnote}</p>` : ''}
</td></tr>
<tr><td style="background:${BRAND.color};color:#d4e5da;font-size:12px;padding:14px 28px">${BRAND.name} · mensagem automática, não responda este e-mail.</td></tr>
</table></td></tr></table></body></html>`;
  const strip = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&gt;/g, '>').replace(/&lt;/g, '<');
  const text = [title, '', ...paragraphs.map(strip), cta ? `\n${cta.label}: ${cta.url}` : '', footnote ? `\n${strip(footnote)}` : ''].join('\n');
  return { html, text };
}

export const appLink = (path: string) => `${publicUrl()}${path}`;

/** Código de 6 dígitos para confirmar o e-mail no cadastro (a conta só é criada depois das confirmações). */
export function signupCodeMail(o: { to: string; name: string; code: string; minutes: number }): MailMessage {
  const { html, text } = layout(`Seu código de confirmação: ${o.code}`, [
    `Olá, ${esc(o.name)}. Para concluir o cadastro no ${BRAND.name}, digite este código na tela de confirmação:`,
    `<span style="font-size:30px;font-weight:bold;letter-spacing:8px;font-family:monospace">${o.code}</span>`,
    `O código vale por <strong>${o.minutes} minutos</strong>. Nunca compartilhe este código com ninguém: nossa equipe nunca pede o código.`,
  ], undefined, 'Se você não tentou criar uma conta, ignore este e-mail: nada será criado sem o código.');
  return { to: o.to, subject: `${o.code} é o seu código de confirmação do ${BRAND.name}`, html, text, kind: 'signup_code' };
}

/** Alguém tentou cadastrar um e-mail que já tem conta: avisa o dono em vez de enviar código. */
export function accountExistsMail(o: { to: string; name: string }): MailMessage {
  const { html, text } = layout('Você já tem uma conta', [
    `Olá, ${esc(o.name)}. Recebemos um pedido de cadastro no ${BRAND.name} com este e-mail, mas ele já tem uma conta.`,
    'Para acessar, entre com seu e-mail ou celular e a senha. Se esqueceu a senha, use o link abaixo.',
  ], { label: 'Redefinir minha senha', url: appLink('/esqueci-senha') },
  'Se não foi você, pode ignorar esta mensagem: nenhuma conta nova foi criada e sua senha continua a mesma.');
  return { to: o.to, subject: `Você já tem uma conta no ${BRAND.name}`, html, text, kind: 'signup_account_exists' };
}

export function welcomeMail(o: { to: string; name: string; trialDays: number }): MailMessage {
  const { html, text } = layout(`Bem-vindo(a) ao ${BRAND.name}, ${o.name}!`, [
    `Sua conta foi criada com sucesso. O teste grátis de <strong>${o.trialDays} dia${o.trialDays === 1 ? '' : 's'}</strong> começa agora, sem cartão.`,
    'Seus dados financeiros continuam guardados só no seu aparelho. Lembre-se de exportar o backup de vez em quando (Mais → Backup).',
    'Para entrar, use seu e-mail ou celular e a senha que você criou.',
  ], { label: `Abrir o ${BRAND.name}`, url: appLink('/') }, 'Se você não criou esta conta, ignore esta mensagem.');
  return { to: o.to, subject: `Sua conta no ${BRAND.name} foi criada`, html, text, kind: 'welcome' };
}

export function resetMail(o: { to: string; name: string; url: string }): MailMessage {
  const { html, text } = layout('Redefinição de senha', [
    `Olá, ${esc(o.name)}. Recebemos um pedido para redefinir a senha da sua conta no ${BRAND.name}.`,
    'O link abaixo vale por <strong>1 hora</strong> e só pode ser usado uma vez.',
  ], { label: 'Definir nova senha', url: o.url }, 'Se você não pediu a redefinição, ignore este e-mail: sua senha continua a mesma.');
  return { to: o.to, subject: `Redefina sua senha do ${BRAND.name}`, html, text, kind: 'reset' };
}

/** Link para confirmar o e-mail (reenviado pelo Painel Master). */
export function verifyEmailMail(o: { to: string; name: string; url: string; hours: number }): MailMessage {
  const { html, text } = layout('Confirme o seu e-mail', [
    `Olá, ${esc(o.name)}. Falta confirmar o e-mail da sua conta no ${BRAND.name}.`,
    `Toque no botão abaixo para confirmar. O link vale por <strong>${o.hours} horas</strong> e só pode ser usado uma vez.`,
  ], { label: 'Confirmar meu e-mail', url: o.url }, 'Se você não tem conta no Kofre, ignore este e-mail.');
  return { to: o.to, subject: `Confirme o seu e-mail no ${BRAND.name}`, html, text, kind: 'verify_email' };
}

export function passwordChangedMail(o: { to: string; name: string }): MailMessage {
  const { html, text } = layout('Sua senha foi alterada', [
    `Olá, ${esc(o.name)}. A senha da sua conta no ${BRAND.name} foi alterada em ${nowBr()} (horário de Brasília).`,
    'Por segurança, todas as sessões abertas foram encerradas. Entre de novo com a nova senha.',
  ], { label: 'Entrar', url: appLink('/') }, 'Se não foi você, redefina a senha imediatamente pelo link "Esqueci minha senha".');
  return { to: o.to, subject: `Senha alterada no ${BRAND.name}`, html, text, kind: 'password_changed' };
}

export function paymentApprovedMail(o: { to: string; name: string; amountCents: number; validUntil: Date }): MailMessage {
  const { html, text } = layout('Pagamento confirmado', [
    `Olá, ${esc(o.name)}! Recebemos o seu pagamento de <strong>${fmtBRL(o.amountCents)}</strong>.`,
    `Sua assinatura do ${BRAND.name} está ativa até <strong>${dateBr(o.validUntil)}</strong> (horário de Brasília).`,
  ], { label: 'Abrir o app', url: appLink('/') }, 'Obrigado por assinar!');
  return { to: o.to, subject: `Pagamento confirmado — ${BRAND.name}`, html, text, kind: 'payment_approved' };
}

export function renewalReminderMail(o: { to: string; name: string; trial: boolean; whenLabel: string; dateLabel: string; priceCents: number }): MailMessage {
  const title = o.trial ? `Seu teste grátis do ${BRAND.name} termina ${o.whenLabel}` : `Sua assinatura do ${BRAND.name} vence ${o.whenLabel}`;
  const { html, text } = layout(title, [
    `Olá, ${esc(o.name)}!`,
    `${o.trial ? 'O período de teste grátis' : 'A sua assinatura'} vale até <strong>${esc(o.dateLabel)}</strong> (horário de Brasília).`,
    `Depois dessa data o app fica bloqueado até o pagamento (${fmtBRL(o.priceCents)}/mês, Pix ou cartão). Seus dados continuam no aparelho e você sempre pode exportar o backup.`,
  ], { label: 'Pagar agora', url: appLink('/?assinatura=1') });
  return { to: o.to, subject: title, html, text, kind: 'renewal_reminder' };
}

/** Aviso dos Alertas (conta vencendo, boleto novo, limite de gastos). */
export function alertMail(o: { to: string; name: string; subject: string; title: string; lines: string[] }): MailMessage {
  const { html, text } = layout(o.title, [`Olá, ${esc(o.name)}!`, ...o.lines], { label: 'Abrir o Kofre', url: appLink('/') },
    'Você recebe este aviso porque ligou os Alertas no app (Perfil → Alertas). Para parar, desligue lá.');
  return { to: o.to, subject: o.subject, html, text, kind: 'alerta' };
}
