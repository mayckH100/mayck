import './env.js';
import { describe, it, expect, beforeEach } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../db.js';
import { outbox } from '../lib/mailer.js';
import { phoneOutbox } from '../lib/phone.js';
import { setWaFetch } from '../lib/whatsapp.js';
import { processUser, spDate, tickAlerts, daysBetween, digest, alertText } from '../alertas/service.js';
import { signup } from './helpers.js';

const app = createApp({ staticDir: null });
const DAY = 86400_000;
const today = spDate(new Date());
const NOON = new Date(`${today}T15:00:00Z`); // 12h em Brasília, hoje
const plus = (n: number) => spDate(new Date(NOON.getTime() + n * DAY));
let waSent: any[] = [];

beforeEach(() => {
  process.env.WHATSAPP_TOKEN = 'token-falso';
  process.env.WHATSAPP_PHONE_NUMBER_ID = '123456';
  waSent = [];
  setWaFetch((async (_url: any, init: any) => {
    waSent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ messages: [{ id: `wamid.${waSent.length}` }] }), { status: 200 });
  }) as typeof fetch);
});

async function ready(opts: { whatsapp?: boolean } = {}) {
  const u = await signup(app);
  expect((await u.c.post('/api/alertas/consentimento', { aceito: true })).body.sync.consent).toBe(true);
  if (opts.whatsapp) {
    const st = await u.c.post('/api/alertas/whatsapp/iniciar', { celular: '(21) 98888-7777', optIn: true });
    expect(st.status).toBe(200);
    const code = [...phoneOutbox].reverse().find((m) => m.to === '5521988887777')!.code;
    const ok = await u.c.post('/api/alertas/whatsapp/confirmar', { code });
    expect(ok.body.whatsapp.connected).toBe(true);
  }
  return u;
}

const syncBody = (o: Partial<{ month: string; spentCents: number; spentByCategory: Record<string, number>; bills: any[]; installments: any[] }> = {}) => ({
  month: today.slice(0, 7), spentCents: 0, spentByCategory: {}, bills: [], installments: [], ...o,
});

describe('conectar o WhatsApp (opt-in + código)', () => {
  it('exige opt-in explícito e código correto; pode desconectar', async () => {
    const u = await signup(app);
    expect((await u.c.post('/api/alertas/whatsapp/iniciar', { celular: '(21) 97777-1111' })).status).toBe(400);
    expect((await u.c.post('/api/alertas/whatsapp/iniciar', { celular: '(21) 97777-1111', optIn: false })).status).toBe(400);
    expect((await u.c.put('/api/alertas/config', { channels: { whatsapp: true } })).status).toBe(400);
    const r = await u.c.post('/api/alertas/whatsapp/iniciar', { celular: '(21) 97777-1111', optIn: true });
    expect(r.body.phone).toBe('(21) 9****-1111');
    expect((await u.c.post('/api/alertas/whatsapp/iniciar', { celular: '(21) 97777-1111', optIn: true })).status).toBe(429); // espera para reenviar
    const bad = await u.c.post('/api/alertas/whatsapp/confirmar', { code: '000000' === phoneOutbox.at(-1)!.code ? '111111' : '000000' });
    expect(bad.status).toBe(400);
    const ok = await u.c.post('/api/alertas/whatsapp/confirmar', { code: phoneOutbox.at(-1)!.code });
    expect(ok.body.whatsapp).toMatchObject({ connected: true, phone: '(21) 9****-1111' });
    expect(ok.body.channels.whatsapp).toBe(true);
    const off = await u.c.agent.delete('/api/alertas/whatsapp').set({ 'X-Requested-With': 'kofre', 'X-CSRF-Token': u.c.csrf });
    expect(off.body.whatsapp.connected).toBe(false);
    expect(off.body.channels.whatsapp).toBe(false);
  });

  it('pode usar o celular já confirmado no cadastro, com opt-in', async () => {
    const u = await signup(app);
    const r = await u.c.post('/api/alertas/whatsapp/usar-cadastro', { optIn: true });
    expect(r.body.whatsapp.connected).toBe(true);
  });
});

