import './env.js';
import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { prisma } from '../db.js';
import { outbox } from '../lib/mailer.js';
import { Client, H, mockMp, signup } from './helpers.js';

const app = createApp({ staticDir: null });
const DAY = 86400_000;
let m: Client;

const del = (c: Client, url: string) => c.agent.delete(url).set(H).set('X-CSRF-Token', c.csrf);
const webhook = (id: string) => request(app).post(`/api/billing/mp/webhook?data.id=${id}&type=payment`).set('Content-Type', 'application/json').send({});

beforeAll(async () => {
  m = (await signup(app, { email: 'maycksilvacf@gmail.com', name: 'Mayck' })).c;
});

describe('Painel Master — acesso', () => {
  it('todas as rotas novas exigem superadmin (401 sem login, 403 para cliente comum)', async () => {
    const u = await signup(app);
    const gets = ['/api/master/dashboard', `/api/master/assinantes/${u.me.user.id}`, '/api/master/assinantes.csv', '/api/master/pagamentos',
      '/api/master/renovacoes', '/api/master/atividade', '/api/master/cupons', '/api/master/novidades', '/api/master/config'];
    for (const url of gets) {
      expect((await request(app).get(url)).status, url).toBe(401);
      expect((await u.c.get(url)).status, url).toBe(403);
    }
    const posts = [`/api/master/assinantes/${u.me.user.id}/estender`, `/api/master/assinantes/${u.me.user.id}/reativar-teste`,
      `/api/master/assinantes/${u.me.user.id}/reenviar-confirmacao`, '/api/master/cupons', '/api/master/novidades'];
    for (const url of posts) expect((await u.c.post(url, { days: 5 })).status, url).toBe(403);
    expect((await del(u.c, '/api/master/cupons/x')).status).toBe(403);
  });
});

