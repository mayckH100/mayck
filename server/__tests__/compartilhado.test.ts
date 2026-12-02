import './env.js';
import { describe, it, expect } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../db.js';
import { outbox } from '../lib/mailer.js';
import { generatePassword, loginBase } from '../compartilhado/routes.js';
import { Client, signup } from './helpers.js';

const app = createApp({ staticDir: null });

async function login(identifier: string, password: string) {
  const c = new Client(app);
  const r = await c.post('/api/auth/login', { identifier, password });
  c.csrf = r.body?.csrfToken ?? '';
  return { c, r };
}

async function ownerWithInvite(name = 'Maria da Silva', extra: object = {}) {
  const owner = await signup(app, { name: 'Dono Teste' });
  expect((await owner.c.post('/api/compartilhado/ativar')).status).toBe(201);
  const inv = await owner.c.post('/api/compartilhado/convites', { name, ...extra });
  expect(inv.status).toBe(201);
  return { owner, inv: inv.body as { member: { id: string; name: string; login: string }; credentials: { login: string; password: string; appUrl: string } } };
}

describe('login e senha gerados', () => {
  it('login nome.sobrenome sem acento; senha legível de 10 caracteres', () => {
    expect(loginBase('Maria José da Conceição')).toBe('maria.conceicao');
    expect(loginBase('Ana')).toBe('ana');
    expect(loginBase('123')).toBe('membro');
    for (let i = 0; i < 50; i++) {
      const p = generatePassword();
      expect(p).toHaveLength(10);
      expect(p).not.toMatch(/[0O1lI]/);
      expect(p).toMatch(/[a-z]/); expect(p).toMatch(/[A-Z]/); expect(p).toMatch(/\d/);
    }
  });
});