describe('sincronização mínima com consentimento', () => {
  it('sem consentimento não sincroniza; campos além do mínimo são recusados; retirar o consentimento apaga tudo', async () => {
    const u = await signup(app);
    expect((await u.c.put('/api/alertas/sync', syncBody())).status).toBe(409);
    await u.c.post('/api/alertas/consentimento', { aceito: true });
    const extra = await u.c.put('/api/alertas/sync', { ...syncBody(), incomes: [{ x: 1 }] });
    expect(extra.status).toBe(400);
    const withLine = await u.c.put('/api/alertas/sync', syncBody({ bills: [{ localId: '1', description: 'Luz', totalCents: 100, createdAt: Date.now(), boletoLine: '123' }] }));
    expect(withLine.status).toBe(400);
    const ok = await u.c.put('/api/alertas/sync', syncBody({
      bills: [{ localId: '1', description: 'Luz', totalCents: 15000, hasBoleto: true, createdAt: Date.now() }],
      installments: [{ localId: '10', billLocalId: '1', description: 'Luz', amountCents: 15000, dueDate: plus(10), paid: false }],
    }));
    expect(ok.status).toBe(200);
    expect(await prisma.syncedInstallment.count({ where: { userId: u.me.user.id } })).toBe(1);
    await u.c.post('/api/alertas/consentimento', { aceito: false });
    expect(await prisma.syncedInstallment.count({ where: { userId: u.me.user.id } })).toBe(0);
    expect(await prisma.syncedBill.count({ where: { userId: u.me.user.id } })).toBe(0);
  });

  it('assinatura vencida não sincroniza (402)', async () => {
    const u = await ready();
    await prisma.subscription.update({ where: { userId: u.me.user.id }, data: { validUntil: new Date(Date.now() - 1000) } });
    expect((await u.c.put('/api/alertas/sync', syncBody())).status).toBe(402);
  });
});

