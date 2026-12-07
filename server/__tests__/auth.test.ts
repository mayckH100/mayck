import './env.js';
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { prisma } from '../db.js';
import { outbox } from '../lib/mailer.js';
import { phoneOutbox } from '../lib/phone.js';
import { Client, H, lastCode, lastPhoneCode, signup } from './helpers.js';

const app = createApp({ staticDir: null });
const DAY = 86400_000;

beforeAll(async () => { await prisma.$connect(); });

describe('cadastro com código no e-mail e no celular', () => {
  it('cria a conta só depois dos dois códigos e já começa o teste de 2 dias', async () => {
    const c = new Client(app);
    const email = 'ana@exemplo.com';
    const r1 = await c.post('/api/auth/register', { name: 'Ana', email, password: 'senha-forte-123', celular: '(11) 91234-5678' });
    expect(r1.status).toBe(202);
    expect(r1.body.step).toBe('email');
    expect(await prisma.user.count({ where: { email } })).toBe(0);
    const code = lastCode(email)!;
    expect(code).toMatch(/^\d{6}$/);

    const r2 = await c.post('/api/auth/register/confirm', { signupToken: r1.body.signupToken, code });
    expect(r2.status).toBe(202);
    expect(r2.body).toMatchObject({ step: 'phone', channel: 'WhatsApp', celular: '(11) 9****-5678' });
    expect(await prisma.user.count({ where: { email } })).toBe(0);
    const pcode = lastPhoneCode('5511912345678')!;
    expect(pcode).toMatch(/^\d{6}$/);

    // telefone com código errado não cria
    const bad = await c.post('/api/auth/register/phone/confirm', { signupToken: r1.body.signupToken, code: pcode === '000000' ? '111111' : '000000' });
    expect(bad.status).toBe(400);
    expect(bad.body.attemptsLeft).toBe(4);

    const r3 = await c.post('/api/auth/register/phone/confirm', { signupToken: r1.body.signupToken, code: pcode });
    expect(r3.status).toBe(201);
    expect(r3.headers['set-cookie']?.[0]).toMatch(/kofre_sid=.*HttpOnly/i);
    expect(r3.body.user).toMatchObject({ email, name: 'Ana', emailVerified: true, phoneVerified: true, isSuperAdmin: false });
    expect(r3.body.subscription.status).toBe('TRIAL');
    const left = new Date(r3.body.subscription.validUntil).getTime() - Date.now();
    expect(left).toBeGreaterThan(2 * DAY - 60_000);
    expect(left).toBeLessThanOrEqual(2 * DAY);
    expect(outbox.some((m) => m.to === email && m.kind === 'welcome')).toBe(true);
    // senha guardada com bcrypt
    const u = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(u.passwordHash).toMatch(/^\$2[aby]\$/);
    // token de cadastro é de uso único
    const again = await new Client(app).post('/api/auth/register/phone/confirm', { signupToken: r1.body.signupToken, code: pcode });
    expect(again.status).toBe(400);
  });

  it('bloqueia após 5 códigos errados no e-mail', async () => {
    const c = new Client(app);
    const r1 = await c.post('/api/auth/register', { name: 'Bia', email: 'bia@exemplo.com', password: 'senha-forte-123', celular: '11 98888-0001' });
    const right = lastCode('bia@exemplo.com')!;
    const wrong = right === '123456' ? '654321' : '123456';
    for (let i = 0; i < 4; i++) expect((await c.post('/api/auth/register/confirm', { signupToken: r1.body.signupToken, code: wrong })).status).toBe(400);
    expect((await c.post('/api/auth/register/confirm', { signupToken: r1.body.signupToken, code: wrong })).status).toBe(429);
    expect((await c.post('/api/auth/register/confirm', { signupToken: r1.body.signupToken, code: right })).status).toBe(429);
  });

  it('e-mail já cadastrado recebe aviso e nenhum código funciona', async () => {
    const { email } = await signup(app);
    outbox.length = 0;
    const c = new Client(app);
    const r1 = await c.post('/api/auth/register', { name: 'Outra', email, password: 'senha-forte-123', celular: '11 97777-0002' });
    expect(r1.status).toBe(202);
    expect(outbox.find((m) => m.to === email)?.kind).toBe('signup_account_exists');
    expect((await c.post('/api/auth/register/confirm', { signupToken: r1.body.signupToken, code: '123456' })).status).toBe(400);
  });

  it('valida celular e senha curta', async () => {
    const c = new Client(app);
    expect((await c.post('/api/auth/register', { name: 'X', email: 'x@exemplo.com', password: 'senha-forte-123', celular: '1234' })).status).toBe(400);
    const r = await c.post('/api/auth/register', { name: 'Xis', email: 'x@exemplo.com', password: '123', celular: '11 91111-2222' });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/8 caracteres/);
  });

  it('sem provedor de telefone (off) cria a conta direto após o e-mail', async () => {
    process.env.PHONE_VERIFY_PROVIDER = 'off';
    try {
      const c = new Client(app);
      const r1 = await c.post('/api/auth/register', { name: 'Caio', email: 'caio@exemplo.com', password: 'senha-forte-123', celular: '11 96666-0003' });
      const r2 = await c.post('/api/auth/register/confirm', { signupToken: r1.body.signupToken, code: lastCode('caio@exemplo.com') });
      expect(r2.status).toBe(201);
      expect(r2.body.user.phoneVerified).toBe(false);
    } finally { process.env.PHONE_VERIFY_PROVIDER = 'whatsapp'; }
  });

  it('nenhum código vai para a rede de verdade', () => {
    expect(phoneOutbox.every((m) => m.provider === 'whatsapp')).toBe(true);
  });
});