describe('Painel Master — dashboard, clientes e ações', () => {
  it('dashboard com ativos, teste, vencidos/bloqueados, novos 7/30 dias, receita do mês e MRR estimado', async () => {
    const a = await signup(app, { name: 'Ana Ativa' });
    const v = await signup(app, { name: 'Vera Vencida' });
    const b = await signup(app, { name: 'Bia Bloqueada' });
    const old = await signup(app, { name: 'Olga Antiga' });
    await prisma.user.update({ where: { id: old.me.user.id }, data: { createdAt: new Date(Date.now() - 20 * DAY) } });
    await m.post(`/api/master/assinantes/${a.me.user.id}/renovar`);
    await prisma.subscription.update({ where: { userId: v.me.user.id }, data: { validUntil: new Date(Date.now() - DAY) } });
    await m.post(`/api/master/assinantes/${b.me.user.id}/bloquear`, { blocked: true });

    const r = await m.get('/api/master/dashboard');
    expect(r.status).toBe(200);
    const t = r.body.totals;
    expect(t.assinantesAtivos).toBeGreaterThanOrEqual(1);
    expect(t.emTeste).toBeGreaterThanOrEqual(1);
    expect(t.vencidas).toBeGreaterThanOrEqual(1);
    expect(t.bloqueadas).toBeGreaterThanOrEqual(1);
    expect(t.novos30d).toBeGreaterThan(t.novos7d - 1);
    expect(t.novos30d - t.novos7d).toBeGreaterThanOrEqual(1); // a "antiga" entra só nos 30 dias
    expect(t.mrrEstimadoCents).toBe(t.assinantesAtivos * 1500); // renovação manual sem valor = preço atual
    expect(typeof t.receitaMesCents).toBe('number');
    // /resumo continua respondendo igual
    expect((await m.get('/api/master/resumo')).body.totals.assinantesAtivos).toBe(t.assinantesAtivos);
  });

  it('busca por nome, e-mail e celular; filtro por status; paginação', async () => {
    const z = await signup(app, { name: 'Zuleica Busca', celular: '(21) 98765-4321' });
    expect((await m.get('/api/master/assinantes?q=zuleica')).body.items.map((i: any) => i.id)).toEqual([z.me.user.id]);
    expect((await m.get(`/api/master/assinantes?q=${encodeURIComponent(z.email.toUpperCase())}`)).body.items).toHaveLength(1);
    const byPhone = await m.get('/api/master/assinantes?q=98765-4321');
    expect(byPhone.body.items.map((i: any) => i.id)).toEqual([z.me.user.id]);
    expect(byPhone.body.items[0].celular).toMatch(/\*{4}/);
    expect(byPhone.body.items[0]).toMatchObject({ emailVerified: true, phoneVerified: true, status: 'TRIAL' });
    expect(byPhone.body.items[0].lastSeenAt).toBeTruthy();

    expect((await m.get('/api/master/assinantes?status=TRIAL&q=zuleica')).body.items).toHaveLength(1);
    expect((await m.get('/api/master/assinantes?status=ATIVA&q=zuleica')).body.items).toHaveLength(0);

    const p1 = await m.get('/api/master/assinantes?pageSize=5&page=1');
    const p2 = await m.get('/api/master/assinantes?pageSize=5&page=2');
    expect(p1.body.items).toHaveLength(5);
    expect(p1.body.pages).toBeGreaterThanOrEqual(2);
    expect(p2.body.items.length).toBeGreaterThan(0);
    expect(p2.body.items.some((i: any) => p1.body.items.find((x: any) => x.id === i.id))).toBe(false);
  });

  it('detalhe do cliente: dados, confirmações, assinatura, pagamentos e último acesso — sem dados financeiros do aparelho', async () => {
    const u = await signup(app, { name: 'Davi Detalhe', celular: '(31) 99876-1234' });
    await prisma.alertSettings.create({ data: { userId: u.me.user.id, spentCents: 98765, monthlyLimitCents: 50000 } });
    await prisma.syncedBill.create({ data: { userId: u.me.user.id, localId: '1', description: 'Aluguel secreto', totalCents: 120000, createdLocalAt: new Date() } });
    const r = await m.get(`/api/master/assinantes/${u.me.user.id}`);
    expect(r.status).toBe(200);
    expect(r.body.user).toMatchObject({ name: 'Davi Detalhe', email: u.email, celular: '(31) 99876-1234', emailVerified: true, phoneVerified: true });
    expect(r.body.user.lastSeenAt).toBeTruthy();
    expect(r.body.subscription).toMatchObject({ status: 'TRIAL', source: 'TRIAL', blocked: false });
    expect(r.body.billing.map((e: any) => e.kind)).toContain('TRIAL');
    expect(Array.isArray(r.body.payments)).toBe(true);
    const json = JSON.stringify(r.body);
    expect(json).not.toContain('Aluguel secreto');
    expect(json).not.toContain('98765');
    expect(json).not.toContain('120000');
    expect(json).not.toMatch(/passwordHash|spentCents|monthlyLimit/);
    expect((await m.get('/api/master/assinantes/nao-existe')).status).toBe(404);
  });

  it('estender N dias, reativar teste, bloquear/desbloquear e reenviar confirmação — tudo na auditoria', async () => {
    const u = await signup(app, { name: 'Acao Teste' });
    const id = u.me.user.id;
    const before = (await prisma.subscription.findUniqueOrThrow({ where: { userId: id } })).validUntil;

    expect((await m.post(`/api/master/assinantes/${id}/estender`, { days: 0 })).status).toBe(400);
    const ext = await m.post(`/api/master/assinantes/${id}/estender`, { days: 10 });
    expect(ext.status).toBe(200);
    expect(new Date(ext.body.validUntil).getTime()).toBe(before.getTime() + 10 * DAY);
    expect((await u.c.get('/api/auth/me')).body.subscription.status).toBe('TRIAL');

    // vencido: estender conta a partir de agora
    await prisma.subscription.update({ where: { userId: id }, data: { validUntil: new Date(Date.now() - 5 * DAY), status: 'ATIVA', source: 'MANUAL' } });
    const ext2 = await m.post(`/api/master/assinantes/${id}/estender`, { days: 3 });
    expect(new Date(ext2.body.validUntil).getTime()).toBeGreaterThan(Date.now() + 3 * DAY - 60_000);
    expect((await u.c.get('/api/auth/me')).body.subscription.status).toBe('ATIVA');

    const tr = await m.post(`/api/master/assinantes/${id}/reativar-teste`, { days: 4 });
    expect(tr.status).toBe(200);
    const me = (await u.c.get('/api/auth/me')).body.subscription;
    expect(me).toMatchObject({ status: 'TRIAL', active: true });
    expect(new Date(me.validUntil).getTime() - Date.now()).toBeGreaterThan(4 * DAY - 60_000);

    await m.post(`/api/master/assinantes/${id}/bloquear`, { blocked: true });
    expect((await u.c.get('/api/auth/me')).body.subscription.status).toBe('BLOQUEADA');
    await m.post(`/api/master/assinantes/${id}/bloquear`, { blocked: false });
    expect((await u.c.get('/api/auth/me')).body.subscription.status).toBe('TRIAL');

    // reenviar confirmação: só para e-mail não confirmado; o link confirma
    expect((await m.post(`/api/master/assinantes/${id}/reenviar-confirmacao`)).status).toBe(400);
    await prisma.user.update({ where: { id }, data: { emailVerifiedAt: null } });
    const rs = await m.post(`/api/master/assinantes/${id}/reenviar-confirmacao`);
    expect(rs.status).toBe(200);
    const mail = [...outbox].reverse().find((x) => x.to === u.email && x.kind === 'verify_email')!;
    const link = /(\/api\/auth\/verificar-email\?token=[A-Za-z0-9_-]+)/.exec(mail.text)![1];
    const go = await request(app).get(link);
    expect(go.status).toBe(303);
    expect(go.headers.location).toContain('email=confirmado');
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).emailVerifiedAt).not.toBeNull();
    expect((await request(app).get(link)).headers.location).toContain('link-invalido'); // uso único

    const log = await m.get(`/api/master/atividade?userId=${id}`);
    const actions = log.body.items.map((i: any) => i.action);
    for (const a of ['user.signup', 'master.extend', 'master.trial_reset', 'master.block', 'master.unblock', 'master.resend_verification', 'user.email_verified']) expect(actions).toContain(a);
    const ext10 = log.body.items.find((i: any) => i.action === 'master.extend' && i.meta.days === 10);
    expect(ext10.actor.email).toBe('maycksilvacf@gmail.com');
    expect(ext10.target.id).toBe(id);
    expect((await m.get('/api/master/atividade?tipo=master')).body.items.every((i: any) => i.action.startsWith('master.'))).toBe(true);

    // conta Master não recebe ações
    const meMaster = (await m.get('/api/auth/me')).body.user.id;
    expect((await m.post(`/api/master/assinantes/${meMaster}/estender`, { days: 5 })).status).toBe(400);
  });

  it('renovações: quem vence em 7 dias e quem venceu', async () => {
    const soon = await signup(app, { name: 'Vence Logo' });
    const gone = await signup(app, { name: 'Ja Venceu' });
    const far = await signup(app, { name: 'Vence Longe' });
    await prisma.subscription.update({ where: { userId: soon.me.user.id }, data: { validUntil: new Date(Date.now() + 3 * DAY), status: 'ATIVA' } });
    await prisma.subscription.update({ where: { userId: gone.me.user.id }, data: { validUntil: new Date(Date.now() - 2 * DAY), status: 'ATIVA' } });
    await prisma.subscription.update({ where: { userId: far.me.user.id }, data: { validUntil: new Date(Date.now() + 20 * DAY), status: 'ATIVA' } });
    const r = await m.get('/api/master/renovacoes');
    const venc = r.body.vencendo.map((x: any) => x.id);
    const vencidos = r.body.vencidos.map((x: any) => x.id);
    expect(venc).toContain(soon.me.user.id);
    expect(venc).not.toContain(far.me.user.id);
    expect(vencidos).toContain(gone.me.user.id);
    expect(r.body.vencendo.find((x: any) => x.id === soon.me.user.id).days).toBe(3);
  });

  it('exporta clientes em CSV (com BOM, ";" e proteção contra fórmula)', async () => {
    await signup(app, { name: '=HYPERLINK("x")' });
    const r = await m.get('/api/master/assinantes.csv');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.headers['content-disposition']).toMatch(/clientes-kofre-\d{4}-\d{2}-\d{2}\.csv/);
    const text = r.text;
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain('Nome;E-mail;Celular;E-mail confirmado');
    expect(text).toContain('maycksilvacf@gmail.com');
    expect(text).toContain(`"'=HYPERLINK(""x"")"`);
    const only = await m.get('/api/master/assinantes.csv?status=BLOQUEADA');
    expect(only.text.trim().split('\r\n').length).toBeGreaterThanOrEqual(2);
    expect(only.text).not.toContain('Zuleica');
    expect((await m.get('/api/master/atividade?tipo=master')).body.items.map((i: any) => i.action)).toContain('master.export_csv');
  });
});

