/** v1.58.0 — etiqueta da balança no balcão (qualquer marca): EAN-13 com 2 na frente → produto + peso. */
import { describe, it, expect, beforeAll } from 'vitest';
import { registerClient, Client } from '../helpers.js';

const comDv = (doze: string) => { const s = [...doze].reduce((a, d, i) => a + Number(d) * (i % 2 ? 3 : 1), 0); return doze + ((10 - (s % 10)) % 10); };

describe('ERP · balança no balcão (v1.58.0)', () => {
  let owner: Client; let queijo: any;
  beforeAll(async () => {
    owner = await registerClient();
    const dep = (await owner.post('/api/erp/estoque/depositos', { nome: 'Loja', enderecos: ['A-01'] })).body;
    queijo = (await owner.post('/api/erp/produtos', { sku: '0123', nome: 'Queijo minas', unidade: 'KG', precoBaseCents: 3980 })).body;
    expect((await owner.post('/api/erp/estoque/entrada', { produtoId: queijo.id, enderecoId: dep.enderecos[0].id, qtdMil: 10_000, custoUnitCents: 2000 })).status).toBe(201);
  });

  it('etiqueta com preço total: calcula o peso pelo preço do quilo', async () => {
    const r = await owner.get(`/api/erp/vendas/balcao/ler?codigo=${comDv('201230001990')}`);
    expect(r.status).toBe(200);
    expect(r.body.produto.id).toBe(queijo.id);
    expect(r.body.balanca).toMatchObject({ qtdMil: 500, valor: 1990, tipoValor: 'PRECO' });
  });

  it('etiqueta com peso, depois de mudar a regra', async () => {
    expect((await owner.put('/api/erp/produtos/config', { balancaValor: 'PESO' })).status).toBe(200);
    const r = await owner.get(`/api/erp/vendas/balcao/ler?codigo=${comDv('201230001250')}`);
    expect(r.body.balanca).toMatchObject({ qtdMil: 1250, tipoValor: 'PESO' });
  });

  it('código da etiqueta sem produto: avisa para cadastrar', async () => {
    const r = await owner.get(`/api/erp/vendas/balcao/ler?codigo=${comDv('299990001990')}`);
    expect(r.status).toBe(404);
    expect(r.body.error).toContain('balança');
  });
});
