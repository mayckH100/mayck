/**
 * v1.65.0 — Suporte: chamados das empresas para a MCK DESENVOLVIMENTO.
 * Protocolo sequencial global, chat cliente ↔ suporte, conclusão com relatório e envio por 3 vias
 * (chat do app, WhatsApp do solicitante pelo canal QR escolhido no Master, e-mail Brevo). Cada via grava o resultado;
 * a falha de uma nunca impede as outras.
 */
import { Prisma, type SuporteChamado } from '@prisma/client';
import { prisma } from '../db.js';
import { deliverMail, maskEmail, suporteNovoChamadoMail, suporteRelatorioMail, suporteRespostaMail, type MailMessage } from '../lib/mailer.js';
import { superAdminEmails } from '../auth/superadmin.js';
import { qrManager } from '../whatsapp/qr/manager.js';
import { PROVIDER_QR } from '../whatsapp/messaging.js';
import { calcularSlaMinutos, formatarProtocolo, gerarRelatorio, limparAcoes, normalizarWhatsapp } from './relatorio.js';

export type ViaEnvio = 'chat' | 'whatsapp' | 'email';
export const VIAS: ViaEnvio[] = ['chat', 'whatsapp', 'email'];
export interface ResultadoVia { ok: boolean; at: string; erro?: string; tentativas: number; detalhe?: string }

const COLUNA: Record<ViaEnvio, 'envioChat' | 'envioWhatsapp' | 'envioEmail'> = { chat: 'envioChat', whatsapp: 'envioWhatsapp', email: 'envioEmail' };