describe('Painel Master — pagamentos e cupons', () => {
  it('cupom: cria, valida no checkout, desconta no Mercado Pago, conta o uso só com pagamento aprovado e desativa', async () => {
    process.env.MP_ACCESS_TOKEN = 'TEST';
    const mp = mockMp();
    expect((await m.post('/api/master/cupons', { code: 'x', type: 'PERCENT', value: 10 })).status).toBe(400);
    expect((await m.post('/api/master/cupons', { code: 'ruim', type: 'PERCENT', value: 150 })).status).toBe(400);
    const c = await m.post('/api/master/cupons', { code: 'influ 20', partner: 'Influ', type: 'PERCENT', value: 20, maxUses: 1 });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ code: 'INFLU20', active: true, uses: 0 });
    expect((await m.post('/api/master/cupons', { code: 'INFLU20', type: 'FIXED', value: 100 })).status).toBe(409);

    const u = await signup(app, { name: 'Compra Cupom' });
    expect((await u.c.post('/api/billing/coupon', { code: 'NAOEXISTE' })).status).toBe(400);
    const q = await u.c.post('/api/billing/coupon', { code: 'influ20' });
    expect(q.body).toEqual({ code: 'INFLU20', originalCents: 1500, discountCents: 300, finalCents: 1200 });
    const ck = await u.c.post('/api/billing/checkout', { coupon: 'influ20' });
    expect(ck.status).toBe(200);
    expect(ck.body).toMatchObject({ amountCents: 1200, coupon: 'INFLU20', discountCents: 300 });
    const pref = mp.preferences.at(-1);
    expect(pref.items[0].unit_price).toBe(12);
    expect(pref.external_reference).toBe(`kofre|${u.me.user.id}|MENSAL|p=1200|c=INFLU20`);

    // pagamento pendente: aparece na lista, não conta uso
    mp.payments.set('7001', { id: '7001', status: 'pending', external_reference: pref.external_reference, transaction_amount: 12, currency_id: 'BRL' });
    await webhook('7001');
    expect((await m.get('/api/master/cupons')).body.items.find((x: any) => x.code === 'INFLU20').uses).toBe(0);
    let pays = await m.get('/api/master/pagamentos');
    expect(pays.body.items.find((p: any) => p.id === '7001')).toMatchObject({ status: 'pending', amountCents: 1200, coupon: 'INFLU20' });
    expect(pays.body.items.find((p: any) => p.id === '7001').user.email).toBe(u.email);

    // aprovado: renova, conta o uso, entra na receita e na auditoria
    mp.payments.set('7001', { id: '7001', status: 'approved', external_reference: pref.external_reference, transaction_amount: 12, currency_id: 'BRL' });
    const w = await webhook('7001');
    expect(w.body.renewed).toBe(true);
    pays = await m.get('/api/master/pagamentos?status=approved');
    expect(pays.body.items.map((p: any) => p.id)).toContain('7001');
    expect(pays.body.aprovadosMes.cents).toBeGreaterThanOrEqual(1200);
    const cup = (await m.get('/api/master/cupons')).body.items.find((x: any) => x.code === 'INFLU20');
    expect(cup).toMatchObject({ uses: 1, discountTotalCents: 300, used: true });
    expect((await m.get(`/api/master/atividade?userId=${u.me.user.id}`)).body.items.map((i: any) => i.action)).toContain('payment.approved');
    const det = await m.get(`/api/master/assinantes/${u.me.user.id}`);
    expect(det.body.payments[0]).toMatchObject({ id: '7001', status: 'approved', amountCents: 1200 });
    expect(det.body.coupons[0]).toMatchObject({ code: 'INFLU20', discountCents: 300 });

    // limite de usos atingido
    const u2 = await signup(app);
    expect((await u2.c.post('/api/billing/coupon', { code: 'INFLU20' })).body.problem).toBe('esgotado');

    // estorno: uso volta a não contar; código usado não muda nem é excluído
    mp.payments.set('7001', { id: '7001', status: 'refunded', external_reference: pref.external_reference, transaction_amount: 12, currency_id: 'BRL' });
    await webhook('7001');
    expect((await m.get('/api/master/cupons')).body.items.find((x: any) => x.code === 'INFLU20').uses).toBe(0);
    expect((await m.get('/api/master/pagamentos')).body.items.find((p: any) => p.id === '7001').status).toBe('refunded');
    expect((await m.put(`/api/master/cupons/${c.body.id}`, { code: 'OUTRO', type: 'PERCENT', value: 20 })).status).toBe(409);
    expect((await del(m, `/api/master/cupons/${c.body.id}`)).status).toBe(409);

    // desativar: deixa de valer no checkout
    const off = await m.post(`/api/master/cupons/${c.body.id}/active`, { active: false });
    expect(off.body.active).toBe(false);
    const ck2 = await u2.c.post('/api/billing/checkout', { coupon: 'INFLU20' });
    expect(ck2.status).toBe(400);
    expect(ck2.body.problem).toBe('inativo');
    await m.post(`/api/master/cupons/${c.body.id}/active`, { active: true });
    expect((await u2.c.post('/api/billing/coupon', { code: 'INFLU20' })).status).toBe(200);

    // cupom fixo maior que o preço é recusado; expirado também; nunca usado pode ser excluído
    await m.post('/api/master/cupons', { code: 'GRANDE', type: 'FIXED', value: 1450 });
    expect((await u2.c.post('/api/billing/coupon', { code: 'GRANDE' })).body.problem).toBe('valor');
    await m.post('/api/master/cupons', { code: 'VELHO', type: 'FIXED', value: 100, validUntil: '2020-01-01' });
    expect((await u2.c.post('/api/billing/coupon', { code: 'VELHO' })).body.problem).toBe('expirado');
    const g = (await m.get('/api/master/cupons')).body.items.find((x: any) => x.code === 'GRANDE');
    expect((await del(m, `/api/master/cupons/${g.id}`)).status).toBe(200);

    const acts = (await m.get('/api/master/atividade?tipo=master')).body.items.map((i: any) => i.action);
    for (const a of ['master.coupon.create', 'master.coupon.deactivate', 'master.coupon.activate', 'master.coupon.delete']) expect(acts).toContain(a);
    delete process.env.MP_ACCESS_TOKEN;
  });

  it('cupom de primeiro pagamento não vale para quem já pagou', async () => {
    process.env.MP_ACCESS_TOKEN = 'TEST';
    const mp = mockMp();
    await m.post('/api/master/cupons', { code: 'PRIMEIRO', type: 'FIXED', value: 500, firstPaymentOnly: true });
    const u = await signup(app);
    expect((await u.c.post('/api/billing/coupon', { code: 'PRIMEIRO' })).body.finalCents).toBe(1000);
    mp.payments.set('7101', { id: '7101', status: 'approved', external_reference: `kofre|${u.me.user.id}|MENSAL|p=1500`, transaction_amount: 15, currency_id: 'BRL' });
    await webhook('7101');
    const r = await u.c.post('/api/billing/coupon', { code: 'PRIMEIRO' });
    expect(r.status).toBe(400);
    expect(r.body.problem).toBe('primeiro');
    delete process.env.MP_ACCESS_TOKEN;
  });
});

