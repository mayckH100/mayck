import './env.js';
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { prisma } from '../db.js';
import { outbox } from '../lib/mailer.js';
import { hmacSha256Hex } from '../lib/crypto.js';
import { effectiveStatus, addMonth } from '../billing/service.js';
import { buildManifest, parseReference, verifySignature } from '../billing/mercadopago.js';
import { tickRenewalReminders } from '../billing/reminders.js';
import { mockMp, signup } from './helpers.js';

const app = createApp({ staticDir: null });
const DAY = 86400_000;
let mp: ReturnType<typeof mockMp>;

beforeEach(() => {
  process.env.MP_ACCESS_TOKEN = 'TEST-token-falso';
  delete process.env.MP_WEBHOOK_SECRET;
  mp = mockMp();
});

const hook = (id: string, headers: Record<string, string> = {}) =>
  request(app).post(`/api/billing/mp/webhook?data.id=${id}&type=payment`).set('Content-Type', 'application/json').set(headers).send({ type: 'payment', data: { id } });
const sub = (userId: string) => prisma.subscription.findUniqueOrThrow({ where: { userId } });

describe('regras da assinatura (unitário)', () => {
  it('status efetivo: vence na hora, bloqueio prevalece', () => {
    const now = new Date('2026-12-01T12:00:00Z');
    expect(effectiveStatus({ status: 'TRIAL', validUntil: new Date(now.getTime() + 1) }, now)).toBe('TRIAL');
    expect(effectiveStatus({ status: 'TRIAL', validUntil: now }, now)).toBe('VENCIDA');
    expect(effectiveStatus({ status: 'ATIVA', validUntil: new Date(now.getTime() - 1) }, now)).toBe('VENCIDA');
    expect(effectiveStatus({ status: 'BLOQUEADA', validUntil: new Date(now.getTime() + DAY) }, now)).toBe('BLOQUEADA');
  });
  it('referência externa só aceita o formato do Kofre (nunca confunde com o MCKBOT)', () => {
    expect(parseReference('kofre|abc123|MENSAL|p=1500')).toEqual({ userId: 'abc123', priceCents: 1500 });
    expect(parseReference('mckbot|org1|MCKBOT|MENSAL')).toBeNull();
    expect(parseReference('kofre|abc|ANUAL|p=1500')).toBeNull();
  });
  it('x-signature do Mercado Pago', () => {
    const sig = `ts=1700000000,v1=${hmacSha256Hex('seg', buildManifest('123', 'req-1', '1700000000'))}`;
    expect(verifySignature({ secret: 'seg', xSignature: sig, xRequestId: 'req-1', dataId: '123' })).toBe(true);
    expect(verifySignature({ secret: 'seg', xSignature: sig, xRequestId: 'req-1', dataId: '124' })).toBe(false);
    expect(verifySignature({ secret: 'outro', xSignature: sig, xRequestId: 'req-1', dataId: '123' })).toBe(false);
  });
});

describe('teste grátis e bloqueio ao vencer', () => {
  it('teste de 2 dias ativo; ao vencer fica VENCIDA na hora e a rota protegida responde 402', async () => {
    const { c, me } = await signup(app);
    expect(me.subscription).toMatchObject({ status: 'TRIAL', active: true, priceCents: 1500, trialDays: 2 });
    expect((await c.get('/api/app/acesso')).status).toBe(200);
    await prisma.subscription.update({ where: { userId: me.user.id }, data: { validUntil: new Date(Date.now() - 1000) } });
    const r = await c.get('/api/auth/me');
    expect(r.body.subscription).toMatchObject({ status: 'VENCIDA', active: false });
    const blocked = await c.get('/api/app/acesso');
    expect(blocked.status).toBe(402);
    expect(blocked.body.code).toBe('PAYMENT_REQUIRED');
  });
});