export function lerVia(json: string | null | undefined): ResultadoVia | null {
  if (!json) return null;
  try { const v = JSON.parse(json); return v && typeof v === 'object' ? v as ResultadoVia : null; } catch { return null; }
}
export function lerAcoes(json: string | null | undefined): string[] {
  try { const v = JSON.parse(json ?? '[]'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
}

// ---------- Só testes: simular falha de uma via ----------
type SenderEmail = (msg: MailMessage) => Promise<{ ok: boolean; erro?: string }>;
type SenderWa = (phone: string, text: string) => Promise<{ ok: boolean; erro?: string; via?: string }>;
let senderEmailTeste: SenderEmail | null = null;
let senderWaTeste: SenderWa | null = null;
export function setSuporteSendersForTests(o: { email?: SenderEmail | null; whatsapp?: SenderWa | null }) {
  if (process.env.NODE_ENV !== 'test') throw new Error('setSuporteSendersForTests só pode ser usado em testes');
  if ('email' in o) senderEmailTeste = o.email ?? null;
  if ('whatsapp' in o) senderWaTeste = o.whatsapp ?? null;
}

// ---------- Configuração (Master) ----------
export const MAX_EMAILS_EXTRAS = 5;
export function lerEmailsExtras(json: string | null | undefined): string[] {
  try { const v = JSON.parse(json ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.includes('@')).slice(0, MAX_EMAILS_EXTRAS) : []; } catch { return []; }
}
export async function getSuporteConfig(): Promise<{ channelId: string | null; emailsExtras: string[] }> {
  const s = await prisma.platformSettings.findUnique({ where: { id: 'default' }, select: { suporteChannelId: true, suporteEmailsExtras: true } });
  return { channelId: s?.suporteChannelId ?? null, emailsExtras: lerEmailsExtras(s?.suporteEmailsExtras) };
}
export async function getSuporteChannelId(): Promise<string | null> {
  return (await getSuporteConfig()).channelId;
}
export async function setSuporteConfig(c: { channelId?: string | null; emailsExtras?: string[] }) {
  const data = {
    ...(c.channelId !== undefined ? { suporteChannelId: c.channelId } : {}),
    ...(c.emailsExtras !== undefined ? { suporteEmailsExtras: JSON.stringify(c.emailsExtras.slice(0, MAX_EMAILS_EXTRAS)) } : {}),
  };
  await prisma.platformSettings.upsert({ where: { id: 'default' }, create: { id: 'default', ...data }, update: data });
}
/** Destinos do aviso de chamado novo: SUPERADMIN_EMAILS + extras do Master, sem repetir. */
export async function destinosAvisoChamado(): Promise<string[]> {
  const { emailsExtras } = await getSuporteConfig();
  return [...new Set([...superAdminEmails(), ...emailsExtras.map((e) => e.trim().toLowerCase())])].filter(Boolean);
}

// ---------- Protocolo ----------
/** Cria o chamado com o próximo protocolo livre (global). Em corrida, o índice único barra o repetido e tenta de novo. */
export async function criarChamado(data: Omit<Prisma.SuporteChamadoUncheckedCreateInput, 'protocolo'>): Promise<SuporteChamado> {
  for (let tentativa = 0; tentativa < 8; tentativa++) {
    const ultimo = await prisma.suporteChamado.findFirst({ orderBy: { protocolo: 'desc' }, select: { protocolo: true } });
    try {
      return await prisma.suporteChamado.create({ data: { ...data, protocolo: (ultimo?.protocolo ?? 0) + 1 } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
      throw e;
    }
  }
  throw new Error('Não foi possível gerar o protocolo do chamado. Tente de novo.');
}

/** Aviso de chamado novo por e-mail aos SUPERADMIN_EMAILS + e-mails extras (nunca lança). */
export async function avisarChamadoNovo(c: Pick<SuporteChamado, 'protocolo' | 'solicitanteNome' | 'motivo'>, empresa: string) {
  try {
    for (const to of await destinosAvisoChamado()) {
      const r = await enviarEmail(suporteNovoChamadoMail({ to, protocolo: formatarProtocolo(c.protocolo), empresa, solicitante: c.solicitanteNome, motivo: c.motivo }));
      if (!r.ok) console.error(`[suporte] aviso de chamado novo para ${maskEmail(to)} falhou:`, r.erro);
    }
  } catch (e) { console.error('[suporte] aviso de chamado novo falhou:', (e as Error).message); }
}

/** Resposta comum do suporte: vai por e-mail ao solicitante (WhatsApp só no relatório final). Nunca lança. */
export async function emailResposta(c: Pick<SuporteChamado, 'protocolo' | 'solicitanteNome' | 'solicitanteEmail'>, texto: string): Promise<ResultadoVia> {
  const at = new Date().toISOString();
  if (!c.solicitanteEmail) return { ok: false, at, erro: 'Chamado sem e-mail do solicitante', tentativas: 0 };
  return enviarEmail(suporteRespostaMail({ to: c.solicitanteEmail, nome: c.solicitanteNome, protocolo: formatarProtocolo(c.protocolo), texto }));
}

async function enviarEmail(msg: MailMessage): Promise<ResultadoVia> {
  const at = new Date().toISOString();
  try {
    if (senderEmailTeste) { const r = await senderEmailTeste(msg); return { ok: r.ok, at, tentativas: 1, ...(r.ok ? {} : { erro: r.erro ?? 'Falha no envio do e-mail' }) }; }
    const r = await deliverMail(msg);
    return r.ok ? { ok: true, at, tentativas: 1, detalhe: r.provider } : { ok: false, at, tentativas: 1, erro: r.error };
  } catch (e) {
    return { ok: false, at, tentativas: 1, erro: ((e as Error).message || 'Falha no envio do e-mail').slice(0, 300) };
  }
}

const comTempo = <T>(p: Promise<T>, ms: number, erro: string) =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(erro)), ms).unref?.())]);

/**
 * WhatsApp individual (não é envio em massa) pelo canal QR escolhido no Master. Envia direto pela sessão QR,
 * como os avisos da equipe: não cria contato, conversa, lead nem chama a IA na conta dona do canal.
 */
