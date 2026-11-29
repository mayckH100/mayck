/**
 * v1.57.0: "Cancelar venda" para pedido já faturado/entregue (ex.: venda de balcão).
 * Devolve o estoque, estorna o recebido, cancela o título; só gestor; NF-e autorizada bloqueia.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { registerClient, Client, prisma } from '../helpers.js';

describe('cancelar venda faturada/entregue', () => {
  let owner: Client; let orgId: string; let caneta: any; let end: string;

  beforeAll(async () => {
    owner = await registerClient();
    const dep = (await owner.post('/api/erp/estoque/depositos', { nome: 'Loja', enderecos: ['A-01'] })).body;
    end = dep.enderecos[0].id; orgId = dep.orgId;
    caneta = (await owner.post('/api/erp/produtos', { sku: 'CAN', nome: 'Caneta azul', precoBaseCents: 2500 })).body;
    expect((await owner.post('/api/erp/estoque/entrada', { produtoId: caneta.id, enderecoId: end, qtdMil: 10_000, custoUnitCents: 100 })).status).toBe(201);
    expect((await owner.post('/api/erp/vendas/caixa/abrir', { valorAberturaCents: 0 })).status).toBe(201);
  });

  const saldo = async () => (await prisma.erpMovimento.aggregate({ where: { orgId, produtoId: caneta.id }, _sum: { qtdMil: true } }))._sum.qtdMil;

  it('venda de balcão entregue: oferece "Cancelar venda", devolve estoque e estorna o dinheiro', async () => {
    const v = (await owner.post('/api/erp/vendas/balcao', { forma: 'DINHEIRO', itens: [{ produtoId: caneta.id, qtdMil: 1_000 }] })).body;
    expect(await saldo()).toBe(9_000);
    const ped = (await owner.get(`/api/erp/vendas/pedidos/${v.id}`)).body;
    expect(ped.statusOperacional).toBe('ENTREGUE');
    expect(ped.acoes).toContain('CANCELAR_VENDA');

    expect((await owner.post(`/api/erp/vendas/pedidos/${v.id}/acao`, { evento: 'CANCELAR_VENDA' })).status).toBe(400);
    const r = await owner.post(`/api/erp/vendas/pedidos/${v.id}/acao`, { evento: 'CANCELAR_VENDA', motivo: 'Cliente desistiu' });
    expect(r.status).toBe(200);
    expect(r.body.statusOperacional).toBe('CANCELADO');
    expect(r.body.acoes).toEqual([]);
    expect(await saldo()).toBe(10_000);
    // v1.57.1: volta para o mesmo lote/endereço, mas em quarentena (não fica disponível até a qualidade liberar).
    const sd = await prisma.erpSaldo.findFirstOrThrow({ where: { orgId, produtoId: caneta.id } });
    expect(sd.quarentenaMil).toBe(1_000);
    expect((await owner.get(`/api/erp/vendas/balcao/ler?codigo=CAN`)).body.produto.saldo.disponivelMil).toBe(9_000);
    const movQ = await prisma.erpMovimento.findFirst({ where: { orgId, produtoId: caneta.id, tipo: 'QUARENTENA', docId: v.id } });
    expect(movQ?.motivo).toContain('Cliente desistiu');

    const tits = await prisma.erpTitulo.findMany({ where: { orgId, docTipo: 'pedido_venda', docId: v.id } });
    expect(tits.length).toBeGreaterThan(0);
    expect(tits.every((t) => t.status === 'CANCELADO')).toBe(true);
    const lanc = await prisma.erpLancamento.aggregate({ where: { orgId, origemTipo: { in: ['baixa', 'estorno'] } }, _sum: { valorCents: true } });
    expect(lanc._sum.valorCents).toBe(0);
    // Cancelar de novo: recusado.
    expect((await owner.post(`/api/erp/vendas/pedidos/${v.id}/acao`, { evento: 'CANCELAR_VENDA', motivo: 'de novo' })).status).toBe(400);
  });

  it('NF-e autorizada bloqueia o cancelamento', async () => {
    const v = (await owner.post('/api/erp/vendas/balcao', { forma: 'DINHEIRO', itens: [{ produtoId: caneta.id, qtdMil: 1_000 }] })).body;
    const chave = '3'.repeat(44);
    await prisma.erpNfeSaida.create({ data: { orgId, pedidoId: v.id, parceiroId: v.parceiroId, numero: 7, serie: 1, chave, ambiente: 2, status: 'AUTORIZADA', totalCents: v.totalCents, xml: '<x/>' } });
    const r = await owner.post(`/api/erp/vendas/pedidos/${v.id}/acao`, { evento: 'CANCELAR_VENDA', motivo: 'Erro' });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('NF-e');
  });

  it('qualidade: libera parte e descarta o resto, com motivo no rastreio', async () => {
    const sd = await prisma.erpSaldo.findFirstOrThrow({ where: { orgId, produtoId: caneta.id } });
    expect(sd.quarentenaMil).toBe(1_000);
    expect((await owner.post(`/api/erp/estoque/saldos/${sd.id}/qualidade`, { acao: 'DESCARTAR', qtdMil: 500 })).status).toBe(400);
    expect((await owner.post(`/api/erp/estoque/saldos/${sd.id}/qualidade`, { acao: 'LIBERAR', qtdMil: 2_000 })).status).toBe(400);
    const lib = await owner.post(`/api/erp/estoque/saldos/${sd.id}/qualidade`, { acao: 'LIBERAR', qtdMil: 500, motivo: 'Inspecionado' });
    expect(lib.status).toBe(200);
    expect(lib.body.quarentenaMil).toBe(500);
    const desc = await owner.post(`/api/erp/estoque/saldos/${sd.id}/qualidade`, { acao: 'DESCARTAR', qtdMil: 500, motivo: 'Produto com defeito' });
    expect(desc.status).toBe(200);
    expect(desc.body).toMatchObject({ quarentenaMil: 0, fisicoMil: sd.fisicoMil - 500 });
    const m = await prisma.erpMovimento.findFirst({ where: { orgId, docTipo: 'qualidade', qtdMil: -500 } });
    expect(m?.motivo).toContain('Produto com defeito');
  });
});
