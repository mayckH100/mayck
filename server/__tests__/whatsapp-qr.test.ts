import './env.js';
import { EventEmitter } from 'node:events';
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { prisma } from '../db.js';
import { Client, lastCode, signup } from './helpers.js';
import { decryptText, deriveKey, encryptText } from '../lib/crypto.js';
import { openValue, sealValue, useDbAuthState, hasSavedSession } from '../whatsapp/authState.js';
import { RateLimitError, SendLimiter } from '../whatsapp/limiter.js';
import { jidToNumber, normalizePairingPhone, qrManager, SESSION_ID, type QrSocket } from '../whatsapp/manager.js';
import { isStopWord, OPT_OUT_FOOTER, OPT_OUT_REPLY, phoneVariants } from '../whatsapp/optout.js';
import { phoneOutbox, phoneProvider, selectPhoneProvider, sendPhoneCode } from '../lib/phone.js';
import { alertText, deliver, type PendingAlert } from '../alertas/service.js';

/** Socket do Baileys simulado: nada sai para a rede. */
class FakeSock extends EventEmitter implements QrSocket {
  ev = this as unknown as QrSocket['ev'];
  sent: { jid: string; text: string }[] = [];
  user = { id: '5511988887777:3@s.whatsapp.net' };
  loggedOut = false;
  ended = false;
  pairedWith: string | null = null;
  constructor(opts: { autoQr?: boolean } = {}) {
    super();
    if (opts.autoQr) setTimeout(() => this.emit('connection.update', { qr: '2@fake-qr-content' }), 10);
  }
  async sendMessage(jid: string, content: any) {
    this.sent.push({ jid, text: content.text });
    return { key: { id: `MSG${this.sent.length}` }, message: { conversation: content.text } };
  }
  async logout() { this.loggedOut = true; }
  end() { this.ended = true; }
  async requestPairingCode(phone: string) { this.pairedWith = phone; return 'abcd1234'; }
  /** Números terminados em 0000 "não têm WhatsApp". */
  async onWhatsApp(...phones: string[]) { return phones.map((p) => ({ jid: `${p}@s.whatsapp.net`, exists: !p.endsWith('0000') })); }
}

const app = createApp({ staticDir: null });
let m: Client;
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const digitsOf = (celular: string) => '55' + celular.replace(/\D/g, '');
const incoming = (phone: string, text: string, extra: Record<string, unknown> = {}) =>
  qrManager.incomingForTests({ key: { remoteJid: `${phone}@s.whatsapp.net`, fromMe: false, id: `IN${Math.random()}`, ...extra }, message: { conversation: text } } as any);

beforeAll(async () => {
  m = (await signup(app, { email: 'maycksilvacf@gmail.com', name: 'Mayck' })).c;
});
afterEach(async () => {
  qrManager.resetForTests();
  qrManager.setSocketFactoryForTests(null);
  await prisma.waSession.deleteMany({});
});

