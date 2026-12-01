/**
 * v1.62.0 — MCK ROTAS como produto próprio (revenda): cadastro pelo MCK ROTAS com teste grátis, 402 sem assinatura
 * só na escrita, leitura e exportação liberadas, valor do mês por veículo ativo, plano do Master com o módulo ROTAS,
 * pagamento pelo Mercado Pago e o Master central (lista única de empresas, ações e 403 para quem não é superadmin).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app, registerClient, loginClient, installGraphMock, graph, Client, prisma, uniq } from '../helpers.js';
import { updateSettings, getSettings } from '../../server/billing/service.js';
import { updateRotasConfig, DEFAULT_ROTAS, parseRotasConfig, valorMesRotas } from '../../server/billing/rotasProduto.js';
import { parseRotasReference, buildRotasReference } from '../../server/billing/mercadopago.js';

const B = '/api/rotas';
const PASS = 'senhaSegura123';
type Pay = { id: string; status: string; external_reference: string; transaction_amount: number; currency_id?: string };
const mp = { prefs: [] as any[], payments: new Map<string, Pay>() };
let payId = 7_700_000;
const newPay = (p: Omit<Pay, 'id'>) => { const id = String(++payId); mp.payments.set(id, { id, currency_id: 'BRL', ...p }); return id; };
const webhook = (id: string) => request(app).post(`/api/billing/mp/webhook?data.id=${id}&type=payment`).set('content-type', 'application/json').send({ type: 'payment', data: { id } });

describe('MCK ROTAS como produto próprio (v1.62.0)', () => {
  let admin: Client;
  beforeAll(async () => {
    installGraphMock();
    process.env.MP_ACCESS_TOKEN = 'TEST-token-mp';
    graph.other = async (url, init) => {
      if (url === 'https://api.mercadopago.com/checkout/preferences' && init?.method === 'POST') {
        mp.prefs.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ id: 'pref-r' + mp.prefs.length, init_point: 'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=r' + mp.prefs.length }), { status: 201 });
      }
      const m = url.match(/^https:\/\/api\.mercadopago\.com\/v1\/payments\/(\d+)$/);
      if (m) { const p = mp.payments.get(m[1]); return p ? new Response(JSON.stringify(p), { status: 200 }) : new Response('{}', { status: 404 }); }
      return null;
    };
    const email = `${uniq('rotasmaster')}@teste.dev`;
    const first = await registerClient({ email });
    await prisma.user.update({ where: { id: first.me.user.id }, data: { isSuperAdmin: true } });
    admin = (await loginClient(email, PASS)).c;
  });
  afterAll(async () => {
    delete process.env.MP_ACCESS_TOKEN;
    graph.other = null;
    await updateRotasConfig(DEFAULT_ROTAS);
    const { plans } = await getSettings();
    if (plans.COMBO.modules.ROTAS) await updateSettings({ plans: { COMBO: { modules: { ROTAS: false } } } });
  });

  it('configuração padrão e referência do pagamento (puro)', () => {
    expect(parseRotasConfig('{}')).toEqual({ name: 'MCK ROTAS', priceCents: 3990, visible: true, trialDays: 7 });
    expect(parseRotasConfig('lixo').priceCents).toBe(3990);
    expect(valorMesRotas(3, 3990)).toBe(11970);
    expect(parseRotasReference(buildRotasReference('org1', 2, 3990))).toEqual({ orgId: 'org1', veiculos: 2, unitCents: 3990 });
    expect(parseRotasReference('mckbot|org1|COMBO|MENSAL')).toBeNull();
    expect(parseRotasReference('mckbot|org1|ROTAS|MENSAL|v=0:3990')).toBeNull();
  });

  it('cadastro pelo MCK ROTAS já começa o teste grátis do produto', async () => {
    const c = await registerClient({ app: 'rotas' });
    const a = await c.get(`${B}/acesso`);
    expect(a.status).toBe(200);
    expect(a.body).toMatchObject({ liberado: true, motivo: 'ASSINATURA', status: 'TRIAL', podeTestar: false, nome: 'MCK ROTAS', precoVeiculoCents: 3990 });
    const dias = (Date.parse(a.body.validUntil) - Date.now()) / 86_400_000;
    expect(dias).toBeGreaterThan(6.9);
    expect(dias).toBeLessThan(7.1);
    const ev = await prisma.billingEvent.findMany({ where: { orgId: c.me.org.id, product: 'ROTAS' } });
    expect(ev.map((e) => e.kind)).toEqual(['TRIAL']);
    expect((await c.post(`${B}/veiculos`, { placa: 'ROT1A23' })).status).toBe(201);
    // o teste grátis é uma vez por empresa
    expect((await c.post(`${B}/assinatura/teste`, {})).status).toBe(400);
  });

  it('sem assinatura: leitura e exportação liberadas, escrita 402 com o aviso do MCK ROTAS', async () => {
    const c = await registerClient(); // cadastro pelo MCKBOT: não ganha o MCK ROTAS sozinho
    const a = (await c.get(`${B}/acesso`)).body;
    expect(a).toMatchObject({ liberado: false, status: 'SEM_ASSINATURA', podeTestar: true });
    expect((await c.get(`${B}/veiculos`)).status).toBe(200);
    expect((await c.get(`${B}/resumo`)).status).toBe(200);
    const exp = await c.get(`${B}/exportar/veiculos`);
    expect(exp.status).toBe(200);
    expect(exp.headers['content-type']).toContain('text/csv');
    const w = await c.post(`${B}/veiculos`, { placa: 'SEM1A23' });
    expect(w.status).toBe(402);
    expect(w.body.code).toBe('ROTAS_ASSINATURA');
    expect(w.body.error).toContain('MCK ROTAS');
    expect(w.body.error).not.toContain('ERP');
    expect((await c.post(`${B}/rotas`, { data: '2026-12-01' })).status).toBe(402);
    // começar o teste libera a escrita
    const t = await c.post(`${B}/assinatura/teste`, {});
    expect(t.status).toBe(201);
    expect(t.body).toMatchObject({ liberado: true, status: 'TRIAL' });
    expect((await c.post(`${B}/veiculos`, { placa: 'SEM1A23' })).status).toBe(201);
    // vencido: volta a 402 só na escrita
    await prisma.subscription.update({ where: { orgId_product: { orgId: c.me.org.id, product: 'ROTAS' } }, data: { validUntil: new Date(Date.now() - 1000) } });
    expect((await c.get(`${B}/veiculos`)).body).toHaveLength(1);
    const v = await c.put(`${B}/veiculos/${(await c.get(`${B}/veiculos`)).body[0].id}`, { placa: 'SEM1A23', modelo: 'x' });
    expect(v.status).toBe(402);
    expect(v.body.error).toMatch(/venceu/);
  });

  it('valor do mês = veículos ativos × preço por veículo (editável no Master)', async () => {
    const c = await registerClient({ app: 'rotas' });
    await c.post(`${B}/veiculos`, { placa: 'VAL1A11' });
    await c.post(`${B}/veiculos`, { placa: 'VAL1A12' });
    await c.post(`${B}/veiculos`, { placa: 'VAL1A13', status: 'INATIVO' });
    await c.post(`${B}/veiculos`, { placa: 'VAL1A14', status: 'MANUTENCAO' });
    let a = (await c.get(`${B}/acesso`)).body;
    expect(a).toMatchObject({ veiculos: 2, precoVeiculoCents: 3990, valorMesCents: 7980 });
    const s = await admin.put('/api/master/settings', { rotas: { priceCents: 5000, name: 'MCK ROTAS Pro', trialDays: 10 } });
    expect(s.status).toBe(200);
    expect(s.body.rotas).toEqual({ name: 'MCK ROTAS Pro', priceCents: 5000, visible: true, trialDays: 10 });
    a = (await c.get(`${B}/acesso`)).body;
    expect(a).toMatchObject({ nome: 'MCK ROTAS Pro', valorMesCents: 10000 });
    expect((await admin.put('/api/master/settings', { rotas: { name: '  ' } })).status).toBe(400);
    expect((await admin.put('/api/master/settings', { rotas: { priceCents: -1 } })).status).toBe(400);
    await updateRotasConfig(DEFAULT_ROTAS);
  });

  it('checkout e pagamento pelo Mercado Pago renovam o MCK ROTAS (veículos × preço)', async () => {
    const c = await registerClient({ app: 'rotas' });
    const orgId = c.me.org.id;
    await c.post(`${B}/veiculos`, { placa: 'PAG1A11' });
    await c.post(`${B}/veiculos`, { placa: 'PAG1A12' });
    await c.post(`${B}/veiculos`, { placa: 'PAG1A13' });
    const ck = await c.post('/api/billing/rotas/checkout', {});
    expect(ck.status).toBe(200);
    expect(ck.body).toMatchObject({ amountCents: 11970, veiculos: 3, precoVeiculoCents: 3990 });
    const pref = mp.prefs.at(-1);
    expect(pref.external_reference).toBe(`mckbot|${orgId}|ROTAS|MENSAL|v=3:3990`);
    expect(pref.items[0].unit_price).toBe(119.7);
    expect(pref.back_urls.success).toContain('/rotas/assinatura');
    // valor menor que o combinado: não renova
    const baixo = newPay({ status: 'approved', external_reference: pref.external_reference, transaction_amount: 39.9 });
    expect((await webhook(baixo)).body).toMatchObject({ renewed: false, reason: 'valor_divergente' });
    const antes = (await c.get(`${B}/acesso`)).body.validUntil;
    const ok = newPay({ status: 'approved', external_reference: pref.external_reference, transaction_amount: 119.7 });
    expect((await webhook(ok)).body).toMatchObject({ ok: true, renewed: true });
    expect((await webhook(ok)).body).toMatchObject({ renewed: false, duplicated: true });
    const depois = (await c.get(`${B}/acesso`)).body;
    expect(depois.status).toBe('ATIVA');
    expect(Date.parse(depois.validUntil)).toBeGreaterThan(Date.parse(antes) + 27 * 86_400_000);
    const ev = await prisma.billingEvent.findFirst({ where: { orgId, product: 'ROTAS', kind: 'MP' } });
    expect(ev?.amountCents).toBe(11970);
  });

  it('plano do Master com o módulo MCK ROTAS também libera', async () => {
    const c = await registerClient(); // MCKBOT + MCK Mensagens em teste = Plano Completo em teste
    expect((await c.post(`${B}/veiculos`, { placa: 'PLA1A11' })).status).toBe(402);
    expect((await admin.put('/api/master/settings', { plans: { COMBO: { modules: { ROTAS: true } } } })).status).toBe(200);
    const a = (await c.get(`${B}/acesso`)).body;
    expect(a).toMatchObject({ liberado: true, motivo: 'PLANO', status: 'SEM_ASSINATURA' });
    expect((await c.post(`${B}/veiculos`, { placa: 'PLA1A11' })).status).toBe(201);
    expect((await admin.put('/api/master/settings', { plans: { COMBO: { modules: { ROTAS: false } } } })).status).toBe(200);
    expect((await c.post(`${B}/veiculos`, { placa: 'PLA1A12' })).status).toBe(402);
  });

  it('Master lista as empresas de todos os apps com a coluna MCK ROTAS e filtros', async () => {
    const c = await registerClient({ app: 'rotas', orgName: `Transportes ${uniq('t')}` });
    await c.post(`${B}/veiculos`, { placa: 'MAS1A11' });
    await c.post(`${B}/veiculos`, { placa: 'MAS1A12' });
    const orgId = c.me.org.id;
    const r = await admin.get(`/api/master/empresas?q=${encodeURIComponent(c.me.org.name)}`);
    expect(r.status).toBe(200);
    expect(r.body.apps.map((x: any) => x.id)).toEqual(['MCKBOT', 'MCKMENSAGEM', 'COMBO', 'ROTAS']);
    const linha = r.body.items.find((x: any) => x.id === orgId);
    expect(linha.owner.email).toBe(c.me.user.email);
    expect(linha.apps.ROTAS).toMatchObject({ status: 'TRIAL', plano: 'Teste grátis', veiculos: 2, valorMensalCents: 7980 });
    expect(linha.apps.MCKBOT.status).toBe('TRIAL');
    const f = await admin.get('/api/master/empresas?app=ROTAS&status=TRIAL');
    expect(f.body.items.some((x: any) => x.id === orgId)).toBe(true);
    expect(f.body.items.every((x: any) => x.apps.ROTAS.status === 'TRIAL')).toBe(true);
    const sem = await admin.get('/api/master/empresas?app=ROTAS&status=SEM');
    expect(sem.body.items.some((x: any) => x.id === orgId)).toBe(false);
    // as ações do Master valem para o MCK ROTAS
    expect((await admin.post(`/api/master/clients/${orgId}/actions`, { action: 'block', product: 'ROTAS', reason: 'teste' })).status).toBe(200);
    expect((await c.post(`${B}/veiculos`, { placa: 'MAS1A13' })).status).toBe(402);
    expect((await admin.get(`/api/master/empresas?app=ROTAS&status=BLOQUEADA&q=${encodeURIComponent(c.me.org.name)}`)).body.items[0].id).toBe(orgId);
    expect((await admin.post(`/api/master/clients/${orgId}/actions`, { action: 'unblock', product: 'ROTAS', reason: 'ok' })).status).toBe(200);
    const novaData = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
    expect((await admin.post(`/api/master/clients/${orgId}/actions`, { action: 'set-date', product: 'ROTAS', validUntil: novaData })).status).toBe(200);
    const sub = await prisma.subscription.findUnique({ where: { orgId_product: { orgId, product: 'ROTAS' } } });
    expect(sub?.status).toBe('TRIAL'); // estender teste continua teste
    expect(sub!.validUntil.toISOString()).toBe(new Date(`${novaData}T23:59:59-03:00`).toISOString());
    expect((await c.post(`${B}/veiculos`, { placa: 'MAS1A13' })).status).toBe(201);
    // ativar manualmente uma empresa que nunca teve o MCK ROTAS
    const outra = await registerClient();
    expect((await admin.post(`/api/master/clients/${outra.me.org.id}/actions`, { action: 'activate', product: 'ROTAS', cycle: 'MENSAL' })).status).toBe(200);
    expect((await outra.get(`${B}/acesso`)).body).toMatchObject({ liberado: true, status: 'ATIVA' });
    // detalhe do cliente traz a assinatura ROTAS
    const det = await admin.get(`/api/master/clients/${orgId}`);
    expect(det.body.subscriptions.map((s: any) => s.product)).toContain('ROTAS');
    // dashboard conta o MCK ROTAS
    expect((await admin.get('/api/master/dashboard')).body.byProduct.ROTAS).toHaveProperty('TRIAL');
  });

  it('quem não é superadmin recebe 403 no Master central', async () => {
    const c = await registerClient({ app: 'rotas' });
    for (const url of ['/api/master/empresas', '/api/master/empresas?app=ROTAS', '/api/master/settings']) expect((await c.get(url)).status).toBe(403);
    expect((await c.put('/api/master/settings', { rotas: { priceCents: 1 } })).status).toBe(403);
    expect((await c.post(`/api/master/clients/${c.me.org.id}/actions`, { action: 'activate', product: 'ROTAS' })).status).toBe(403);
  });
});
