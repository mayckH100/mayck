import makeWASocket, {
  Browsers, DisconnectReason, downloadMediaMessage, normalizeMessageContent, fetchLatestBaileysVersion, isJidBroadcast, isJidGroup, isJidNewsletter, makeCacheableSignalKeyStore,
  type AnyMessageContent, type AuthenticationState, type ConnectionState, type WAMessage, type WAVersion,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { hostname } from 'node:os';
import { randomBytes } from 'node:crypto';
import { prisma } from '../db.js';
import { isTest, num } from '../config.js';
import { clearAuthState, flushAuthState, hasSavedSession, useDbAuthState } from './authState.js';
import { SendLimiter, type Priority } from './limiter.js';

/**
 * 2.5.0 — WhatsApp por QR Code / código de pareamento (Baileys 7, não oficial), uma única sessão ("principal"):
 * o número do dono, conectado por ele no Painel Master. Adaptado do gerenciador do MCKBOT
 * (server/whatsapp/qr/manager.ts): sessão cifrada no banco, trava entre instâncias, reconexão com espera
 * exponencial, QR como imagem e código de pareamento.
 *
 * Por ser o número PESSOAL do dono:
 *  - não marca "online" ao conectar (o celular continua recebendo notificações normalmente);
 *  - não baixa histórico e ignora grupos, listas de transmissão, status e canais (menos memória e menos gravações);
 *  - só lê mensagens individuais curtas para tratar "SAIR" de quem é cliente (optout.ts) e o código da permissão
 *    (2.6.0, optin.ts); nada mais é respondido.
 */
export const SESSION_ID = 'principal';
export type QrStatus = 'NOT_CONNECTED' | 'CONNECTING' | 'QR_PENDING' | 'CONNECTED';

/** Subconjunto do socket do Baileys usado aqui (permite socket simulado nos testes). */
export interface QrSocket {
  ev: { on(event: string, cb: (arg: any) => void): void };
  sendMessage(jid: string, content: AnyMessageContent): Promise<{ key?: { id?: string | null }; message?: unknown } | undefined>;
  logout?(msg?: string): Promise<void>;
  end?(error: Error | undefined): void;
  requestPairingCode?(phoneNumber: string): Promise<string>;
  onWhatsApp?(...phones: string[]): Promise<{ jid: string; exists: boolean }[] | undefined>;
  user?: { id: string } | null;
  signalRepository?: { lidMapping?: { getPNForLID(lid: string): Promise<string | null> } };
}
export interface SocketFactoryInput {
  auth: AuthenticationState;
  version: WAVersion;
  getMessage: (key: { id?: string | null }) => Promise<unknown>;
}
export type SocketFactory = (o: SocketFactoryInput) => QrSocket;

const silentLogger: any = {
  level: 'error',
  child() { return silentLogger; },
  trace() {}, debug() {}, info() {}, warn() {},
  error(obj: unknown, msg?: string) { if (!isTest()) console.error('[whatsapp-qr]', msg ?? '', typeof obj === 'object' ? JSON.stringify(obj).slice(0, 300) : obj); },
};

const defaultFactory: SocketFactory = ({ auth, version, getMessage }) => makeWASocket({
  version,
  auth: { creds: auth.creds, keys: makeCacheableSignalKeyStore(auth.keys, silentLogger) },
  logger: silentLogger,
  // O WhatsApp valida o nome do aparelho no pareamento por código: nome próprio faz o celular recusar.
  browser: Browsers.ubuntu('Chrome'),
  printQRInTerminal: false,
  markOnlineOnConnect: false,
  syncFullHistory: false,
  shouldSyncHistoryMessage: () => false,
  generateHighQualityLinkPreview: false,
  shouldIgnoreJid: (jid: string) => !!(isJidGroup(jid) || isJidBroadcast(jid) || isJidNewsletter(jid)),
  getMessage: getMessage as never,
}) as unknown as QrSocket;

let socketFactory: SocketFactory = defaultFactory;

// ---------- Versão do WhatsApp Web (igual ao MCKBOT: nunca anuncia uma versão recusada com 405) ----------
export const WA_VERSION_FALLBACK: WAVersion = [2, 3000, 1056491763];
export function parseWaVersion(v: string | null | undefined): WAVersion | null {
  const m = /^\s*(\d+)[.,](\d+)[.,](\d+)\s*$/.exec(v ?? '');
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
export function pickWaVersion(...cands: (WAVersion | null | undefined)[]): WAVersion {
  let best: WAVersion = WA_VERSION_FALLBACK;
  for (const c of cands) {
    if (!c) continue;
    for (let i = 0; i < 3; i++) { if (c[i] > best[i]) { best = c; break; } if (c[i] < best[i]) break; }
  }
  return best;
}
let cachedVersion: WAVersion | null = null;
async function waVersion(): Promise<WAVersion> {
  if (cachedVersion) return cachedVersion;
  if (isTest()) return WA_VERSION_FALLBACK;
  let fetched: WAVersion | null = null;
  try {
    const r = await Promise.race([fetchLatestBaileysVersion(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]);
    fetched = r.version;
  } catch (e) { console.warn(`[whatsapp-qr] versão do WhatsApp Web não buscada (${(e as Error).message}); usando a de reserva`); }
  const v = pickWaVersion(fetched, parseWaVersion(process.env.WA_WEB_VERSION));
  if (fetched) cachedVersion = v;
  return v;
}

// ---------- Utilidades de número ----------
/** "5511912345678:12@s.whatsapp.net" → "5511912345678"; LID ou grupo → null. 2.7.1: aceita também "@hosted" (PN hospedado). */
export function jidToNumber(jid?: string | null): string | null {
  if (!jid) return null;
  const [user, server] = jid.split('@');
  if (server !== 's.whatsapp.net' && server !== 'c.us' && server !== 'hosted') return null;
  const d = (user ?? '').split(':')[0];
  return /^\d{8,15}$/.test(d) ? d : null;
}
/** Tipo do JID (para os logs de diagnóstico; nunca o número). */
export function jidKind(jid?: string | null): string {
  const server = String(jid ?? '').split('@')[1] ?? '';
  if (server === 's.whatsapp.net' || server === 'c.us') return 'pn';
  if (server === 'lid') return 'lid';
  if (server === 'hosted') return 'hosted';
  if (server === 'hosted.lid') return 'hosted.lid';
  return server ? `outro:${server}` : 'vazio';
}
const isLidJid = (jid?: string | null) => /@(hosted\.)?lid$/.test(String(jid ?? ''));
/** Só os 4 últimos dígitos (logs de diagnóstico). */
export const last4 = (digits: string | null | undefined) => { const d = String(digits ?? '').replace(/\D/g, ''); return d.length >= 4 ? `***${d.slice(-4)}` : '***'; };
const inLog = (msg: string) => { if (!isTest()) console.info(`[wa-in] ${msg}`); };

/**
 * 2.7.1 — Número de quem mandou. No Baileys 7 (rc) o remetente pode vir como LID (@lid) e o número (PN) aparece em
 * key.remoteJidAlt, key.senderPn, key.participantAlt ou key.participantPn — ou só no mapa LID→PN do signalRepository.
 * Tenta todos, na ordem. Devolve o número e de onde ele veio (para o log).
 */
export async function resolveSenderPhone(sock: Pick<QrSocket, 'signalRepository'>, key: Record<string, unknown>): Promise<{ phone: string | null; via: string }> {
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const remoteJid = str(key.remoteJid);
  const cands: [string, string | null][] = [
    ['remoteJid', remoteJid], ['remoteJidAlt', str(key.remoteJidAlt)], ['senderPn', str(key.senderPn)],
    ['participantAlt', str(key.participantAlt)], ['participantPn', str(key.participantPn)], ['participant', str(key.participant)],
  ];
  for (const [via, jid] of cands) {
    // senderPn às vezes chega só com os dígitos
    const n = jidToNumber(jid) ?? (via === 'senderPn' && jid && /^\d{8,15}$/.test(jid) ? jid : null);
    if (n) return { phone: n, via };
  }
  const lids = [remoteJid, str(key.participant), str(key.senderLid)].filter((j): j is string => isLidJid(j));
  for (const lid of [...new Set(lids)]) {
    const bare = lid.replace(/:\d+@/, '@');
    for (const q of [...new Set([lid, bare])]) {
      const pn = await Promise.resolve(sock.signalRepository?.lidMapping?.getPNForLID(q)).catch(() => null);
      const n = jidToNumber(pn ?? null);
      if (n) return { phone: n, via: 'lidMapping' };
    }
  }
  return { phone: null, via: 'nenhum' };
}
/** +55 11 *****-5678 — número mascarado para logs e tela. */
export function maskPhone(digits: string | null | undefined): string {
  const d = String(digits ?? '').replace(/\D/g, '');
  if (d.length < 8) return '***';
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) return `+55 ${d.slice(2, 4)} *****-${d.slice(-4)}`;
  return `+${d.slice(0, 2)} ****${d.slice(-4)}`;
}
/** Valida número com DDI para o código de pareamento (só dígitos). */
export function normalizePairingPhone(input: string): { ok: true; digits: string } | { ok: false; error: string } {
  const digits = String(input ?? '').replace(/\D/g, '');
  if (!digits) return { ok: false, error: 'Informe o número do WhatsApp com DDI e DDD.' };
  if (digits.startsWith('0')) return { ok: false, error: 'Comece pelo código do país (DDI), sem zero. Ex.: 55 11 91234-5678.' };
  if (digits.length < 10 || digits.length > 15) return { ok: false, error: 'Número inválido: use DDI + DDD + número.' };
  if (digits.startsWith('55') && digits.length !== 12 && digits.length !== 13) return { ok: false, error: 'Número do Brasil inválido: use 55 + DDD + número (ex.: 55 11 91234-5678).' };
  return { ok: true, digits };
}
/** "ABCD1234" → "ABCD-1234". */
export const formatPairingCode = (c: string) => { const s = String(c ?? '').replace(/[^0-9A-Za-z]/g, '').toUpperCase(); return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4)}` : s; };

// ---------- Configuração ----------
export const PAIRING_CODE_TTL_MS = 120_000;
const sendWaitMs = () => num('WA_QR_SEND_WAIT_MS', isTest() ? 0 : 25_000);
const pairWaitMs = () => num('WA_QR_PAIR_WAIT_MS', isTest() ? 300 : 25_000);
const READY_FALLBACK_MS = 4000;
const LEASE_TTL_MS = 60_000;
const LEASE_RENEW_MS = 20_000;
const LEASE_RETRY_MS = 5000;
const MAX_BACKOFF_MS = 5 * 60_000;
export const backoffDelay = (attempt: number) => Math.min(MAX_BACKOFF_MS, 2000 * 2 ** Math.max(0, attempt - 1));
const INSTANCE_ID = `${process.env.RENDER_INSTANCE_ID || `${hostname()}-${process.pid}`}-${randomBytes(3).toString('hex')}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitUntil(cond: () => boolean, timeoutMs: number, stepMs = 100) {
  const end = Date.now() + timeoutMs;
  while (!cond() && Date.now() < end) await sleep(stepMs);
  return cond();
}

export class NotConnectedError extends Error {
  constructor(msg = 'WhatsApp (QR Code) não conectado') { super(msg); }
}
export class NoWhatsAppError extends Error {
  constructor() { super('Este número não tem WhatsApp'); }
}

/** Tamanho máximo de texto recebido que é lido (o resto é conversa pessoal do dono e é ignorado). */
export const MAX_INBOUND_TEXT = 120;
/** 2.7.0: foto (ou PDF) recebida — comprovante. O arquivo só é baixado se quem mandou puder lançar. */
export interface InboundMedia { kind: 'image' | 'document'; mime: string; size: number; download: () => Promise<Buffer> }
export interface InboundText { phone: string; text: string; media?: InboundMedia }
/** Tamanho máximo do arquivo recebido (comprovante). */
export const MAX_INBOUND_MEDIA_BYTES = 5 * 1024 * 1024;
type MediaDownloader = (m: WAMessage, sock: QrSocket) => Promise<Buffer>;
const defaultDownloader: MediaDownloader = async (m, sock) => {
  const r = await downloadMediaMessage(m, 'buffer', {}, {
    logger: silentLogger,
    reuploadRequest: (sock as unknown as { updateMediaMessage: (x: WAMessage) => Promise<WAMessage> }).updateMediaMessage,
  });
  return r as Buffer;
};
let mediaDownloader: MediaDownloader = defaultDownloader;
type InboundHandler = (m: InboundText) => Promise<void>;

/** Mensagens enviadas recentemente (o celular do destinatário pode pedir reenvio: sem isto fica "Aguardando mensagem"). */
const SENT_MAX = 500;
const sentCache = new Map<string, unknown>();
function rememberSent(id: string, message: unknown) {
  if (!id || !message) return;
  sentCache.set(id, message);
  while (sentCache.size > SENT_MAX) sentCache.delete(sentCache.keys().next().value as string);
}

class QrManager {
  status: QrStatus = 'NOT_CONNECTED';
  private sock: QrSocket | null = null;
  private qrDataUrl: string | null = null;
  phone: string | null = null;
  lastError: string | null = null;
  private stopped = true;
  private generation = 0;
  private attempts = 0;
  private timer: NodeJS.Timeout | null = null;
  private leaseTimer: NodeJS.Timeout | null = null;
  private ready = false;
  private readyTimer: NodeJS.Timeout | null = null;
  private pairing: { expiresAt: number; phone: string } | null = null;
  private pairingInFlight = false;
  /** Há uma sessão pareada (conectada ou reconectando): o envio espera a conexão voltar em vez de cair no plano B. */
  private registered = false;
  private onInbound: InboundHandler | null = null;
  settings = { useForAlerts: true, maxPerHour: num('WA_QR_MAX_PER_HOUR', 60) };

  readonly limiter = new SendLimiter({
    minDelayMs: () => num('WA_QR_MIN_DELAY_MS', isTest() ? 0 : 3000),
    maxDelayMs: () => num('WA_QR_MAX_DELAY_MS', isTest() ? 0 : 8000),
    maxPerHour: () => this.settings.maxPerHour,
  });

  setInboundHandler(h: InboundHandler) { this.onInbound = h; }

  /** Conectado (ou reconectando uma sessão pareada) — pronto para receber envios. */
  canSend() { return this.status === 'CONNECTED' ? !!this.sock : this.registered && !this.stopped; }
  /** Usar o WhatsApp por QR para códigos e alertas agora? (sessão disponível + chave do Master ligada) */
  usable() { return this.settings.useForAlerts && this.canSend(); }
  isConnected() { return this.status === 'CONNECTED' && !!this.sock; }

  info() {
    const pairing = !this.stopped && this.status !== 'CONNECTED' && this.pairing ? { expiresAt: new Date(this.pairing.expiresAt).toISOString(), phone: this.pairing.phone } : null;
    return {
      status: this.status,
      phone: this.phone,
      qr: this.status === 'QR_PENDING' && !pairing ? this.qrDataUrl : null,
      pairing,
      lastError: this.lastError,
      reconnecting: this.registered && this.status === 'CONNECTING',
      settings: { ...this.settings },
      usage: this.limiter.stats(),
      usable: this.usable(),
    };
  }

  // ---------- Banco: linha única (estado, configurações, trava) ----------
  private async ensureRow() {
    return prisma.waSession.upsert({ where: { id: SESSION_ID }, create: { id: SESSION_ID, maxPerHour: this.settings.maxPerHour }, update: {} });
  }
  private async persist(data: Record<string, unknown>) {
    await prisma.waSession.update({ where: { id: SESSION_ID }, data }).catch(() => undefined);
  }
  private async acquireLease(): Promise<boolean> {
    await this.ensureRow();
    const now = new Date();
    const r = await prisma.waSession.updateMany({
      where: { id: SESSION_ID, OR: [{ leaseOwner: null }, { leaseOwner: INSTANCE_ID }, { leaseUntil: null }, { leaseUntil: { lt: now } }] },
      data: { leaseOwner: INSTANCE_ID, leaseUntil: new Date(now.getTime() + LEASE_TTL_MS) },
    });
    return r.count === 1;
  }
  private async renewLease() {
    const r = await prisma.waSession.updateMany({ where: { id: SESSION_ID, leaseOwner: INSTANCE_ID }, data: { leaseUntil: new Date(Date.now() + LEASE_TTL_MS) } });
    return r.count === 1;
  }
  private async releaseLease() {
    await prisma.waSession.updateMany({ where: { id: SESSION_ID, leaseOwner: INSTANCE_ID }, data: { leaseOwner: null, leaseUntil: null } }).catch(() => undefined);
  }

  async loadSettings() {
    const row = await this.ensureRow();
    this.settings = { useForAlerts: row.useForAlerts, maxPerHour: row.maxPerHour };
    return this.settings;
  }
  async updateSettings(p: { useForAlerts?: boolean; maxPerHour?: number }) {
    await this.ensureRow();
    const row = await prisma.waSession.update({ where: { id: SESSION_ID }, data: { ...(p.useForAlerts !== undefined ? { useForAlerts: p.useForAlerts } : {}), ...(p.maxPerHour !== undefined ? { maxPerHour: p.maxPerHour } : {}) } });
    this.settings = { useForAlerts: row.useForAlerts, maxPerHour: row.maxPerHour };
    return this.settings;
  }

  /** Ao subir o servidor: carrega as configurações e reconecta a sessão salva (se houver). Nunca lança. */
  async init() {
    try {
      await this.loadSettings();
      if (await hasSavedSession(SESSION_ID)) {
        this.registered = true;
        const row = await prisma.waSession.findUnique({ where: { id: SESSION_ID } });
        this.phone = row?.phone ?? null;
        console.info(`[whatsapp-qr] sessão salva encontrada (${maskPhone(this.phone)}); reconectando`);
        await this.start();
        return true;
      }
      await this.persist({ status: 'NOT_CONNECTED' });
      return false;
    } catch (e) {
      console.error('[whatsapp-qr] falha ao restaurar a sessão:', (e as Error).message);
      if (this.registered) this.scheduleRetry(`Falha ao restaurar a sessão: ${(e as Error).message}`);
      return false;
    }
  }

  /** Inicia a conexão (mostra QR se não houver sessão pareada). Idempotente se já estiver ativa. */
  async start(opts: { force?: boolean } = {}) {
    if (this.pairing && this.status !== 'CONNECTED') { this.pairing = null; opts = { force: true }; }
    if (!this.stopped && (this.sock || this.timer) && !opts.force) return this.info();
    this.stopped = false;
    this.attempts = 0;
    this.lastError = null;
    await this.connect();
    return this.info();
  }

  private clearTimers() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.leaseTimer) clearInterval(this.leaseTimer);
    this.leaseTimer = null;
    if (this.readyTimer) clearTimeout(this.readyTimer);
    this.readyTimer = null;
  }

  private startLeaseRenewal(gen: number) {
    if (this.leaseTimer) clearInterval(this.leaseTimer);
    this.leaseTimer = setInterval(() => {
      if (gen !== this.generation || this.stopped) return;
      this.renewLease().then((ok) => {
        if (ok || gen !== this.generation || this.stopped) return;
        console.warn('[whatsapp-qr] outra instância assumiu a sessão; encerrando esta conexão');
        const sock = this.sock;
        this.generation++;
        this.sock = null;
        this.ready = false;
        try { sock?.end?.(undefined); } catch { /* ignora */ }
        flushAuthState(SESSION_ID).finally(() => this.connect().catch((e) => this.scheduleRetry((e as Error).message)));
      }).catch(() => undefined);
    }, LEASE_RENEW_MS);
    this.leaseTimer.unref?.();
  }

  private async connect() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const gen = ++this.generation;
    const old = this.sock;
    this.sock = null;
    this.ready = false;
    try { old?.end?.(undefined); } catch { /* ignora */ }
    this.status = 'CONNECTING';
    this.qrDataUrl = null;
    this.pairing = null;

    let leased = false;
    try { leased = await this.acquireLease(); } catch (e) { this.scheduleRetry(`Falha ao verificar a trava da sessão: ${(e as Error).message}`); return; }
    if (gen !== this.generation || this.stopped) return;
    if (!leased) {
      this.lastError = 'Aguardando a instância anterior do servidor liberar a sessão (atualização em andamento).';
      await this.persist({ status: 'CONNECTING', lastError: this.lastError });
      this.timer = setTimeout(() => { if (!this.stopped && gen === this.generation) this.connect().catch((e) => this.scheduleRetry((e as Error).message)); }, LEASE_RETRY_MS);
      this.timer.unref?.();
      return;
    }
    this.startLeaseRenewal(gen);
    await this.persist({ status: 'CONNECTING' });

    let sock: QrSocket;
    try {
      await flushAuthState(SESSION_ID);
      const { state, saveCreds } = await useDbAuthState(SESSION_ID);
      sock = socketFactory({
        auth: state,
        version: await waVersion(),
        getMessage: async (key) => (key.id ? sentCache.get(key.id) : undefined),
      });
      sock.ev.on('creds.update', () => { saveCreds().catch((e) => silentLogger.error(e, 'falha ao salvar credenciais')); });
    } catch (e) {
      this.scheduleRetry(`Falha ao iniciar a conexão: ${(e as Error).message}`);
      return;
    }
    if (gen !== this.generation || this.stopped) { try { sock.end?.(undefined); } catch { /* ignora */ } return; }
    this.sock = sock;
    sock.ev.on('connection.update', (u: Partial<ConnectionState>) => { this.onConnectionUpdate(gen, u).catch((e) => silentLogger.error(e, 'connection.update')); });
    sock.ev.on('messages.upsert', ({ messages, type }: { messages: WAMessage[]; type: string }) => {
      if (gen !== this.generation || type !== 'notify') return;
      for (const m of messages ?? []) this.handleIncoming(sock, m).catch((e) => silentLogger.error(e, 'mensagem recebida'));
    });
  }

  /** Só texto curto ou foto/PDF de conversa individual, de quem não é o próprio número. 2.7.1: log em cada saída. */
  private async handleIncoming(sock: QrSocket, m: WAMessage) {
    const key = m.key as (WAMessage['key'] & Record<string, unknown>) | undefined;
    if (!key) { inLog('ignorada: sem key'); return; }
    if (key.fromMe) { inLog('ignorada: fromMe'); return; }
    if (!this.onInbound) { inLog('ignorada: sem handler'); return; }
    const jid = key.remoteJid ?? '';
    if (!jid || isJidGroup(jid) || isJidBroadcast(jid) || isJidNewsletter(jid)) { inLog(`ignorada: grupo/lista/canal/status (${jidKind(jid)})`); return; }
    if (!m.message) { inLog(`ignorada: sem conteúdo (stub ${m.messageStubType ?? '-'}${m.messageStubParameters?.length ? ` ${String(m.messageStubParameters[0]).slice(0, 60)}` : ''}; jid ${jidKind(jid)}) — provável falha ao decifrar`); return; }
    const msg = normalizeMessageContent(m.message) ?? m.message ?? {};
    const img = msg.imageMessage;
    const doc = msg.documentMessage ?? msg.documentWithCaptionMessage?.message?.documentMessage;
    let media: InboundMedia | undefined;
    // 2.7.0: foto ou PDF (comprovante). Figurinhas, áudio, vídeo e outros arquivos são ignorados.
    if (img) media = { kind: 'image', mime: img.mimetype || 'image/jpeg', size: Number(img.fileLength ?? 0) || 0, download: () => mediaDownloader(m, sock) };
    else if (doc && (doc.mimetype === 'application/pdf' || doc.mimetype?.startsWith('image/'))) {
      media = { kind: 'document', mime: doc.mimetype, size: Number(doc.fileLength ?? 0) || 0, download: () => mediaDownloader(m, sock) };
    }
    const text = (msg.conversation ?? msg.extendedTextMessage?.text ?? (media ? img?.caption ?? doc?.caption : '') ?? '') || '';
    // "SAIR", a permissão (2.6.0) e as respostas dos comprovantes (2.7.0) são curtos: mensagens longas nem são olhadas.
    if (!media && (!text || text.length > MAX_INBOUND_TEXT)) {
      inLog(`ignorada: ${text ? 'texto longo' : `sem foto/PDF nem texto (tipos: ${Object.keys(msg).filter((k) => k !== 'messageContextInfo').slice(0, 4).join(',') || '-'})`}`);
      return;
    }
    const { phone, via } = await resolveSenderPhone(sock, key as Record<string, unknown>);
    if (!phone) {
      inLog(`ignorada: número não resolvido (jid ${jidKind(jid)}; remoteJidAlt ${key.remoteJidAlt ? jidKind(key.remoteJidAlt as string) : 'ausente'}; senderPn ${key.senderPn ? 'presente' : 'ausente'}; participantAlt ${key.participantAlt ? 'presente' : 'ausente'}; lidMapping ${sock.signalRepository?.lidMapping ? 'sem par' : 'indisponível'}; ${media ? media.kind : 'texto'})`);
      return;
    }
    inLog(`recebida: ${media ? media.kind : 'texto'} de ${last4(phone)} (jid ${jidKind(jid)}, número via ${via})`);
    await this.onInbound({ phone, text: media ? text.slice(0, MAX_INBOUND_TEXT) : text, ...(media ? { media } : {}) });
  }

  private async onConnectionUpdate(gen: number, u: Partial<ConnectionState>) {
    if (gen !== this.generation) return;
    if (u.qr) {
      this.qrDataUrl = await QRCode.toDataURL(u.qr, { margin: 1, width: 320, errorCorrectionLevel: 'M' });
      if (this.status !== 'QR_PENDING') { this.status = 'QR_PENDING'; await this.persist({ status: 'QR_PENDING', lastError: null }); }
    }
    if (u.connection === 'open') {
      this.ready = false;
      if (this.readyTimer) clearTimeout(this.readyTimer);
      this.readyTimer = setTimeout(() => { if (gen === this.generation) this.ready = true; }, READY_FALLBACK_MS);
      this.readyTimer.unref?.();
      this.status = 'CONNECTED';
      this.registered = true;
      this.qrDataUrl = null; this.attempts = 0; this.lastError = null; this.pairing = null;
      this.phone = jidToNumber(this.sock?.user?.id) ?? this.phone;
      await this.persist({ status: 'CONNECTED', phone: this.phone, connectedAt: new Date(), lastError: null });
      console.info(`[whatsapp-qr] conectado (${maskPhone(this.phone)})`);
    }
    if (u.receivedPendingNotifications && this.status === 'CONNECTED') this.ready = true;
    if (u.connection === 'close') {
      const err = u.lastDisconnect?.error as (Error & { output?: { statusCode?: number } }) | undefined;
      const code = err?.output?.statusCode;
      this.sock = null;
      this.ready = false;
      if (this.stopped) return;
      if (code === DisconnectReason.loggedOut) return this.handleLoggedOut('Sessão encerrada pelo celular (aparelho desconectado). Conecte de novo.');
      if (code === DisconnectReason.connectionReplaced) {
        this.stopped = true;
        this.status = 'NOT_CONNECTED';
        this.lastError = 'Sessão aberta em outro lugar (outra instância do servidor).';
        this.clearTimers();
        await flushAuthState(SESSION_ID);
        await this.releaseLease();
        return;
      }
      if (code === 405) { cachedVersion = null; console.error('[whatsapp-qr] o WhatsApp recusou a conexão (405) — versão do WhatsApp Web desatualizada?'); }
      if (code === DisconnectReason.restartRequired) { await this.connect(); return; } // normal logo após escanear o QR
      if (this.status === 'QR_PENDING' && code === DisconnectReason.timedOut) {
        this.stopped = true;
        this.status = 'NOT_CONNECTED';
        this.lastError = this.pairing ? 'O código de pareamento expirou sem ser usado. Gere outro código.' : 'O QR Code expirou sem ser lido. Clique em "Conectar por QR Code" de novo.';
        this.qrDataUrl = null; this.pairing = null;
        this.clearTimers();
        await this.releaseLease();
        await this.persist({ status: 'NOT_CONNECTED', lastError: this.lastError });
        return;
      }
      if (code === DisconnectReason.badSession && this.attempts < 3) { this.scheduleRetry(`Sessão instável (código ${code})`); return; }
      if (code === DisconnectReason.badSession || code === DisconnectReason.multideviceMismatch || code === DisconnectReason.forbidden) {
        return this.handleLoggedOut(`Sessão inválida (código ${code}). Conecte de novo.`);
      }
      this.scheduleRetry(`Conexão perdida${code ? ` (código ${code})` : ''}: ${err?.message ?? 'motivo desconhecido'}`);
    }
  }

  private async handleLoggedOut(reason: string) {
    this.stopped = true;
    this.registered = false;
    this.clearTimers();
    this.ready = false;
    this.status = 'NOT_CONNECTED';
    this.qrDataUrl = null; this.phone = null; this.pairing = null;
    this.lastError = reason;
    await clearAuthState(SESSION_ID);
    await this.releaseLease();
    await this.persist({ status: 'NOT_CONNECTED', phone: null, lastError: reason });
    console.warn(`[whatsapp-qr] ${reason}`);
  }

  private scheduleRetry(reason: string) {
    if (this.stopped) return;
    this.attempts++;
    this.lastError = reason;
    const delay = backoffDelay(this.attempts);
    if (!isTest()) console.warn(`[whatsapp-qr] ${reason} (tentativa ${this.attempts}; próxima em ${Math.round(delay / 1000)} s)`);
    this.status = 'CONNECTING';
    void this.persist({ status: 'CONNECTING', lastError: `${reason}. Nova tentativa em ${Math.round(delay / 1000)} s.` });
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (!this.stopped) this.connect().catch((e) => this.scheduleRetry((e as Error).message)); }, delay);
    this.timer.unref?.();
  }

  /** Desconecta. Com logout, remove o aparelho do celular e apaga a sessão salva. */
  async stop(opts: { logout: boolean }) {
    this.stopped = true;
    this.generation++;
    this.clearTimers();
    this.ready = false;
    const sock = this.sock;
    this.sock = null;
    if (opts.logout) {
      try { await sock?.logout?.('Desconectado pelo Minha Caixa Kofre'); } catch { /* já fechada */ }
      try { sock?.end?.(undefined); } catch { /* ignora */ }
      await flushAuthState(SESSION_ID);
      await clearAuthState(SESSION_ID);
      this.registered = false;
      this.phone = null;
    } else {
      try { sock?.end?.(undefined); } catch { /* ignora */ }
      await flushAuthState(SESSION_ID);
    }
    this.status = 'NOT_CONNECTED';
    this.qrDataUrl = null; this.lastError = null; this.pairing = null;
    await this.releaseLease();
    if (opts.logout) await this.persist({ status: 'NOT_CONNECTED', phone: null, connectedAt: null, lastError: null });
  }

  /**
   * Código de pareamento ("Conectar com número de telefone" no celular). Só sem sessão pareada:
   * abre um socket novo, espera o WhatsApp oferecer o pareamento e pede o código de 8 caracteres.
   * O código volta só para quem pediu: nunca vai para log nem auditoria.
   */
  async requestPairingCode(digits: string): Promise<{ code: string; expiresAt: string; phone: string }> {
    if (this.pairingInFlight) throw new PairingError(409, 'Já estou gerando um código. Aguarde alguns segundos.');
    this.pairingInFlight = true;
    try {
      if (this.isConnected()) throw new PairingError(409, 'O WhatsApp já está conectado. Desconecte antes de conectar outro número.');
      if (await hasSavedSession(SESSION_ID)) throw new PairingError(409, 'Já existe uma sessão salva (reconectando). Clique em "Desconectar" antes de conectar por código.');
      this.stopped = false;
      this.attempts = 0;
      this.lastError = null;
      await this.connect();
      const ok = await waitUntil(() => this.stopped || (this.status === 'QR_PENDING' && !!this.sock), pairWaitMs());
      const sock = this.sock;
      if (!ok || this.stopped || !sock || this.status !== 'QR_PENDING') throw new PairingError(504, 'Não consegui falar com o WhatsApp agora. Tente de novo em instantes.');
      if (!sock.requestPairingCode) throw new PairingError(501, 'Esta conexão não suporta código de pareamento. Use o QR Code.');
      const gen = this.generation;
      let raw: string;
      try { raw = await sock.requestPairingCode(digits); } catch (e) {
        throw new PairingError(502, `O WhatsApp recusou o pedido de código: ${(e as Error).message?.slice(0, 120) || 'erro desconhecido'}. Confira o número.`);
      }
      if (gen !== this.generation || this.sock !== sock) throw new PairingError(504, 'A conexão caiu enquanto o código era gerado. Tente de novo.');
      const expiresAt = Date.now() + PAIRING_CODE_TTL_MS;
      this.pairing = { expiresAt, phone: maskPhone(digits) };
      return { code: formatPairingCode(raw), expiresAt: new Date(expiresAt).toISOString(), phone: maskPhone(digits) };
    } finally {
      this.pairingInFlight = false;
    }
  }

  /** Desligamento limpo (SIGTERM do deploy): fecha o socket, grava as chaves pendentes e libera a trava. */
  async shutdown() {
    const had = !!this.sock || !this.stopped;
    this.stopped = true;
    this.generation++;
    this.clearTimers();
    try { this.sock?.end?.(undefined); } catch { /* ignora */ }
    this.sock = null;
    if (!had) return;
    await sleep(isTest() ? 0 : 500);
    await flushAuthState();
    await this.releaseLease();
  }

  /**
   * Número → número com WhatsApp (no Brasil tenta com e sem o 9; contas antigas são registradas sem ele).
   * null = nenhuma variante tem WhatsApp; consulta indisponível = o próprio número.
   */
  private async resolveNumber(sock: QrSocket, digits: string): Promise<string | null> {
    const d = digits.replace(/\D/g, '');
    if (!sock.onWhatsApp) return d;
    const variants = [d];
    if (d.startsWith('55') && d.length === 13 && d[4] === '9') variants.push(d.slice(0, 4) + d.slice(5));
    if (d.startsWith('55') && d.length === 12) variants.push(d.slice(0, 4) + '9' + d.slice(4));
    try {
      const r = (await sock.onWhatsApp(...variants)) ?? [];
      const hit = r.find((x) => x?.exists && x.jid);
      if (hit) return hit.jid.split('@')[0].split(':')[0];
      return r.length ? null : d;
    } catch { return d; }
  }

  /**
   * Envia um texto pela fila com limite (espera aleatória entre mensagens + máximo por hora).
   * Lança NotConnectedError, NoWhatsAppError ou RateLimitError (mensagens em português).
   */
  async sendText(to: string, text: string, priority: Priority = 'normal'): Promise<{ waMessageId: string }> {
    if (!this.canSend()) throw new NotConnectedError();
    return this.limiter.schedule(async () => {
      if (!this.isConnected()) {
        if (this.stopped || !this.registered || sendWaitMs() <= 0) throw new NotConnectedError();
        const ok = await waitUntil(() => this.isConnected() || this.stopped, sendWaitMs(), 200);
        if (!ok || !this.sock) throw new NotConnectedError();
      }
      if (!this.ready && this.readyTimer) await waitUntil(() => this.ready || !this.sock, READY_FALLBACK_MS + 1000);
      const sock = this.sock;
      if (!sock) throw new NotConnectedError();
      const number = await this.resolveNumber(sock, to);
      if (!number) throw new NoWhatsAppError();
      const r = await sock.sendMessage(`${number}@s.whatsapp.net`, { text });
      const id = r?.key?.id;
      if (!id) throw new Error('O WhatsApp não confirmou o envio da mensagem');
      rememberSent(id, r?.message);
      return { waMessageId: id };
    }, priority);
  }

  // ---------- Somente testes ----------
  setSocketFactoryForTests(f: SocketFactory | null) { socketFactory = f ?? defaultFactory; }
  setMediaDownloaderForTests(f: MediaDownloader | null) { mediaDownloader = f ?? defaultDownloader; }
  attachForTests(sock: QrSocket | null, phone = '5511900000000') {
    this.clearTimers();
    this.sock = sock;
    this.status = sock ? 'CONNECTED' : 'NOT_CONNECTED';
    this.stopped = !sock;
    this.registered = !!sock;
    this.ready = true;
    this.phone = sock ? phone : null;
  }
  /** Simula uma mensagem recebida (como o evento messages.upsert do Baileys). */
  async incomingForTests(m: WAMessage) { if (this.sock) await this.handleIncoming(this.sock, m); }
  resetForTests() {
    this.clearTimers();
    this.generation++;
    this.sock = null; this.status = 'NOT_CONNECTED'; this.stopped = true; this.registered = false; this.phone = null;
    this.qrDataUrl = null; this.pairing = null; this.lastError = null; this.ready = false;
    this.settings = { useForAlerts: true, maxPerHour: 60 };
    this.limiter.resetForTests();
  }
}

export class PairingError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export const qrManager = new QrManager();
