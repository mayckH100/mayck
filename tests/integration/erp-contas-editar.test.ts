import { describe, it, expect, beforeAll } from 'vitest';
import { registerClient, Client } from '../helpers.js';

describe('ERP · editar e excluir contas (v1.64.0)', () => {
  let c: Client;
  beforeAll(async () => { c = await registerClient(); });

  it('edita nome, banco, saldo inicial e desativa; exclui só conta sem movimentação', async () => {
    const a = (await c.post('/api/erp/financeiro/contas', { nome: 'Itau errado', tipo: 'BANCO', banco: 'Itaú', saldoInicialCents: 7000 })).body;
    const b = (await c.post('/api/erp/financeiro/contas', { nome: 'Caixa loja', tipo: 'CAIXA', saldoInicialCents: 0 })).body;
    const ed = await c.put(`/api/erp/financeiro/contas/${a.id}`, { nome: 'Itaú PJ', tipo: 'BANCO', banco: 'Itaú', agencia: '0001', conta: '12345-6', chavePix: null, saldoInicialCents: 8000, ativa: false });
    expect(ed.status).toBe(200);
    let l = (await c.get('/api/erp/financeiro/contas')).body as any[];
    expect(l.find((x) => x.id === a.id)).toMatchObject({ nome: 'Itaú PJ', agencia: '0001', saldoCents: 8000, ativa: false });

    // com movimentação: transferência cria lançamentos → não pode excluir
    expect((await c.post('/api/erp/financeiro/transferencias', { deContaId: a.id, paraContaId: b.id, valorCents: 1000 })).status).toBeLessThan(300);
    const r1 = await c.del(`/api/erp/financeiro/contas/${a.id}`);
    expect(r1.status).toBe(400);
    expect(r1.body.error).toMatch(/movimentações/);

    const n = (await c.post('/api/erp/financeiro/contas', { nome: 'Sem uso', tipo: 'BANCO' })).body;
    expect((await c.del(`/api/erp/financeiro/contas/${n.id}`)).status).toBe(200);
    l = (await c.get('/api/erp/financeiro/contas')).body as any[];
    expect(l.some((x) => x.id === n.id)).toBe(false);
    expect((await c.del(`/api/erp/financeiro/contas/${n.id}`)).status).toBe(404);
  });
});
