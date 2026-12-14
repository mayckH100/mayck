/** v1.66.1 — PUT/PATCH parcial não zera os campos que não foram enviados (zod 4 aplicava os .default() do partial). */
import { describe, it, expect, beforeAll } from 'vitest';
import { registerClient, Client } from '../helpers.js';
import { toLocalIso } from '../../server/agenda/time.js';

const localIn = (min: number) => toLocalIso(new Date(Date.now() + min * 60_000), 'America/Sao_Paulo');
const isoMais = (d: number) => { const x = new Date(); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };

describe('v1.66.1: PUT parcial mantém os campos não enviados', () => {
  let rotas: Client; let erp: Client;
  beforeAll(async () => { rotas = await registerClient({ app: 'rotas' }); erp = await registerClient(); });

  it('MCK ROTAS: veículo, motorista e local', async () => {
    const v = (await rotas.post('/api/rotas/veiculos', { placa: 'PAR1A23', tipo: 'CAMINHAO', combustivel: 'DIESEL', hodometro: 12345, observacao: 'baú' })).body;
    const vu = await rotas.put(`/api/rotas/veiculos/${v.id}`, { status: 'MANUTENCAO' });
    expect(vu.status, JSON.stringify(vu.body)).toBe(200);
    expect(vu.body).toMatchObject({ status: 'MANUTENCAO', tipo: 'CAMINHAO', combustivel: 'DIESEL', hodometro: 12345, observacao: 'baú' });

    const m = (await rotas.post('/api/rotas/motoristas', { nome: 'João Teste', telefone: '11999990000', dependentes: 2, observacao: 'noturno' })).body;
    const mu = await rotas.put(`/api/rotas/motoristas/${m.id}`, { status: 'INATIVO' });
    expect(mu.status, JSON.stringify(mu.body)).toBe(200);
    expect(mu.body).toMatchObject({ status: 'INATIVO', telefone: '11999990000', dependentes: 2, observacao: 'noturno' });

    const l = (await rotas.post('/api/rotas/locais', { nome: 'CD Teste', papel: 'ORIGEM', contato: 'Ana', instrucoes: 'doca 3' })).body;
    const lu = await rotas.put(`/api/rotas/locais/${l.id}`, { telefone: '1133334444' });
    expect(lu.status, JSON.stringify(lu.body)).toBe(200);
    expect(lu.body).toMatchObject({ papel: 'ORIGEM', contato: 'Ana', instrucoes: 'doca 3', telefone: '1133334444' });
  });

  it('Agenda: concluir uma TAREFA não vira REUNIÃO', async () => {
    const t = await erp.post('/api/agenda', { force: true, kind: 'TASK', title: 'Tarefa parcial', start: localIn(3000) });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    const u = await erp.patch(`/api/agenda/${t.body.id}`, { status: 'DONE' });
    expect(u.status, JSON.stringify(u.body)).toBe(200);
    expect(u.body).toMatchObject({ kind: 'TASK', status: 'DONE' });
  });

  it('ERP: documento da empresa mantém nome, órgão, observação e aviso', async () => {
    const c = await erp.post('/api/erp/empresa/documentos', { tipo: 'ALVARA', nome: 'Alvará da loja', orgao: 'Prefeitura', observacao: 'renovar cedo', avisoDias: 60, vencimento: isoMais(200) });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const u = await erp.put(`/api/erp/empresa/documentos/${c.body.id}`, { numero: 'A-1' });
    expect(u.status, JSON.stringify(u.body)).toBe(200);
    expect(u.body).toMatchObject({ numero: 'A-1', nome: 'Alvará da loja', orgao: 'Prefeitura', observacao: 'renovar cedo', avisoDias: 60 });
  });
});

describe('v1.66.1: robustez e fuso', () => {
  it('webhook da Cloud API: erro de banco responde 500 em vez de derrubar o processo', async () => {
    const { prisma, app } = await import('../helpers.js');
    const request = (await import('supertest')).default;
    const { vi } = await import('vitest');
    const spy = vi.spyOn(prisma.channel, 'findUnique').mockRejectedValueOnce(new Error('db fora'));
    const r = await request(app).get('/api/webhooks/whatsapp/qualquer?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1');
    spy.mockRestore();
    expect(r.status).toBe(500);
  });

  it('auditar (ERP) nunca rejeita quando o log falha', async () => {
    const { prisma } = await import('../helpers.js');
    const { vi } = await import('vitest');
    const { auditar } = await import('../../server/erp/shared/auditoria.js');
    const spy = vi.spyOn(prisma.auditLog, 'create').mockRejectedValueOnce(new Error('db fora'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(auditar({ auth: { orgId: 'x', userId: 'y' } } as any, 'teste', 'x', '1')).resolves.toBeUndefined();
    spy.mockRestore(); err.mockRestore();
  });

  it('financeiro: "hoje" é a data de Brasília (21h30 de 13/12 ainda é 13/12)', async () => {
    const { hojeLocalDa } = await import('../../server/erp/financeiro/financeiro.routes.js');
    const c = await registerClient();
    expect(await hojeLocalDa(c.me.org.id, new Date('2026-12-14T00:30:00Z'))).toBe('2026-12-13');
    expect(await hojeLocalDa(c.me.org.id, new Date('2026-12-14T03:30:00Z'))).toBe('2026-12-14');
  });
});