describe('Cifra da sessão (chave derivada do SESSION_SECRET)', () => {
  it('ida e volta, formato v1 e falha com outra chave ou dado adulterado', () => {
    const k = deriveKey('whatsapp-session');
    const enc = encryptText('segredo do signal 🔐', k);
    expect(enc.startsWith('v1:')).toBe(true);
    expect(enc).not.toContain('segredo');
    expect(decryptText(enc, k)).toBe('segredo do signal 🔐');
    expect(encryptText('x', k)).not.toBe(encryptText('x', k)); // IV aleatório
    expect(() => decryptText(enc, deriveKey('outro-uso'))).toThrow();
    expect(() => decryptText(enc, deriveKey('whatsapp-session', 'outro-segredo'))).toThrow();
    const parts = enc.split(':');
    const bad = [parts[0], parts[1], parts[2], Buffer.from('adulterado').toString('base64')].join(':');
    expect(() => decryptText(bad, k)).toThrow();
    expect(deriveKey('a').length).toBe(32);
  });

  it('valores do Baileys com Buffer sobrevivem à cifra (BufferJSON)', () => {
    const v = { noiseKey: { public: Buffer.from([1, 2, 3]), private: Buffer.from([250, 251]) }, n: 7 };
    const back = openValue(sealValue(v));
    expect(Buffer.isBuffer(back.noiseKey.public)).toBe(true);
    expect([...back.noiseKey.public]).toEqual([1, 2, 3]);
    expect([...back.noiseKey.private]).toEqual([250, 251]);
    expect(back.n).toBe(7);
  });

  it('estado de autenticação gravado cifrado no banco e lido de volta (chaves e credenciais)', async () => {
    const sid = 'teste-auth';
    const { state, saveCreds } = await useDbAuthState(sid);
    await state.keys.set({ 'pre-key': { '1': { public: Buffer.from([9, 9]), private: Buffer.from([8]) } } } as any);
    const got = await state.keys.get('pre-key', ['1', '2']);
    expect([...(got['1'] as any).public]).toEqual([9, 9]);
    expect(got['2']).toBeUndefined();
    state.creds.me = { id: '5511988887777:1@s.whatsapp.net' } as any;
    await saveCreds();
    const rows = await prisma.waAuthState.findMany({ where: { sessionId: sid } });
    expect(rows.length).toBe(2);
    for (const r of rows) { expect(r.dataEnc.startsWith('v1:')).toBe(true); expect(r.dataEnc).not.toContain('5511988887777'); }
    expect(await hasSavedSession(sid)).toBe(true);
    const again = await useDbAuthState(sid);
    expect(again.state.creds.me?.id).toBe('5511988887777:1@s.whatsapp.net');
    await state.keys.set({ 'pre-key': { '1': null } } as any);
    expect((await state.keys.get('pre-key', ['1']))['1']).toBeUndefined();
  });
});

describe('Fila com limite (anti-bloqueio)', () => {
  const make = (max = 3) => {
    let t = 1_000_000;
    const sleeps: number[] = [];
    const rnd = [0, 1, 0.5, 0.25];
    let i = 0;
    const lim = new SendLimiter({
      minDelayMs: () => 3000, maxDelayMs: () => 8000, maxPerHour: () => max,
      now: () => t, sleep: async (ms) => { sleeps.push(ms); t += ms; }, random: () => rnd[i++ % rnd.length],
    });
    return { lim, sleeps, advance: (ms: number) => { t += ms; } };
  };

  it('primeira sai na hora; depois espera aleatória entre 3 e 8 s', async () => {
    const { lim, sleeps } = make(10);
    const order: number[] = [];
    await Promise.all([1, 2, 3, 4].map((n) => lim.schedule(async () => { order.push(n); })));
    expect(order).toEqual([1, 2, 3, 4]);
    expect(sleeps).toEqual([3000, 8000, 5500]);
    for (const s of sleeps) { expect(s).toBeGreaterThanOrEqual(3000); expect(s).toBeLessThanOrEqual(8000); }
    const real = new SendLimiter({ minDelayMs: () => 3000, maxDelayMs: () => 8000, maxPerHour: () => 60 });
    for (let k = 0; k < 200; k++) { const d = real.nextDelay(); expect(d).toBeGreaterThanOrEqual(3000); expect(d).toBeLessThanOrEqual(8000); }
  });

  it('máximo por hora: recusa na hora quando passa e libera depois de 1 h', async () => {
    const { lim, advance } = make(2);
    await lim.schedule(async () => 1);
    await lim.schedule(async () => 2);
    await expect(lim.schedule(async () => 3)).rejects.toBeInstanceOf(RateLimitError);
    expect(lim.stats()).toMatchObject({ sentLastHour: 2, maxPerHour: 2 });
    expect(lim.hasBudget()).toBe(false);
    advance(3600_000 + 1);
    expect(await lim.schedule(async () => 'ok')).toBe('ok');
  });

  it('códigos (prioridade alta) passam na frente dos alertas; erro de um envio não trava a fila', async () => {
    const { lim } = make(10);
    const order: string[] = [];
    const a = lim.schedule(async () => { order.push('alerta1'); });
    const b = lim.schedule(async () => { order.push('alerta2'); throw new Error('falhou'); });
    const c = lim.schedule(async () => { order.push('codigo'); }, 'alta');
    await Promise.allSettled([a, b, c]);
    await expect(b).rejects.toThrow('falhou');
    expect(order).toEqual(['alerta1', 'codigo', 'alerta2']);
  });
});