describe('Novidades (pop-up para usuários logados)', () => {
  it('Master publica; aparece para o público certo até a pessoa fechar; visto e fechado contam', async () => {
    const t = await signup(app, { name: 'Tina Teste' });
    const v = await signup(app, { name: 'Vito Vencido' });
    await prisma.subscription.update({ where: { userId: v.me.user.id }, data: { validUntil: new Date(Date.now() - DAY) } });

    expect((await m.post('/api/master/novidades', { title: '', body: 'x' })).status).toBe(400);
    expect((await m.post('/api/master/novidades', { title: 'Link', body: 'x', linkUrl: 'javascript:alert(1)' })).status).toBe(400);
    const all = await m.post('/api/master/novidades', { title: 'Nova versão', body: 'Agora com cupons!', linkUrl: 'https://kofre.exemplo.com/novidades' });
    expect(all.status).toBe(201);
    expect(all.body).toMatchObject({ audience: 'TODOS', state: 'NO_AR', linkLabel: 'Saiba mais' });
    const venc = await m.post('/api/master/novidades', { title: 'Volte!', body: 'Pague e continue.', audience: 'VENCIDOS' });
    const fut = await m.post('/api/master/novidades', { title: 'Futuro', body: 'Ainda não', startsAt: new Date(Date.now() + 5 * DAY).toISOString(), endsAt: new Date(Date.now() + 9 * DAY).toISOString() });
    expect(fut.body.state).toBe('AGENDADA');

    const tl = (await t.c.get('/api/novidades')).body.items.map((i: any) => i.title);
    expect(tl).toContain('Nova versão');
    expect(tl).not.toContain('Volte!');
    expect(tl).not.toContain('Futuro');
    const vl = (await v.c.get('/api/novidades')).body.items.map((i: any) => i.title);
    expect(vl).toEqual(expect.arrayContaining(['Nova versão', 'Volte!']));
    expect((await request(app).get('/api/novidades')).status).toBe(401);

    expect((await t.c.post(`/api/novidades/${all.body.id}/visto`)).status).toBe(200);
    expect((await t.c.get('/api/novidades')).body.items.map((i: any) => i.title)).toContain('Nova versão'); // visto, ainda não fechou
    await t.c.post(`/api/novidades/${all.body.id}/visto`, { dismiss: true });
    expect((await t.c.get('/api/novidades')).body.items.map((i: any) => i.title)).not.toContain('Nova versão');
    await v.c.post(`/api/novidades/${all.body.id}/visto`);

    const list = (await m.get('/api/master/novidades')).body.items;
    expect(list.find((a: any) => a.id === all.body.id).stats).toEqual({ vistos: 2, fechados: 1 });

    // desativar tira do ar; editar e excluir ficam na auditoria
    await m.post(`/api/master/novidades/${venc.body.id}/active`, { active: false });
    expect((await v.c.get('/api/novidades')).body.items.map((i: any) => i.title)).not.toContain('Volte!');
    const ed = await m.put(`/api/master/novidades/${fut.body.id}`, { title: 'Futuro editado', body: 'Já', audience: 'TRIAL' });
    expect(ed.body).toMatchObject({ title: 'Futuro editado', state: 'NO_AR', audience: 'TRIAL' });
    expect((await t.c.get('/api/novidades')).body.items.map((i: any) => i.title)).toContain('Futuro editado');
    expect((await del(m, `/api/master/novidades/${fut.body.id}`)).status).toBe(200);
    expect((await t.c.post(`/api/novidades/${fut.body.id}/visto`)).status).toBe(404);
    const acts = (await m.get('/api/master/atividade?tipo=master')).body.items.map((i: any) => i.action);
    for (const a of ['master.announcement.create', 'master.announcement.deactivate', 'master.announcement.update', 'master.announcement.delete']) expect(acts).toContain(a);
  });
});
