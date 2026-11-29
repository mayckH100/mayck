/** v1.59.0 — Pix no balcão: QR Code com a chave da empresa e o valor da venda. */
import { describe, it, expect, beforeAll } from 'vitest';
import { registerClient, Client } from '../helpers.js';

describe('ERP · Pix no balcão (v1.59.0)', () => {
  let owner: Client;
  beforeAll(async () => { owner = await registerClient(); });

  it('sem chave: avisa para cadastrar', async () => {
    expect((await owner.get('/api/erp/vendas/balcao/pix/config')).body.configurado).toBe(false);
    const r = await owner.get('/api/erp/vendas/balcao/pix?valorCents=2500');
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('chave Pix');
  });

  it('usa a chave de uma conta do Financeiro quando não há chave da empresa', async () => {
    expect((await owner.post('/api/erp/financeiro/contas', { nome: 'Itaú', tipo: 'BANCO', chavePix: 'loja@exemplo.com.br' })).status).toBe(201);
    const r = await owner.get('/api/erp/vendas/balcao/pix?valorCents=2500');
    expect(r.status).toBe(200);
    expect(r.body.codigo).toContain('loja@exemplo.com.br');
    expect(r.body.codigo).toContain('540525.00');
    expect(r.body.png).toMatch(/^data:image\/png;base64,/);
  });

  it('cadastra a chave da empresa e gera o QR com ela', async () => {
    const s = await owner.put('/api/erp/vendas/balcao/pix/config', { keyType: 'email', key: 'pix@empresa.com.br', name: 'Loja Teste', city: 'Carapicuiba' });
    expect(s.status).toBe(200);
    const c = (await owner.get('/api/erp/vendas/balcao/pix/config')).body;
    expect(c).toMatchObject({ configurado: true, chave: 'pix@empresa.com.br', origem: 'empresa' });
    const r = await owner.get('/api/erp/vendas/balcao/pix?valorCents=1990');
    expect(r.body.codigo).toContain('pix@empresa.com.br');
    expect(r.body.codigo).toContain('540519.90');
    expect(r.body.codigo).toMatch(/6304[0-9A-F]{4}$/);
  });

  it('valor inválido é recusado', async () => {
    expect((await owner.get('/api/erp/vendas/balcao/pix?valorCents=0')).status).toBe(400);
  });
});
