import './env.js';
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { prisma } from '../db.js';
import { addMonth } from '../billing/service.js';
import { Client, mockMp, signup } from './helpers.js';

const app = createApp({ staticDir: null });
const DAY = 86400_000;

async function master() {
  return signup(app, { email: 'maycksilvacf@gmail.com', name: 'Mayck' });
}

describe('Master', () => {
  it('e-mail de SUPERADMIN_EMAILS vira Master e usa de graça, mesmo com o teste vencido', async () => {
    const m = await master();
    expect(m.me.user.isSuperAdmin).toBe(true);
    expect(m.me.subscription).toMatchObject({ status: 'MASTER', active: true });
    await prisma.subscription.updateMany({ where: { userId: m.me.user.id }, data: { validUntil: new Date(Date.now() - DAY) } });
    expect((await m.c.get('/api/app/acesso')).status).toBe(200);
    expect((await m.c.post('/api/billing/checkout')).status).toBe(400);
  });

  it('painel protegido: 401 sem login, 403 para assinante comum', async () => {
    expect((await request(app).get('/api/master/assinantes')).status).toBe(401);
    const u = await signup(app);
    expect((await u.c.get('/api/master/assinantes')).status).toBe(403);
    expect((await u.c.get('/api/master/resumo')).status).toBe(403);
    expect((await u.c.put('/api/master/config', { priceCents: 100 })).status).toBe(403);
    expect((await u.c.post(`/api/master/assinantes/${u.me.user.id}/renovar`)).status).toBe(403);
  });

  it('lista, busca, renova +1 mês, bloqueia/desbloqueia', async () => {
    const m = await master().catch(async () => {
      const c = new Client(app);
      const r = await c.post('/api/auth/login', { identifier: 'maycksilvacf@gmail.com', password: 'senha-forte-123' });
      c.csrf = r.body.csrfToken;
      return { c, me: r.body };
    });
    const u = await signup(app, { name: 'Joana Teste Busca' });
    const list = await m.c.get('/api/master/assinantes?q=joana');
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0]).toMatchObject({ email: u.email, status: 'TRIAL' });
    expect(list.body.items[0].celular).toMatch(/\*{4}/);

    const before = (await prisma.subscription.findUniqueOrThrow({ where: { userId: u.me.user.id } })).validUntil;
    const ren = await m.c.post(`/api/master/assinantes/${u.me.user.id}/renovar`);
    expect(new Date(ren.body.validUntil).getTime()).toBe(addMonth(before).getTime());
    expect((await u.c.get('/api/auth/me')).body.subscription.status).toBe('ATIVA');

    await m.c.post(`/api/master/assinantes/${u.me.user.id}/bloquear`, { blocked: true });
    expect((await u.c.get('/api/auth/me')).body.subscription).toMatchObject({ status: 'BLOQUEADA', active: false });
    expect((await u.c.get('/api/app/acesso')).status).toBe(402);
    await m.c.post(`/api/master/assinantes/${u.me.user.id}/renovar`); // renovar não desbloqueia
    expect((await u.c.get('/api/auth/me')).body.subscription.status).toBe('BLOQUEADA');
    expect((await m.c.get('/api/master/assinantes?status=BLOQUEADA')).body.items.map((i: any) => i.id)).toContain(u.me.user.id);
    await m.c.post(`/api/master/assinantes/${u.me.user.id}/bloquear`, { blocked: false });
    expect((await u.c.get('/api/auth/me')).body.subscription.status).toBe('ATIVA');
  });

  it('edita preço e dias de teste; totais com receita do mês', async () => {
    const c = new Client(app);
    const r = await c.post('/api/auth/login', { identifier: 'maycksilvacf@gmail.com', password: 'senha-forte-123' });
    c.csrf = r.body.csrfToken;
    expect((await c.put('/api/master/config', { priceCents: 50 })).status).toBe(400);
    const cfg = await c.put('/api/master/config', { priceCents: 1990, trialDays: 3 });
    expect(cfg.body).toEqual({ priceCents: 1990, trialDays: 3 });
    expect((await request(app).get('/api/public/plans')).body.plans[0].priceCents).toBe(1990);
    const n = await signup(app);
    expect(n.me.subscription.trialDays).toBe(3);
    expect(new Date(n.me.subscription.validUntil).getTime() - Date.now()).toBeGreaterThan(3 * DAY - 60_000);

    process.env.MP_ACCESS_TOKEN = 'TEST';
    const mp = mockMp();
    mp.payments.set('9001', { id: '9001', status: 'approved', external_reference: `kofre|${n.me.user.id}|MENSAL|p=1990`, transaction_amount: 19.9, currency_id: 'BRL' });
    await request(app).post('/api/billing/mp/webhook?data.id=9001&type=payment').set('Content-Type', 'application/json').send({});
    const res = await c.get('/api/master/resumo');
    expect(res.body.totals.receitaMesCents).toBe(1990);
    expect(res.body.totals.assinantesAtivos).toBeGreaterThanOrEqual(1);
    expect(res.body.settings).toEqual({ priceCents: 1990, trialDays: 3 });
    await c.put('/api/master/config', { priceCents: 1500, trialDays: 2 });
  });
});