describe('login, sessão e CSRF', () => {
  it('entra por e-mail e por celular; senha errada dá erro genérico', async () => {
    const { email, celular } = await signup(app, { password: 'minha-senha-1' });
    const c = new Client(app);
    const bad = await c.post('/api/auth/login', { identifier: email, password: 'errada-123' });
    expect(bad.status).toBe(401);
    expect(bad.body.error).toMatch(/Credenciais inválidas/);
    const unknown = await c.post('/api/auth/login', { identifier: 'ninguem@exemplo.com', password: 'errada-123' });
    expect(unknown.body.error).toBe(bad.body.error);
    const ok = await c.post('/api/auth/login', { identifier: email, password: 'minha-senha-1' });
    expect(ok.status).toBe(200);
    const byPhone = await new Client(app).post('/api/auth/login', { identifier: celular, password: 'minha-senha-1' });
    expect(byPhone.status).toBe(200);
    c.csrf = ok.body.csrfToken;
    expect((await c.get('/api/auth/me')).status).toBe(200);
    expect((await c.post('/api/auth/logout')).status).toBe(200);
    expect((await c.get('/api/auth/me')).status).toBe(401);
  });

  it('bloqueia a conta por 15 min após 5 senhas erradas', async () => {
    const { email } = await signup(app, { password: 'minha-senha-1' });
    const c = new Client(app);
    for (let i = 0; i < 5; i++) await c.post('/api/auth/login', { identifier: email, password: 'errada-123' });
    const r = await c.post('/api/auth/login', { identifier: email, password: 'minha-senha-1' });
    expect(r.status).toBe(429);
  });

  it('exige X-Requested-With e o token CSRF da sessão', async () => {
    const { c } = await signup(app);
    expect((await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send({ identifier: 'a@b.com', password: 'x' })).status).toBe(403);
    expect((await c.agent.post('/api/auth/preferences').set(H).send({ renewalReminders: false })).status).toBe(403);
    expect((await c.post('/api/auth/preferences', { renewalReminders: false })).status).toBe(200);
    expect((await request(app).post('/api/auth/login').set(H).set('Origin', 'https://malicioso.com').send({ identifier: 'a@b.com', password: 'x' })).status).toBe(403);
  });
});

describe('esqueci minha senha', () => {
  it('link de 1 h, uso único, encerra as sessões', async () => {
    const { c, email } = await signup(app, { password: 'senha-antiga-1' });
    outbox.length = 0;
    const anon = new Client(app);
    const r = await anon.post('/api/auth/forgot', { identifier: email });
    expect(r.status).toBe(200);
    const same = await anon.post('/api/auth/forgot', { identifier: 'naoexiste@exemplo.com' });
    expect(same.body.message).toBe(r.body.message);
    const mail = outbox.find((m) => m.kind === 'reset' && m.to === email)!;
    const token = /token=([A-Za-z0-9_-]+)/.exec(mail.text)![1];
    expect((await anon.get(`/api/auth/reset/${token}`)).body.valid).toBe(true);
    const row = await prisma.authToken.findFirstOrThrow({ where: { kind: 'RESET_PASSWORD', usedAt: null } });
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBeLessThanOrEqual(3600_000 + 1000);
    expect((await anon.post('/api/auth/reset', { token, password: 'senha-nova-123' })).status).toBe(200);
    expect((await anon.post('/api/auth/reset', { token, password: 'outra-senha-123' })).status).toBe(400);
    expect((await c.get('/api/auth/me')).status).toBe(401);
    expect((await new Client(app).post('/api/auth/login', { identifier: email, password: 'senha-nova-123' })).status).toBe(200);
    expect(outbox.some((m) => m.kind === 'password_changed')).toBe(true);
  });

  it('link expirado não funciona', async () => {
    const { email } = await signup(app);
    outbox.length = 0;
    await new Client(app).post('/api/auth/forgot', { identifier: email });
    const token = /token=([A-Za-z0-9_-]+)/.exec(outbox.find((m) => m.kind === 'reset')!.text)![1];
    await prisma.authToken.updateMany({ where: { kind: 'RESET_PASSWORD', usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await new Client(app).post('/api/auth/reset', { token, password: 'senha-nova-123' })).status).toBe(400);
  });
});

describe('infra', () => {
  it('/healthz e /api/versao', async () => {
    expect((await request(app).get('/healthz')).body).toEqual({ ok: true, db: 'ok' });
    const v = await request(app).get('/api/versao');
    expect(v.body.versao).toBe('2.10.0');
    expect(v.body.commit).toBeTruthy();
  });
  it('planos públicos sem login', async () => {
    const r = await request(app).get('/api/public/plans');
    expect(r.body.trialDays).toBe(2);
    expect(r.body.plans[0].priceCents).toBe(1500);
  });
});