describe('Escolha do provedor (código do celular e alertas)', () => {
  it('regras puras', () => {
    const base = { envValue: 'off', prod: true, test: false, cloudConfigured: false, qrUsable: false };
    expect(selectPhoneProvider(base)).toBe('off');
    expect(selectPhoneProvider({ ...base, qrUsable: true })).toBe('qr'); // conectado: usa mesmo com off
    expect(selectPhoneProvider({ ...base, envValue: '', qrUsable: true })).toBe('qr');
    expect(selectPhoneProvider({ ...base, envValue: 'whatsapp', qrUsable: true, cloudConfigured: true })).toBe('qr');
    expect(selectPhoneProvider({ ...base, envValue: 'whatsapp' })).toBe('off');
    expect(selectPhoneProvider({ ...base, envValue: 'whatsapp', cloudConfigured: true })).toBe('whatsapp');
    expect(selectPhoneProvider({ ...base, envValue: 'qr' })).toBe('off'); // pedido "qr" mas desconectado
    expect(selectPhoneProvider({ ...base, envValue: 'twilio', qrUsable: true })).toBe('twilio');
    expect(selectPhoneProvider({ ...base, envValue: 'console', qrUsable: true })).toBe('console');
    expect(selectPhoneProvider({ ...base, envValue: '', prod: false })).toBe('console');
  });

  it('QR conectado + chave ligada → "qr" (mesmo com PHONE_VERIFY_PROVIDER=off); desligado ou desconectado → plano B', async () => {
    const prev = process.env.PHONE_VERIFY_PROVIDER;
    process.env.PHONE_VERIFY_PROVIDER = 'off';
    try {
      expect(phoneProvider()).toBe('off');
      const sock = new FakeSock();
      qrManager.attachForTests(sock);
      expect(phoneProvider()).toBe('qr');
      expect(await sendPhoneCode('5511977776666', '123456')).toBe(true);
      expect(sock.sent.at(-1)!.jid).toBe('5511977776666@s.whatsapp.net');
      expect(sock.sent.at(-1)!.text).toContain('*123456*');
      expect(sock.sent.at(-1)!.text).toContain(OPT_OUT_FOOTER);
      expect(phoneOutbox.find((x) => x.code === '123456')).toBeUndefined(); // saiu de verdade pelo socket simulado
      // sem WhatsApp no número: devolve false (sem lançar)
      expect(await sendPhoneCode('5511977770000', '654321')).toBe(false);
      await qrManager.updateSettings({ useForAlerts: false });
      expect(phoneProvider()).toBe('off');
      await qrManager.updateSettings({ useForAlerts: true });
      qrManager.attachForTests(null);
      expect(phoneProvider()).toBe('off');
      expect(await sendPhoneCode('5511977776666', '111111')).toBe(true); // nos testes "off" só vai para a caixa em memória
      expect(phoneOutbox.at(-1)).toMatchObject({ code: '111111', provider: 'off' });
    } finally { process.env.PHONE_VERIFY_PROVIDER = prev; }
  });

  it('cadastro: número sem WhatsApp não trava — a conta é criada sem confirmar o celular', async () => {
    const sock = new FakeSock();
    qrManager.attachForTests(sock);
    const email = `semzap-${Date.now()}@exemplo.com`;
    const celular = `(11) 9${String(Date.now()).slice(-4)}0000`;
    const c = new Client(app);
    const r1 = await c.post('/api/auth/register', { name: 'Sem Zap', email, password: 'senha-forte-123', celular });
    expect(r1.status).toBe(202);
    const r2 = await c.post('/api/auth/register/confirm', { signupToken: r1.body.signupToken, code: lastCode(email) });
    expect(r2.status).toBe(201);
    expect(r2.body.user.phoneVerified).toBe(false);
  });

  it('cadastro com WhatsApp por QR: código chega pelo socket e confirma o celular', async () => {
    const prev = process.env.PHONE_VERIFY_PROVIDER;
    process.env.PHONE_VERIFY_PROVIDER = 'off';
    const sock = new FakeSock();
    qrManager.attachForTests(sock);
    try {
      const email = `comzap-${Date.now()}@exemplo.com`;
      const celular = `(11) 9${String(Date.now()).slice(-4)}4321`;
      const c = new Client(app);
      const r1 = await c.post('/api/auth/register', { name: 'Com Zap', email, password: 'senha-forte-123', celular });
      const r2 = await c.post('/api/auth/register/confirm', { signupToken: r1.body.signupToken, code: lastCode(email) });
      expect(r2.status).toBe(202);
      expect(r2.body.channel).toBe('WhatsApp');
      const code = /\*(\d{6})\*/.exec(sock.sent.at(-1)!.text)![1];
      const r3 = await c.post('/api/auth/register/phone/confirm', { signupToken: r1.body.signupToken, code });
      expect(r3.status).toBe(201);
      expect(r3.body.user.phoneVerified).toBe(true);
    } finally { process.env.PHONE_VERIFY_PROVIDER = prev; }
  });
});

