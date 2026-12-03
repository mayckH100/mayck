import './env.js';
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { prisma } from '../db.js';
import { signup, type Client } from './helpers.js';
import { FakeSock } from './fakeSock.js';
import { qrManager } from '../whatsapp/manager.js';
import { OPTIN_ALPHABET, OPTIN_HELP_REPLY, OPTIN_SUCCESS_REPLY, optInMessage, parseOptInMessage, resetOptInForTests } from '../whatsapp/optin.js';
import { OPT_OUT_REPLY } from '../whatsapp/optout.js';
import { deliver, type PendingAlert } from '../alertas/service.js';

const app = createApp({ staticDir: null });
let m: Client;
const KOFRE = '5511988887777';
const incoming = (phone: string, text: string) =>
  qrManager.incomingForTests({ key: { remoteJid: `${phone}@s.whatsapp.net`, fromMe: false, id: `IN${Math.random()}` }, message: { conversation: text } } as any);
const connect = () => { const sock = new FakeSock(); qrManager.attachForTests(sock, KOFRE); return sock; };
const alerta: PendingAlert = { type: 'VENCE_HOJE', refId: 'x', day: '2026-12-03', subject: 's', title: 'Conta vencendo hoje', lines: ['Teste'], template: { name: 'x', params: [] } };

beforeAll(async () => { m = (await signup(app, { email: 'maycksilvacf@gmail.com', name: 'Mayck' })).c; });
afterEach(() => { qrManager.resetForTests(); resetOptInForTests(); });