describe('Compartilhar com parceiro/família', () => {
  it('só por convite: sem grupo, nada de sincronizar; convidar exige ser dono', async () => {
    const { c } = await signup(app);
    expect((await c.get('/api/compartilhado')).body).toEqual({ household: null });
    expect((await c.get('/api/compartilhado/sync')).status).toBe(403);
    expect((await c.post('/api/compartilhado/sync', { changes: [] })).status).toBe(403);
    expect((await c.post('/api/compartilhado/convites', { name: 'Fulano' })).status).toBe(403);
    expect((await new Client(app).get('/api/compartilhado')).status).toBe(401);
  });

  it('convite cria a conta com login e senha; convidado entra, vê o grupo e usa a assinatura do dono', async () => {
    const { owner, inv } = await ownerWithInvite('Maria da Silva');
    expect(inv.credentials.login).toMatch(/^maria\.silva\.\d{3}$/);
    expect(inv.credentials.password).toHaveLength(10);
    expect(inv.credentials.appUrl).toBe('https://kofre.exemplo.com');
    const u = await prisma.user.findUniqueOrThrow({ where: { login: inv.credentials.login } });
    expect(u.passwordHash).not.toContain(inv.credentials.password);
    expect(u.mustChangePassword).toBe(true);
    // a senha não aparece de novo na lista
    const view = await owner.c.get('/api/compartilhado');
    expect(JSON.stringify(view.body)).not.toContain(inv.credentials.password);
    expect(view.body.household.members.map((m: any) => [m.role, m.name])).toEqual([['dono', 'Dono Teste'], ['membro', 'Maria da Silva']]);

    const { c, r } = await login(inv.credentials.login, inv.credentials.password);
    expect(r.status).toBe(200);
    expect(r.body.user.email).toBe(''); // e-mail interno não aparece
    expect(r.body.user.mustChangePassword).toBe(true);
    expect(r.body.household).toMatchObject({ role: 'membro', ownerName: 'Dono Teste' });
    expect(r.body.subscription).toMatchObject({ status: 'TRIAL', active: true, source: 'MEMBRO', sharedBy: 'Dono Teste' });
    expect((await c.get('/api/compartilhado')).body.household.role).toBe('membro');
    // membro não convida, não paga e não remove
    expect((await c.post('/api/compartilhado/convites', { name: 'Outro' })).status).toBe(403);
    expect((await c.post('/api/billing/checkout')).status).toBe(400);
    expect((await c.post('/api/compartilhado/ativar')).status).toBe(409);
    // login também aceita maiúsculas
    expect((await login(inv.credentials.login.toUpperCase(), inv.credentials.password)).r.status).toBe(200);
    // troca de senha tira o aviso
    expect((await c.post('/api/perfil/senha', { atual: inv.credentials.password, nova: 'minha-senha-nova' })).status).toBe(200);
    expect((await c.get('/api/auth/me')).body.user.mustChangePassword).toBe(false);
  });

  it('acesso do membro segue a assinatura do dono (vencida → 402)', async () => {
    const { owner, inv } = await ownerWithInvite('João Souza');
    const { c } = await login(inv.credentials.login, inv.credentials.password);
    await prisma.subscription.update({ where: { userId: owner.me.user.id }, data: { validUntil: new Date(Date.now() - 1000) } });
    expect((await c.get('/api/auth/me')).body.subscription).toMatchObject({ status: 'VENCIDA', active: false, sharedBy: 'Dono Teste' });
    expect((await c.get('/api/compartilhado/sync')).status).toBe(402);
    await prisma.subscription.update({ where: { userId: owner.me.user.id }, data: { validUntil: new Date(Date.now() + 86400000), status: 'ATIVA' } });
    expect((await c.get('/api/compartilhado/sync')).status).toBe(200);
    // membro não ganha assinatura própria
    expect(await prisma.subscription.findUnique({ where: { userId: (await prisma.user.findUniqueOrThrow({ where: { login: inv.credentials.login } })).id } })).toBeNull();
  });

  it('convite com e-mail: entra pelo e-mail ou pelo login; e-mail já cadastrado é recusado', async () => {
    const { owner, inv } = await ownerWithInvite('Bia Lima', { email: 'bia.convite@exemplo.com', phone: '(11) 98888-7777' });
    expect((await login('bia.convite@exemplo.com', inv.credentials.password)).r.status).toBe(200);
    expect((await login(inv.credentials.login, inv.credentials.password)).r.status).toBe(200);
    const list = (await owner.c.get('/api/compartilhado')).body.household.members;
    expect(list[1]).toMatchObject({ email: 'bia.convite@exemplo.com', phone: '5511988887777' });
    const dup = await owner.c.post('/api/compartilhado/convites', { name: 'Outra', email: 'bia.convite@exemplo.com' });
    expect(dup.status).toBe(409);
    expect((await owner.c.post('/api/compartilhado/convites', { name: 'Outra', phone: '123' })).status).toBe(400);
  });

  it('nenhum e-mail sai para o endereço interno do convidado', async () => {
    const { inv } = await ownerWithInvite('Caio Prado');
    const before = outbox.length;
    await new Client(app).post('/api/auth/forgot', { identifier: inv.credentials.login });
    expect(outbox.length).toBe(before);
  });

  it('sincroniza: envio e busca, última gravação vence, lápide e paginação por data', async () => {
    const { owner, inv } = await ownerWithInvite('Duda Reis');
    const { c: member } = await login(inv.credentials.login, inv.credentials.password);
    const t0 = Date.now();
    const push1 = await owner.c.post('/api/compartilhado/sync', { changes: [
      { table: 'bills', uuid: 'bill-aaaaaaaa', updatedAt: t0, data: { description: 'Aluguel', totalCents: 150000 } },
      { table: 'installments', uuid: 'bill-aaaaaaaa:m1', updatedAt: t0, data: { billUuid: 'bill-aaaaaaaa', number: 1, total: 0 } },
    ] });
    expect(push1.body.applied).toBe(2);
    const pull = await member.get('/api/compartilhado/sync');
    expect(pull.status).toBe(200);
    expect(pull.body.records.map((r: any) => [r.table, r.uuid, r.deleted])).toEqual([['bills', 'bill-aaaaaaaa', false], ['installments', 'bill-aaaaaaaa:m1', false]]);
    expect(pull.body.records[0]).toMatchObject({ data: { description: 'Aluguel' }, updatedAt: t0, updatedBy: owner.me.user.id });
    const cursor = pull.body.cursor;

    // gravação mais antiga não sobrescreve; mais nova sim
    expect((await member.post('/api/compartilhado/sync', { changes: [{ table: 'bills', uuid: 'bill-aaaaaaaa', updatedAt: t0 - 10, data: { description: 'Velha' } }] })).body.applied).toBe(0);
    expect((await member.post('/api/compartilhado/sync', { changes: [{ table: 'bills', uuid: 'bill-aaaaaaaa', updatedAt: t0 + 10, data: { description: 'Aluguel apto' } }] })).body.applied).toBe(1);
    const p2 = await owner.c.get(`/api/compartilhado/sync?since=${encodeURIComponent(cursor)}`);
    expect(p2.body.records.find((r: any) => r.uuid === 'bill-aaaaaaaa')).toMatchObject({ data: { description: 'Aluguel apto' }, updatedBy: expect.any(String) });
    // exclusão vira lápide
    await owner.c.post('/api/compartilhado/sync', { changes: [{ table: 'installments', uuid: 'bill-aaaaaaaa:m1', updatedAt: t0 + 20, deleted: true }] });
    const p3 = await member.get('/api/compartilhado/sync');
    expect(p3.body.records.find((r: any) => r.uuid === 'bill-aaaaaaaa:m1')).toMatchObject({ deleted: true, data: null });
    // tabela desconhecida e uuid estranho são recusados
    expect((await owner.c.post('/api/compartilhado/sync', { changes: [{ table: 'settings', uuid: 'xxxxxxxxxx', updatedAt: 1, data: {} }] })).status).toBe(400);
    expect((await owner.c.post('/api/compartilhado/sync', { changes: [{ table: 'bills', uuid: '../../etc', updatedAt: 1, data: {} }] })).status).toBe(400);
    // outro grupo não vê nada
    const other = await signup(app);
    await other.c.post('/api/compartilhado/ativar');
    expect((await other.c.get('/api/compartilhado/sync')).body.records).toEqual([]);
  });

  it('comprovante em base64 até ~1,5 MB passa pelo limite de JSON da sincronização', async () => {
    const { owner } = await ownerWithInvite('Eva Matos');
    const b64 = Buffer.alloc(1_400_000, 7).toString('base64');
    const r = await owner.c.post('/api/compartilhado/sync', { changes: [{ table: 'receipts', uuid: 'rcpt-12345678', updatedAt: Date.now(), data: { mime: 'image/jpeg', name: 'c.jpg', size: 1_400_000, data: b64 } }] });
    expect(r.status).toBe(200);
    expect(r.body.applied).toBe(1);
  });

  it('gerar nova senha derruba a antiga; remover acesso desativa a conta na hora', async () => {
    const { owner, inv } = await ownerWithInvite('Gil Antunes');
    const { c: member } = await login(inv.credentials.login, inv.credentials.password);
    const np = await owner.c.post(`/api/compartilhado/membros/${inv.member.id}/senha`);
    expect(np.status).toBe(200);
    expect(np.body.credentials.password).not.toBe(inv.credentials.password);
    expect((await member.get('/api/auth/me')).status).toBe(401); // sessões encerradas
    expect((await login(inv.credentials.login, inv.credentials.password)).r.status).toBe(401);
    const { c: again, r } = await login(inv.credentials.login, np.body.credentials.password);
    expect(r.status).toBe(200);

    const rm = await owner.c.del(`/api/compartilhado/membros/${inv.member.id}`);
    expect(rm.status).toBe(200);
    expect(rm.body.household.members).toHaveLength(1);
    expect((await again.get('/api/auth/me')).status).toBe(401);
    expect((await again.get('/api/compartilhado/sync')).status).toBe(401);
    expect((await login(inv.credentials.login, np.body.credentials.password)).r.status).toBe(401);
  });

  it('dono não remove a si mesmo; outro dono não mexe no grupo alheio; parar de compartilhar apaga a cópia', async () => {
    const { owner, inv } = await ownerWithInvite('Hugo Neves');
    const view = (await owner.c.get('/api/compartilhado')).body.household;
    const self = view.members.find((m: any) => m.role === 'dono');
    const del = (c: Client, url: string) => c.del(url);
    expect((await del(owner.c, `/api/compartilhado/membros/${self.id}`)).status).toBe(400);
    const stranger = await signup(app);
    await stranger.c.post('/api/compartilhado/ativar');
    expect((await del(stranger.c, `/api/compartilhado/membros/${inv.member.id}`)).status).toBe(404);
    await owner.c.post('/api/compartilhado/sync', { changes: [{ table: 'bills', uuid: 'bill-zzzzzzzz', updatedAt: Date.now(), data: {} }] });
    expect((await del(owner.c, '/api/compartilhado')).body).toEqual({ household: null });
    expect(await prisma.sharedRecord.count({ where: { householdId: view.id } })).toBe(0);
    expect((await login(inv.credentials.login, inv.credentials.password)).r.status).toBe(401);
    expect((await owner.c.get('/api/compartilhado')).body).toEqual({ household: null });
  });
});