describe('Alertas pelo WhatsApp por QR e SAIR', () => {
  const alerta: PendingAlert = {
    type: 'VENCE_HOJE', refId: 'parc-1', day: '2026-12-02', subject: 'Vence hoje', title: 'Conta vencendo hoje',
    lines: ['A conta <strong>Luz &amp; gás</strong> de <strong>R$ 120,00</strong> vence <strong>hoje</strong>.'], template: { name: 'x', params: [] },
  };

  it('texto do alerta: sem HTML, negrito do WhatsApp e rodapé do SAIR', () => {
    const t = alertText(alerta);
    expect(t).toContain('*Minha Caixa Kofre* · Conta vencendo hoje');
    expect(t).toContain('A conta *Luz & gás* de *R$ 120,00* vence *hoje*.');
    expect(t).not.toMatch(/<[^>]+>/);
    expect(t.trim().endsWith(`_${OPT_OUT_FOOTER}_`)).toBe(true);
  });

  it('só envia a quem confirmou + aceitou; SAIR desliga, responde uma vez e bloqueia os próximos', async () => {
    const u = await signup(app);
    const phone = digitsOf(u.celular);
    const sock = new FakeSock();
    qrManager.attachForTests(sock);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: u.me.user.id } });

    // Sem opt-in: nada pelo WhatsApp.
    await u.c.get('/api/alertas');
    let s = await prisma.alertSettings.findUniqueOrThrow({ where: { userId: user.id } });
    await deliver(user, s, { ...alerta, refId: 'a0' });
    expect(sock.sent.length).toBe(0);

    // Opt-in com o celular confirmado no cadastro.
    expect((await u.c.post('/api/alertas/whatsapp/usar-cadastro', { optIn: true })).status).toBe(200);
    s = await prisma.alertSettings.findUniqueOrThrow({ where: { userId: user.id } });
    expect(await deliver(user, s, { ...alerta, refId: 'a1' })).toBe('enviado');
    expect(sock.sent.at(-1)!.jid).toBe(`${phone}@s.whatsapp.net`);
    expect(sock.sent.at(-1)!.text).toContain('Responda SAIR para não receber mais');
    const log = await prisma.alertLog.findFirstOrThrow({ where: { userId: user.id, refId: 'a1' } });
    expect(log.channels).toContain('whatsapp');

    // Conversa comum não é tratada; "SAIR" (com acento/minúsculas/pontuação) é.
    await incoming(phone, 'vou sair mais tarde');
    expect(await prisma.waOptOut.count({ where: { phone } })).toBe(0);
    const before = sock.sent.length;
    await incoming(phone, ' Sair! ');
    expect(await prisma.waOptOut.count({ where: { phone } })).toBe(1);
    s = await prisma.alertSettings.findUniqueOrThrow({ where: { userId: user.id } });
    expect(s.channelWhatsapp).toBe(false);
    expect(s.waOptInAt).toBeNull();
    expect(sock.sent.length).toBe(before + 1);
    expect(sock.sent.at(-1)!.text).toBe(OPT_OUT_REPLY);
    // SAIR repetido: não responde de novo.
    await incoming(phone, 'SAIR');
    expect(sock.sent.length).toBe(before + 1);
    // Mesmo que alguém religue o canal à força, quem saiu não recebe.
    await prisma.alertSettings.update({ where: { userId: user.id }, data: { channelWhatsapp: true, waOptInAt: new Date() } });
    s = await prisma.alertSettings.findUniqueOrThrow({ where: { userId: user.id } });
    await deliver(user, s, { ...alerta, refId: 'a2' });
    expect(sock.sent.length).toBe(before + 1);
    // Reconectar nos Alertas = aceitar de novo.
    expect((await u.c.post('/api/alertas/whatsapp/usar-cadastro', { optIn: true })).status).toBe(200);
    expect(await prisma.waOptOut.count({ where: { phone } })).toBe(0);
    const audits = await prisma.auditLog.count({ where: { action: 'whatsapp.optout', userId: user.id } });
    expect(audits).toBeGreaterThanOrEqual(1);
  });

  it('SAIR de quem não é cliente (contato pessoal do dono) é ignorado: nada gravado, nada respondido', async () => {
    const sock = new FakeSock();
    qrManager.attachForTests(sock);
    expect(await prisma.user.count({ where: { celular: '5521991112222' } })).toBe(0);
    await incoming('5521991112222', 'SAIR');
    expect(sock.sent.length).toBe(0);
    expect(await prisma.waOptOut.count()).toBe(0);
    // grupos e mensagens próprias também não
    await qrManager.incomingForTests({ key: { remoteJid: '1203630@g.us', fromMe: false, id: 'g' }, message: { conversation: 'SAIR' } } as any);
    await incoming('5521991112222', 'SAIR', { fromMe: true });
    expect(sock.sent.length).toBe(0);
  });

  it('palavras e números', () => {
    for (const w of ['SAIR', 'sair', ' Sair. ', 'PARAR', 'stop', 'SAÍR']) expect(isStopWord(w), w).toBe(true);
    for (const w of ['vou sair', 'sairia', 'oi', '']) expect(isStopWord(w), w).toBe(false);
    expect(phoneVariants('5511912345678')).toEqual(expect.arrayContaining(['5511912345678', '551112345678']));
    expect(phoneVariants('551112345678')).toEqual(expect.arrayContaining(['5511912345678', '551112345678']));
    expect(jidToNumber('5511912345678:12@s.whatsapp.net')).toBe('5511912345678');
    expect(jidToNumber('123456789@lid')).toBeNull();
    expect(normalizePairingPhone('+55 (11) 91234-5678')).toEqual({ ok: true, digits: '5511912345678' });
    expect(normalizePairingPhone('011 91234-5678').ok).toBe(false);
  });
});