describe('avisos', () => {
  it('vence em 3 dias e vence hoje, por e-mail e WhatsApp (template), uma vez por conta/tipo/dia', async () => {
    const u = await ready({ whatsapp: true });
    await u.c.put('/api/alertas/sync', syncBody({
      bills: [{ localId: '1', description: 'Internet', totalCents: 9990, createdAt: Date.now() - 10 * DAY }],
      installments: [
        { localId: '1:1', billLocalId: '1', description: 'Internet', amountCents: 9990, dueDate: plus(3), paid: false },
        { localId: '1:2', billLocalId: '1', description: 'Água', amountCents: 5000, dueDate: today, paid: false },
        { localId: '1:3', billLocalId: '1', description: 'Paga', amountCents: 5000, dueDate: today, paid: true },
        { localId: '1:4', billLocalId: '1', description: 'Longe', amountCents: 5000, dueDate: plus(9), paid: false },
      ],
    }));
    // a sincronização já dispara os avisos fora do horário de silêncio (hora real); zera para medir só a rodada abaixo
    await prisma.alertLog.deleteMany({ where: { userId: u.me.user.id } });
    outbox.length = 0; waSent = [];
    const r1 = await processUser(u.me.user.id, NOON);
    const logs = await prisma.alertLog.findMany({ where: { userId: u.me.user.id } });
    expect(logs.map((l) => `${l.type}:${l.refId}`).sort()).toEqual(['VENCE_EM_BREVE:1:1', 'VENCE_HOJE:1:2']);
    expect(logs.every((l) => l.status === 'ENVIADO' && l.channels === 'email,whatsapp')).toBe(true);
    const r2 = await processUser(u.me.user.id, NOON);
    expect(r2.enviados).toBe(0);
    expect(await prisma.alertLog.count({ where: { userId: u.me.user.id } })).toBe(2);
    expect(r1.enviados + r2.enviados).toBeLessThanOrEqual(2);
    // conteúdo
    const tpl = waSent.find((b) => b.template.name === 'kofre_conta_vence');
    expect(tpl).toBeTruthy();
    expect(tpl.to).toBe('5521988887777');
    expect(tpl.template.language.code).toBe('pt_BR');
    expect(tpl.template.components[0].parameters.map((p: any) => p.text)).toEqual(['Pessoa', 'Internet', 'R$ 99,90', plus(3).split('-').reverse().join('/'), 'em 3 dias']);
    expect(waSent.some((b) => b.template.name === 'kofre_conta_vence_hoje')).toBe(true);
    // 2.8.0: os dois avisos vão num e-mail só (resumo), com as duas contas e o total
    const mails = outbox.filter((m) => m.kind === 'alerta');
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toBe('Resumo do Kofre: 2 contas para pagar');
    expect(mails[0].text).toMatch(/Água/);
    expect(mails[0].text).toMatch(/Internet/);
    expect(mails[0].text).toMatch(/Total a pagar: R\$\s?149,90/);
  });

  it('dias antes configurável e "no dia" desligável; só e-mail quando WhatsApp não conectado', async () => {
    const u = await ready();
    await u.c.put('/api/alertas/config', { alerts: { dueDaysBefore: 5, dueOnDay: false } });
    await u.c.put('/api/alertas/sync', syncBody({
      bills: [{ localId: '7', description: 'Cartão', totalCents: 1000, createdAt: Date.now() - 10 * DAY }],
      installments: [
        { localId: '7:1', billLocalId: '7', description: 'Cartão', amountCents: 1000, dueDate: plus(5), paid: false },
        { localId: '7:2', billLocalId: '7', description: 'Hoje', amountCents: 1000, dueDate: today, paid: false },
        { localId: '7:3', billLocalId: '7', description: 'Três', amountCents: 1000, dueDate: plus(3), paid: false },
      ],
    }));
    waSent = [];
    await processUser(u.me.user.id, NOON);
    const logs = await prisma.alertLog.findMany({ where: { userId: u.me.user.id } });
    // 7:1 (5 dias) + 7:3 (dentro da janela, recuperação), nunca o "vence hoje"
    expect(logs.map((l) => `${l.type}:${l.refId}`).sort()).toEqual(['VENCE_EM_BREVE:7:1', 'VENCE_EM_BREVE:7:3']);
    expect(logs.every((l) => l.channels === 'email')).toBe(true);
    expect(waSent).toHaveLength(0);
    expect((await u.c.put('/api/alertas/config', { alerts: { dueDaysBefore: 0 } })).status).toBe(400);
  });

  it('boleto novo cadastrado avisa uma vez', async () => {
    const u = await ready();
    const body = syncBody({
      bills: [{ localId: '9', description: 'Boleto IPTU', totalCents: 30000, hasBoleto: true, createdAt: Date.now() }, { localId: '8', description: 'Sem boleto', totalCents: 100, hasBoleto: false, createdAt: Date.now() }],
      installments: [{ localId: '9:1', billLocalId: '9', description: 'Boleto IPTU', amountCents: 30000, dueDate: plus(20), paid: false }],
    });
    await u.c.put('/api/alertas/sync', body);
    await u.c.put('/api/alertas/sync', body);
    await processUser(u.me.user.id, NOON);
    await processUser(u.me.user.id, NOON);
    const logs = await prisma.alertLog.findMany({ where: { userId: u.me.user.id, type: 'BOLETO_NOVO' } });
    expect(logs.map((l) => l.refId)).toEqual(['9']);
  });

  it('limite de gastos: 80% e depois 100% (geral e por categoria), uma vez por mês', async () => {
    const u = await ready();
    await u.c.put('/api/alertas/config', { limits: { monthlyCents: 100000, byCategory: { Mercado: 20000 } } });
    await u.c.put('/api/alertas/sync', syncBody({ spentCents: 85000, spentByCategory: { Mercado: 10000 } }));
    await processUser(u.me.user.id, NOON);
    let logs = await prisma.alertLog.findMany({ where: { userId: u.me.user.id } });
    expect(logs.map((l) => `${l.type}:${l.refId}`)).toEqual([`LIMITE_80:geral:${today.slice(0, 7)}`]);
    await u.c.put('/api/alertas/sync', syncBody({ spentCents: 120000, spentByCategory: { Mercado: 25000 } }));
    await processUser(u.me.user.id, NOON);
    await processUser(u.me.user.id, NOON);
    logs = await prisma.alertLog.findMany({ where: { userId: u.me.user.id }, orderBy: { createdAt: 'asc' } });
    expect(logs.map((l) => `${l.type}:${l.refId.split(':').slice(0, -1).join(':')}`).sort()).toEqual(['LIMITE_100:cat:Mercado', 'LIMITE_100:geral', 'LIMITE_80:geral']);
    expect(outbox.some((m) => /Limite de gastos geral ultrapassado/.test(m.subject + m.text))).toBe(true);
    const v = await u.c.get('/api/alertas');
    expect(v.body.spent.cents).toBe(120000);
    expect(v.body.limits).toEqual({ monthlyCents: 100000, byCategory: { Mercado: 20000 } });
  });

  it('horário de silêncio, assinatura vencida e agendador', async () => {
    const u = await ready();
    await u.c.put('/api/alertas/sync', syncBody({
      bills: [{ localId: '5', description: 'Gás', totalCents: 1000, createdAt: Date.now() - 10 * DAY }],
      installments: [{ localId: '5:1', billLocalId: '5', description: 'Gás', amountCents: 1000, dueDate: today, paid: false }],
    }));
    await prisma.alertLog.deleteMany({ where: { userId: u.me.user.id } });
    const night = new Date(`${today}T02:00:00Z`); // 23h do dia anterior em Brasília
    expect((await tickAlerts(night)).quiet).toBe(true);
    await prisma.subscription.update({ where: { userId: u.me.user.id }, data: { validUntil: new Date(NOON.getTime() - 1000) } });
    await processUser(u.me.user.id, NOON);
    expect(await prisma.alertLog.count({ where: { userId: u.me.user.id } })).toBe(0);
    await prisma.subscription.update({ where: { userId: u.me.user.id }, data: { validUntil: new Date(NOON.getTime() + 5 * DAY) } });
    const t = await tickAlerts(NOON);
    expect(t.usuarios).toBeGreaterThan(0);
    expect(await prisma.alertLog.count({ where: { userId: u.me.user.id, type: 'VENCE_HOJE' } })).toBe(1);
  });

  it('2.8.0: várias contas no mesmo dia viram UM resumo no WhatsApp', () => {
    const mk = (desc: string, cents: number, due: string, days: number, type: any = 'VENCE_EM_BREVE') =>
      ({ type, refId: desc, day: '2026-12-05', subject: '', title: '', lines: [], template: { name: '', params: [] }, item: { desc, cents, due, days } });
    const d = digest([mk('Internet', 10000, '2026-12-20', 15), mk('Balé', 10000, '2026-12-20', 15), mk('Luz', 5000, '2026-12-05', 0, 'VENCE_HOJE'), mk('Água', 2800, '2026-12-08', 3)] as any, 'Mayck Silva', '2026-12-05');
    expect(d.subject).toBe('Resumo do Kofre: 4 contas para pagar');
    expect(d.total).toBe(27800);
    const txt = alertText(d);
    expect(txt.match(/Minha Caixa Kofre/g)).toHaveLength(1);
    expect(txt.match(/Responda SAIR/g)).toHaveLength(1);
    expect(txt.indexOf('Vencem hoje')).toBeLessThan(txt.indexOf('em 3 dias, em 08/12/2026'));
    expect(txt.indexOf('08/12/2026')).toBeLessThan(txt.indexOf('em 15 dias, em 20/12/2026'));
    expect(txt).toMatch(/Subtotal: \*R\$\s?200,00\*/);
    expect(txt).toMatch(/Total a pagar: R\$\s?278,00/);
  });

  it('utilitário de datas', () => {
    expect(daysBetween('2026-11-29', '2026-12-02')).toBe(3);
    expect(spDate(new Date('2026-11-30T02:30:00Z'))).toBe('2026-11-29');
  });
});