export async function enviarWhatsappSuporte(phone: string, text: string): Promise<{ ok: boolean; erro?: string; via?: string }> {
  if (senderWaTeste) return senderWaTeste(phone, text);
  const to = normalizarWhatsapp(phone);
  if (!to) return { ok: false, erro: 'WhatsApp do solicitante não informado ou inválido' };
  const channelId = await getSuporteChannelId();
  if (!channelId) return { ok: false, erro: 'Canal de WhatsApp do suporte não configurado (Master › Chamados)' };
  const ch = await prisma.channel.findUnique({ where: { id: channelId } });
  if (!ch) return { ok: false, erro: 'Canal de WhatsApp do suporte não existe mais: escolha outro no Master' };
  if (ch.provider !== PROVIDER_QR) return { ok: false, erro: 'O canal do suporte precisa ser um WhatsApp por QR code' };
  if (!qrManager.canSend(ch.id)) return { ok: false, erro: 'WhatsApp do suporte (QR) não conectado' };
  try {
    const num = await qrManager.resolveNumber(ch.id, to);
    if (!num) return { ok: false, erro: 'Este número não tem WhatsApp' };
    await comTempo(qrManager.send(ch.id, num, { type: 'text', text }), 90_000, 'O WhatsApp não respondeu a tempo');
    return { ok: true, via: ch.name };
  } catch (e) {
    return { ok: false, erro: ((e as Error).message || 'Falha ao enviar pelo WhatsApp').slice(0, 300) };
  }
}

/** Executa uma via do relatório e grava o resultado no chamado. Nunca lança. */
export async function enviarVia(chamadoId: string, via: ViaEnvio): Promise<ResultadoVia> {
  const c = await prisma.suporteChamado.findUnique({ where: { id: chamadoId } });
  const at = new Date().toISOString();
  if (!c?.relatorio) return { ok: false, at, erro: 'Chamado sem relatório', tentativas: 0 };
  const anterior = lerVia(c[COLUNA[via]]);
  const tentativas = (anterior?.tentativas ?? 0) + 1;
  let r: ResultadoVia;
  try {
    if (via === 'chat') {
      await prisma.suporteMensagem.create({ data: { chamadoId: c.id, autor: 'SUPORTE', autorNome: 'Suporte MCK', texto: c.relatorio, relatorio: true } });
      r = { ok: true, at, tentativas };
    } else if (via === 'email') {
      r = c.solicitanteEmail
        ? { ...(await enviarEmail(suporteRelatorioMail({ to: c.solicitanteEmail, nome: c.solicitanteNome, protocolo: formatarProtocolo(c.protocolo), relatorio: c.relatorio }))), tentativas }
        : { ok: false, at, erro: 'Chamado sem e-mail do solicitante', tentativas };
    } else {
      const w = await enviarWhatsappSuporte(c.solicitanteWhatsapp, c.relatorio);
      r = { ok: w.ok, at, tentativas, ...(w.erro ? { erro: w.erro } : {}), ...(w.via ? { detalhe: w.via } : {}) };
    }
  } catch (e) {
    r = { ok: false, at, tentativas, erro: ((e as Error).message || 'Falha no envio').slice(0, 300) };
  }
  await prisma.suporteChamado.update({ where: { id: c.id }, data: { [COLUNA[via]]: JSON.stringify(r) } }).catch(() => undefined);
  return r;
}

/** Conclui: grava finalização, SLA, relatório e envia pelas 3 vias (cada uma independente). */
export async function concluirChamado(id: string, dados: { descricaoIncidente: string; diagnostico: string; acoesCorretivas: string[]; userId: string | null }, agora = new Date()) {
  const c = await prisma.suporteChamado.findUniqueOrThrow({ where: { id }, include: { org: { select: { name: true } } } });
  const acoes = limparAcoes(dados.acoesCorretivas);
  const descricao = dados.descricaoIncidente.trim() || c.motivo;
  const relatorio = gerarRelatorio({
    protocolo: c.protocolo, empresa: c.org.name, solicitante: c.solicitanteNome, abertoEm: c.abertoEm, concluidoEm: agora,
    descricaoIncidente: descricao, diagnostico: dados.diagnostico, acoesCorretivas: acoes,
  });
  await prisma.suporteChamado.update({
    where: { id },
    data: {
      status: 'CONCLUIDO', concluidoEm: agora, concluidoPorUserId: dados.userId, slaMinutos: calcularSlaMinutos(c.abertoEm, agora),
      descricaoIncidente: descricao, diagnostico: dados.diagnostico.trim(), acoesCorretivas: JSON.stringify(acoes), relatorio,
      envioChat: null, envioWhatsapp: null, envioEmail: null,
    },
  });
  const resultados = {} as Record<ViaEnvio, ResultadoVia>;
  // Em sequência para gravar cada coluna sem disputa; cada via já trata o próprio erro.
  for (const via of VIAS) resultados[via] = await enviarVia(id, via);
  return { relatorio, resultados };
}