describe('Painel Master → WhatsApp', () => {
  it('só Master (401 sem login, 403 cliente)', async () => {
    const u = await signup(app);
    for (const url of ['/api/master/whatsapp']) {
      expect((await request(app).get(url)).status).toBe(401);
      expect((await u.c.get(url)).status).toBe(403);
    }
    for (const url of ['/api/master/whatsapp/conectar-qr', '/api/master/whatsapp/conectar-codigo', '/api/master/whatsapp/desconectar', '/api/master/whatsapp/teste']) {
      expect((await u.c.post(url, { phone: '5511912345678' })).status, url).toBe(403);
    }
    expect((await u.c.put('/api/master/whatsapp/config', { useForAlerts: false })).status).toBe(403);
  });

  it('QR Code → conectado (sessão cifrada no banco) → teste → desconectar apaga a sessão', async () => {
    let sock: FakeSock | null = null;
    qrManager.setSocketFactoryForTests(() => (sock = new FakeSock()));
    let r = await m.get('/api/master/whatsapp');
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('NOT_CONNECTED');
    r = await m.post('/api/master/whatsapp/conectar-qr');
    expect(r.status).toBe(200);
    expect(sock).not.toBeNull();
    sock!.emit('connection.update', { qr: '2@qr-de-teste' });
    await tick();
    r = await m.get('/api/master/whatsapp');
    expect(r.body.status).toBe('QR_PENDING');
    expect(r.body.qr).toMatch(/^data:image\/png;base64,/);
    // Leu o QR: credenciais salvas e conexão aberta.
    sock!.emit('creds.update', {});
    sock!.emit('connection.update', { connection: 'open' });
    sock!.emit('connection.update', { receivedPendingNotifications: true });
    await tick();
    r = await m.get('/api/master/whatsapp');
    expect(r.body.status).toBe('CONNECTED');
    expect(r.body.phone).toBe('+5511988887777');
    expect(r.body.qr).toBeNull();
    const rows = await prisma.waAuthState.findMany({ where: { sessionId: SESSION_ID } });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((x) => x.dataEnc.startsWith('v1:'))).toBe(true);
    expect((await prisma.waSession.findUniqueOrThrow({ where: { id: SESSION_ID } })).phone).toBe('5511988887777');

    // Mensagem de teste
    expect((await m.post('/api/master/whatsapp/teste', { phone: '123' })).status).toBe(400);
    r = await m.post('/api/master/whatsapp/teste', { phone: '+55 11 97777-6666', text: 'Olá' });
    expect(r.status).toBe(200);
    expect(sock!.sent.at(-1)).toEqual({ jid: '5511977776666@s.whatsapp.net', text: `Olá\n\n_${OPT_OUT_FOOTER}_` });
    expect((await m.post('/api/master/whatsapp/teste', { phone: '5511977770000' })).status).toBe(400); // sem WhatsApp

    // Configurações
    r = await m.put('/api/master/whatsapp/config', { useForAlerts: false, maxPerHour: 30 });
    expect(r.status).toBe(200);
    expect(r.body.settings).toEqual({ useForAlerts: false, maxPerHour: 30 });
    expect(r.body.usable).toBe(false);
    expect((await m.put('/api/master/whatsapp/config', { maxPerHour: 0 })).status).toBe(400);
    await m.put('/api/master/whatsapp/config', { useForAlerts: true, maxPerHour: 60 });

    // Desconectar: logout no celular e sessão apagada
    r = await m.post('/api/master/whatsapp/desconectar');
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('NOT_CONNECTED');
    expect(sock!.loggedOut).toBe(true);
    expect(await prisma.waAuthState.count({ where: { sessionId: SESSION_ID } })).toBe(0);
    expect((await m.post('/api/master/whatsapp/teste', { phone: '5511977776666' })).status).toBe(409);
    const acts = (await prisma.auditLog.findMany({ where: { action: { startsWith: 'master.whatsapp.' } } })).map((a) => a.action);
    expect(acts).toEqual(expect.arrayContaining(['master.whatsapp.connect', 'master.whatsapp.test', 'master.whatsapp.config', 'master.whatsapp.disconnect']));
  });

  it('código de pareamento: valida o número, devolve ABCD-1234 e nunca grava o código na auditoria', async () => {
    let sock: FakeSock | null = null;
    qrManager.setSocketFactoryForTests(() => (sock = new FakeSock({ autoQr: true })));
    expect((await m.post('/api/master/whatsapp/conectar-codigo', { phone: '12' })).status).toBe(400);
    const r = await m.post('/api/master/whatsapp/conectar-codigo', { phone: '+55 11 98888-7777' });
    expect(r.status).toBe(200);
    expect(r.body.pairingCode).toBe('ABCD-1234');
    expect(sock!.pairedWith).toBe('5511988887777');
    expect(r.body.pairing.phone).toBe('+55 11 *****-7777');
    const a = await prisma.auditLog.findFirstOrThrow({ where: { action: 'master.whatsapp.connect' }, orderBy: { createdAt: 'desc' } });
    expect(a.meta).not.toContain('ABCD');
    expect(a.meta).toContain('codigo');
    await m.post('/api/master/whatsapp/desconectar');
  });

  it('reinício do servidor: sessão salva é restaurada (init reconecta sozinho)', async () => {
    const sid = SESSION_ID;
    const { state, saveCreds } = await useDbAuthState(sid);
    state.creds.me = { id: '5511988887777:2@s.whatsapp.net' } as any;
    await saveCreds();
    let created = 0;
    qrManager.setSocketFactoryForTests(() => { created++; return new FakeSock(); });
    expect(await qrManager.init()).toBe(true);
    expect(created).toBe(1);
    expect(qrManager.info().reconnecting).toBe(true);
    expect(qrManager.usable()).toBe(true); // reconectando: códigos/alertas esperam a conexão voltar
    await qrManager.stop({ logout: true });
    expect(await hasSavedSession(sid)).toBe(false);
  });
});