describe('checkout e webhook do Mercado Pago (mockado)', () => {
  it('checkout cria preferência com o preço do Master e referência do usuário', async () => {
    const { c, me } = await signup(app);
    const r = await c.post('/api/billing/checkout');
    expect(r.status).toBe(200);
    expect(r.body.init_point).toMatch(/^https:\/\/www\.mercadopago\.com\.br/);
    const pref = mp.preferences[0];
    expect(pref.items[0].unit_price).toBe(15);
    expect(pref.external_reference).toBe(`kofre|${me.user.id}|MENSAL|p=1500`);
    expect(pref.notification_url).toBe('https://kofre.exemplo.com/api/billing/mp/webhook');
    expect(pref.payment_methods.excluded_payment_types).toEqual([]);
  });

  it('sem MP_ACCESS_TOKEN o checkout responde 503', async () => {
    const { c } = await signup(app);
    delete process.env.MP_ACCESS_TOKEN;
    expect((await c.post('/api/billing/checkout')).status).toBe(503);
  });

  it('aprovado soma 1 mês ao vencimento; aviso duplicado não soma de novo; estorno desfaz', async () => {
    const { c, me } = await signup(app);
    const before = (await sub(me.user.id)).validUntil;
    mp.payments.set('1001', { id: '1001', status: 'approved', external_reference: `kofre|${me.user.id}|MENSAL|p=1500`, transaction_amount: 15, currency_id: 'BRL' });
    const r1 = await hook('1001');
    expect(r1.body).toMatchObject({ ok: true, renewed: true });
    const after = (await sub(me.user.id)).validUntil;
    expect(after.getTime()).toBe(addMonth(before).getTime()); // o resto do teste não se perde
    expect((await sub(me.user.id)).status).toBe('ATIVA');
    expect(outbox.some((m) => m.kind === 'payment_approved' && m.to === me.user.email)).toBe(true);

    const r2 = await hook('1001');
    expect(r2.body).toMatchObject({ renewed: false, duplicated: true });
    expect((await sub(me.user.id)).validUntil.getTime()).toBe(after.getTime());
    expect(await prisma.billingEvent.count({ where: { mpPaymentId: '1001' } })).toBe(1);

    const st = await c.get('/api/billing/status');
    expect(st.body.subscription.status).toBe('ATIVA');
    expect(st.body.subscription.lastPayment.amountCents).toBe(1500);

    mp.payments.set('1001', { id: '1001', status: 'refunded', external_reference: `kofre|${me.user.id}|MENSAL|p=1500`, transaction_amount: 15, currency_id: 'BRL' });
    const r3 = await hook('1001');
    expect(r3.body).toMatchObject({ revoked: true });
    expect((await sub(me.user.id)).validUntil.getTime()).toBe(before.getTime());
    const r4 = await hook('1001');
    expect(r4.body.revoked).toBe(false);
    expect((await sub(me.user.id)).validUntil.getTime()).toBe(before.getTime());
  });

  it('estorno de quem já tinha vencido volta a VENCIDA na hora (chargeback)', async () => {
    const { c, me } = await signup(app);
    await prisma.subscription.update({ where: { userId: me.user.id }, data: { validUntil: new Date(Date.now() - DAY) } });
    mp.payments.set('2002', { id: '2002', status: 'approved', external_reference: `kofre|${me.user.id}|MENSAL|p=1500`, transaction_amount: 15, currency_id: 'BRL' });
    await hook('2002');
    const v = (await sub(me.user.id)).validUntil.getTime() - Date.now();
    expect(v).toBeGreaterThan(27 * DAY); // base = agora (não o vencimento antigo)
    expect((await c.get('/api/auth/me')).body.subscription.status).toBe('ATIVA');
    mp.payments.set('2002', { id: '2002', status: 'charged_back', external_reference: `kofre|${me.user.id}|MENSAL|p=1500`, transaction_amount: 15, currency_id: 'BRL' });
    await hook('2002');
    expect((await c.get('/api/auth/me')).body.subscription.status).toBe('VENCIDA');
  });

  it('não ativa: valor menor, pendente, referência de outro sistema', async () => {
    const { me } = await signup(app);
    const before = (await sub(me.user.id)).validUntil.getTime();
    mp.payments.set('3001', { id: '3001', status: 'approved', external_reference: `kofre|${me.user.id}|MENSAL|p=1500`, transaction_amount: 1, currency_id: 'BRL' });
    mp.payments.set('3002', { id: '3002', status: 'pending', external_reference: `kofre|${me.user.id}|MENSAL|p=1500`, transaction_amount: 15, currency_id: 'BRL' });
    mp.payments.set('3003', { id: '3003', status: 'approved', external_reference: 'mckbot|org|MCKBOT|MENSAL', transaction_amount: 39.9, currency_id: 'BRL' });
    expect((await hook('3001')).body.reason).toBe('valor_divergente');
    expect((await hook('3002')).body.reason).toBe('status_pending');
    expect((await hook('3003')).body.reason).toBe('referencia_invalida');
    expect((await sub(me.user.id)).validUntil.getTime()).toBe(before);
  });

  it('valida x-signature quando MP_WEBHOOK_SECRET está definido', async () => {
    const { me } = await signup(app);
    process.env.MP_WEBHOOK_SECRET = 'segredo-webhook';
    mp.payments.set('4001', { id: '4001', status: 'approved', external_reference: `kofre|${me.user.id}|MENSAL|p=1500`, transaction_amount: 15, currency_id: 'BRL' });
    expect((await hook('4001')).status).toBe(401);
    expect((await hook('4001', { 'x-signature': 'ts=1,v1=abc', 'x-request-id': 'r' })).status).toBe(401);
    const ts = String(Math.floor(Date.now() / 1000));
    const v1 = hmacSha256Hex('segredo-webhook', buildManifest('4001', 'req-9', ts));
    const ok = await hook('4001', { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': 'req-9' });
    expect(ok.status).toBe(200);
    expect(ok.body.renewed).toBe(true);
  });

  it('erro temporário do MP responde 500 (o MP reenvia); pagamento inexistente é ignorado', async () => {
    mp.payments.set('5001', 'erro500');
    expect((await hook('5001')).status).toBe(500);
    expect((await hook('5999')).body.ignored).toBe(true);
  });

  it('retorno do checkout (/confirm) ativa na hora, mas só o pagamento do próprio usuário', async () => {
    const a = await signup(app);
    const b = await signup(app);
    mp.payments.set('6001', { id: '6001', status: 'approved', external_reference: `kofre|${a.me.user.id}|MENSAL|p=1500`, transaction_amount: 15, currency_id: 'BRL' });
    const other = await b.c.post('/api/billing/confirm', { paymentId: '6001' });
    expect(other.body).toMatchObject({ renewed: false, reason: 'outro_usuario' });
    const mine = await a.c.post('/api/billing/confirm', { paymentId: '6001' });
    expect(mine.body).toMatchObject({ renewed: true });
    expect(mine.body.subscription.status).toBe('ATIVA');
  });
});

describe('lembrete de vencimento por e-mail', () => {
  it('envia uma vez por vencimento e respeita o horário de silêncio', async () => {
    const { me } = await signup(app);
    outbox.length = 0;
    const noon = new Date(Date.now()); // escolhe um "agora" às 12h de Brasília no dia de hoje
    noon.setUTCHours(15, 0, 0, 0);
    await prisma.subscription.update({ where: { userId: me.user.id }, data: { validUntil: new Date(noon.getTime() + 20 * 3600_000) } });
    const r1 = await tickRenewalReminders(noon);
    expect(r1.sent).toBeGreaterThanOrEqual(1);
    expect(outbox.filter((m) => m.kind === 'renewal_reminder' && m.to === me.user.email)).toHaveLength(1);
    await tickRenewalReminders(noon);
    expect(outbox.filter((m) => m.kind === 'renewal_reminder' && m.to === me.user.email)).toHaveLength(1);
    const night = new Date(noon); night.setUTCHours(2, 0, 0, 0); // 23h em Brasília
    expect((await tickRenewalReminders(night)).quiet).toBe(true);
  });
});