describe('2.6.0 — permissão pelo WhatsApp', () => {
  it('permitir: 409 sem WhatsApp do Kofre; com ele devolve código, link wa.me com a mensagem e validade de 30 min', async () => {
    const u = await signup(app);
    expect((await u.c.post('/api/alertas/whatsapp/permitir')).status).toBe(409);
    expect([401, 403]).toContain((await request(app).post('/api/alertas/whatsapp/permitir')).status);
    connect();
    const r = await u.c.post('/api/alertas/whatsapp/permitir');
    expect(r.status).toBe(200);
    expect(r.body.code).toMatch(/^[A-Z0-9]{6}$/);
    expect(r.body.code).toMatch(/\d/);
    for (const c of r.body.code) expect(OPTIN_ALPHABET).toContain(c);
    expect(r.body.link).toBe(`https://wa.me/${KOFRE}?text=${encodeURIComponent(`Quero receber os avisos do Kofre. Código: ${r.body.code}`)}`);
    const ttl = Date.parse(r.body.expiresAt) - Date.now();
    expect(ttl).toBeGreaterThan(29 * 60_000);
    expect(ttl).toBeLessThanOrEqual(30 * 60_000);
    // Pedir de novo invalida o anterior.
    const r2 = await u.c.post('/api/alertas/whatsapp/permitir');
    expect(await prisma.waOptInToken.count({ where: { userId: u.me.user.id } })).toBe(1);
    expect(r2.body.code).not.toBe(r.body.code);
    const v = await u.c.get('/api/alertas');
    expect(v.body.whatsapp.permitAvailable).toBe(true);
  });

  it('mensagem com código válido liga o número à conta, responde uma vez e os alertas passam a sair', async () => {
    const u = await signup(app);
    const sock = connect();
    const { code } = (await u.c.post('/api/alertas/whatsapp/permitir')).body;
    const sender = '5521977665544';
    await incoming(sender, optInMessage(code));
    const s = await prisma.alertSettings.findUniqueOrThrow({ where: { userId: u.me.user.id } });
    expect(s.waPhone).toBe(sender);
    expect(s.waVerifiedAt).not.toBeNull();
    expect(s.waOptInAt).not.toBeNull();
    expect(s.channelWhatsapp).toBe(true);
    expect(sock.sent.length).toBe(1);
    expect(sock.sent[0]).toEqual({ jid: `${sender}@s.whatsapp.net`, text: OPTIN_SUCCESS_REPLY });
    expect((await prisma.waOptInToken.findUniqueOrThrow({ where: { code } })).usedAt).not.toBeNull();
    // Mandou de novo: nada respondido.
    await incoming(sender, optInMessage(code));
    expect(sock.sent.length).toBe(1);
    // A tela mostra conectado; o convite some.
    const v = await u.c.get('/api/alertas');
    expect(v.body.whatsapp.connected).toBe(true);
    expect((await u.c.get('/api/alertas/whatsapp/convite')).body.eligible).toBe(false);
    // Alerta sai para o número ligado.
    const user = await prisma.user.findUniqueOrThrow({ where: { id: u.me.user.id } });
    expect(await deliver(user, s, { ...alerta, refId: 'opt-1' })).toBe('enviado');
    expect(sock.sent.at(-1)!.jid).toBe(`${sender}@s.whatsapp.net`);
    expect(await prisma.auditLog.count({ where: { action: 'whatsapp.optin', userId: u.me.user.id } })).toBe(1);
  });

  it('o código vem antes do SAIR e desfaz um SAIR antigo; SAIR depois continua funcionando', async () => {
    const u = await signup(app);
    const sock = connect();
    const sender = '5531988112233';
    await prisma.waOptOut.create({ data: { phone: sender, userId: u.me.user.id } });
    const { code } = (await u.c.post('/api/alertas/whatsapp/permitir')).body;
    await incoming(sender, `  quero receber os avisos do kofre. codigo: ${code.toLowerCase()} `);
    expect(await prisma.waOptOut.count({ where: { phone: sender } })).toBe(0);
    expect(sock.sent.at(-1)!.text).toBe(OPTIN_SUCCESS_REPLY);
    await incoming(sender, 'SAIR');
    expect(sock.sent.at(-1)!.text).toBe(OPT_OUT_REPLY);
    const s = await prisma.alertSettings.findUniqueOrThrow({ where: { userId: u.me.user.id } });
    expect(s.channelWhatsapp).toBe(false);
    expect(s.waOptInAt).toBeNull();
  });

  it('código inválido ou expirado: uma mensagem de ajuda por remetente (limitada), nada ligado', async () => {
    const u = await signup(app);
    const sock = connect();
    const { code } = (await u.c.post('/api/alertas/whatsapp/permitir')).body;
    await prisma.waOptInToken.update({ where: { code }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const sender = '5511955554444';
    await incoming(sender, optInMessage(code));
    expect(sock.sent.length).toBe(1);
    expect(sock.sent[0].text).toBe(OPTIN_HELP_REPLY);
    await incoming(sender, optInMessage('ZZZZ22'));
    await incoming(sender, 'Quero receber os avisos do Kofre.');
    expect(sock.sent.length).toBe(1); // limitado por remetente
    await incoming('5511955553333', optInMessage('ZZZZ22'));
    expect(sock.sent.length).toBe(2); // outro remetente recebe a ajuda
    const s = await prisma.alertSettings.findUniqueOrThrow({ where: { userId: u.me.user.id } });
    expect(s.waPhone).toBeNull();
    // Conversa comum do dono: nada.
    await incoming('5511955552222', 'oi, tudo bem? te mando o código depois');
    await incoming('5511955552222', 'avisos');
    expect(sock.sent.length).toBe(2);
  });

  it('código usado por outro número não liga de novo (ajuda)', async () => {
    const u = await signup(app);
    const sock = connect();
    const { code } = (await u.c.post('/api/alertas/whatsapp/permitir')).body;
    await incoming('5511944441111', optInMessage(code));
    await incoming('5511944442222', optInMessage(code));
    expect(sock.sent.map((x) => x.text)).toEqual([OPTIN_SUCCESS_REPLY, OPTIN_HELP_REPLY]);
    expect((await prisma.alertSettings.findUniqueOrThrow({ where: { userId: u.me.user.id } })).waPhone).toBe('5511944441111');
  });

  it('mensagens longas (> 120) não são lidas; até 120 são', async () => {
    const u = await signup(app);
    const sock = connect();
    const { code } = (await u.c.post('/api/alertas/whatsapp/permitir')).body;
    await incoming('5511933331111', optInMessage(code) + ' '.repeat(10) + 'x'.repeat(120));
    expect(sock.sent.length).toBe(0);
    const msg = optInMessage(code);
    expect(msg.length).toBeLessThanOrEqual(120);
    await incoming('5511933331111', msg);
    expect(sock.sent.length).toBe(1);
  });

  it('convite: elegível só com WhatsApp do Kofre, sem permissão, sem "Agora não" recente e sem SAIR', async () => {
    const u = await signup(app);
    expect((await u.c.get('/api/alertas/whatsapp/convite')).body.eligible).toBe(false); // Kofre sem WhatsApp
    connect();
    expect((await u.c.get('/api/alertas/whatsapp/convite')).body.eligible).toBe(true);
    expect((await u.c.post('/api/alertas/whatsapp/convite/dispensar')).status).toBe(200);
    expect((await u.c.get('/api/alertas/whatsapp/convite')).body.eligible).toBe(false);
    await prisma.alertSettings.update({ where: { userId: u.me.user.id }, data: { waPromptDismissedAt: new Date(Date.now() - 8 * 86400_000) } });
    expect((await u.c.get('/api/alertas/whatsapp/convite')).body.eligible).toBe(true);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: u.me.user.id } });
    await prisma.waOptOut.create({ data: { phone: user.celular!, userId: user.id } });
    expect((await u.c.get('/api/alertas/whatsapp/convite')).body.eligible).toBe(false);
    expect((await request(app).get('/api/alertas/whatsapp/convite')).status).toBe(401);
  });

  it('o fluxo antigo (código por WhatsApp + usar celular do cadastro) continua funcionando', async () => {
    const u = await signup(app);
    connect();
    expect((await u.c.post('/api/alertas/whatsapp/usar-cadastro', { optIn: true })).status).toBe(200);
    expect((await u.c.get('/api/alertas')).body.whatsapp.connected).toBe(true);
  });

  it('Master vê quantos clientes deram permissão', async () => {
    connect();
    const total = await prisma.alertSettings.count({ where: { waPhone: { not: null }, waVerifiedAt: { not: null }, waOptInAt: { not: null } } });
    const r = await m.get('/api/master/whatsapp');
    expect(r.status).toBe(200);
    expect(r.body.optedInClients).toBe(total);
    expect(total).toBeGreaterThan(0);
  });

  it('leitura da mensagem', () => {
    expect(parseOptInMessage('Quero receber os avisos do Kofre. Código: AB2C3D')).toEqual({ code: 'AB2C3D' });
    expect(parseOptInMessage('codigo ab2c3d')).toEqual({ code: 'AB2C3D' });
    expect(parseOptInMessage('AB2C3D')).toEqual({ code: 'AB2C3D' });
    expect(parseOptInMessage('Quero receber os avisos do Kofre.')).toEqual({ code: null });
    expect(parseOptInMessage('AVISOS')).toBeNull();
    expect(parseOptInMessage('SAIR')).toBeNull();
    expect(parseOptInMessage('te mando o código depois')).toBeNull();
    expect(parseOptInMessage('bom dia')).toBeNull();
  });
});
