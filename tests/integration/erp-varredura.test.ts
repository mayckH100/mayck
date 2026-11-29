/**
 * Varredura agressiva do ERP: toca TODAS as rotas de /api/erp com ids inexistentes,
 * corpo vazio, corpo com lixo e filtros inválidos. Nenhuma pode responder 5xx.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { registerClient, Client, fakeCnpj } from '../helpers.js';
import { coreRouter } from '../../server/erp/core/core.routes.js';
import { parceirosRouter } from '../../server/erp/crm/parceiros.routes.js';
import { funilRouter } from '../../server/erp/crm/funil.routes.js';
import { interacoesRouter } from '../../server/erp/crm/interacoes.routes.js';
import { kpisRouter } from '../../server/erp/crm/kpis.routes.js';
import { produtosRouter } from '../../server/erp/produtos/produtos.routes.js';
import { nfeRouter } from '../../server/erp/estoque/nfe.routes.js';
import { inventarioRouter } from '../../server/erp/estoque/inventario.routes.js';
import { estoqueRouter } from '../../server/erp/estoque/estoque.routes.js';
import { balcaoRouter } from '../../server/erp/vendas/balcao.routes.js';
import { cobrancaCartaoRouter, maquininhasRouter } from '../../server/erp/maquininhas/maquininhas.routes.js';
import { caixaRouter } from '../../server/erp/vendas/caixa.routes.js';
import { localizarRouter } from '../../server/erp/vendas/localizar.js';
import { leituraRouter } from '../../server/erp/leitura/leitura.routes.js';
import { pedidosRouter } from '../../server/erp/vendas/pedidos.routes.js';
import { comprasRouter } from '../../server/erp/compras/compras.routes.js';
import { producaoRouter } from '../../server/erp/producao/producao.routes.js';
import { financeiroRouter } from '../../server/erp/financeiro/financeiro.routes.js';
import { fiscalRouter } from '../../server/erp/fiscal/fiscal.routes.js';
import { biRouter } from '../../server/erp/bi/bi.routes.js';
import { alertasRouter } from '../../server/erp/alertas/alertas.routes.js';
import { relatoriosRouter } from '../../server/erp/relatorios/relatorios.routes.js';
import { importacaoRouter } from '../../server/erp/importacao/importacao.routes.js';
import { documentosRouter } from '../../server/erp/documentos/documentos.routes.js';

const montagens: [string, any][] = [
  ['/core', coreRouter], ['/crm/parceiros', parceirosRouter], ['/crm/funil', funilRouter],
  ['/crm/interacoes', interacoesRouter], ['/crm/kpis', kpisRouter], ['/produtos', produtosRouter],
  ['/estoque/nfe', nfeRouter], ['/estoque/inventarios', inventarioRouter], ['/estoque', estoqueRouter],
  ['/vendas/balcao/cartao', cobrancaCartaoRouter], ['/vendas/balcao', balcaoRouter],
  ['/vendas/maquininhas', maquininhasRouter], ['/vendas/caixa', caixaRouter],
  ['/vendas/localizar', localizarRouter], ['/leitura', leituraRouter], ['/vendas/pedidos', pedidosRouter],
  ['/compras', comprasRouter], ['/producao', producaoRouter], ['/financeiro', financeiroRouter],
  ['/fiscal', fiscalRouter], ['/bi', biRouter], ['/alertas', alertasRouter], ['/relatorios', relatoriosRouter],
  ['/io', importacaoRouter], ['/documentos', documentosRouter],
];

type Rota = { metodo: string; url: string; modelo: string };
const rotas: Rota[] = [];
for (const [base, router] of montagens) {
  for (const layer of router.stack) {
    if (!layer.route) continue;
    for (const m of Object.keys(layer.route.methods)) {
      const modelo = `${m.toUpperCase()} /api/erp${base}${layer.route.path}`;
      const url = `/api/erp${base}${String(layer.route.path).replace(/:[A-Za-z]+/g, 'naoexiste123')}`;
      rotas.push({ metodo: m, url: url.replace(/\/$/, '') || url, modelo });
    }
  }
}

const lixo = {
  id: 'x', nome: '', qtdMil: 'abc', quantidade: -5, valorCents: 'NaN', precoCents: -1, totalCents: 1e30,
  data: '2099-99-99', de: 'ontem', ate: '???', itens: 'não é lista', status: 'INEXISTENTE', acao: 'EXPLODIR',
  produtoId: 'naoexiste123', parceiroId: 'naoexiste123', contaId: 'naoexiste123', motivo: 'a'.repeat(5000),
  formaPagamento: 'BITCOIN', lotes: [{}], linhas: [null], extra: { __proto__: { admin: true } },
};
const filtros = '?de=lixo&ate=lixo&periodo=abc&valorCents=abc&page=-1&limit=999999&q=%27%22%3B--&dias=-3&codigo=%00';

const falhas: string[] = [];
async function chama(c: Client, r: Rota, rotulo: string, corpo?: unknown, qs = '') {
  const url = r.url + qs;
  let res: any;
  try {
    const a = (c.agent as any)[r.metodo](url).set('content-type', 'application/json').set(c.h());
    res = corpo === undefined ? await a : await a.send(corpo as any);
  } catch (e: any) {
    falhas.push(`${r.modelo} [${rotulo}] exceção: ${e.message}`);
    return;
  }
  if (res.status >= 500) falhas.push(`${r.modelo} [${rotulo}] → ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`);
}

describe('ERP · varredura agressiva de todas as rotas', () => {
  let owner: Client;
  beforeAll(async () => { owner = await registerClient(); });

  it(`encontra as rotas do ERP`, () => {
    expect(rotas.length).toBeGreaterThan(150);
  });

  it('nenhuma rota responde 5xx com id inexistente, corpo vazio, lixo ou filtros inválidos', async () => {
    for (const r of rotas) {
      if (r.metodo === 'get' || r.metodo === 'delete') {
        await chama(owner, r, 'simples');
        await chama(owner, r, 'filtros', undefined, filtros);
      } else {
        await chama(owner, r, 'vazio', {});
        await chama(owner, r, 'lixo', lixo);
        await chama(owner, r, 'lista', [1, 2, 3]);
      }
    }
    console.log(`Varredura: ${rotas.length} rotas, ${falhas.length} falhas`);
    if (falhas.length) console.log(falhas.join('\n'));
    expect(falhas).toEqual([]);
  }, 300_000);

  it('sem sessão, toda rota do ERP é recusada (401/403)', async () => {
    const anon = new Client();
    const abertas: string[] = [];
    for (const r of rotas) {
      const res = await (anon.agent as any)[r.metodo](r.url).set(anon.h()).send({});
      if (res.status < 400 || res.status >= 500) abertas.push(`${r.modelo} → ${res.status}`);
    }
    expect(abertas).toEqual([]);
  }, 120_000);

  it('uma empresa não enxerga nem altera dados da outra', async () => {
    const outra = await registerClient();
    const cli = await owner.post('/api/erp/crm/parceiros', { documento: fakeCnpj(), nome: 'Cliente Secreto Varredura', ehCliente: true });
    const prod = await owner.post('/api/erp/produtos', { sku: 'VARR-1', nome: 'Produto Secreto Varredura', precoBaseCents: 100 });
    expect(cli.status).toBe(201); expect(prod.status).toBe(201);
    expect(JSON.stringify((await outra.get('/api/erp/crm/parceiros')).body)).not.toContain('Cliente Secreto Varredura');
    expect(JSON.stringify((await outra.get('/api/erp/produtos')).body)).not.toContain('Produto Secreto Varredura');
    expect((await outra.get(`/api/erp/produtos/${prod.body.id}`)).status).toBeGreaterThanOrEqual(400);
    expect((await outra.get(`/api/erp/crm/parceiros/${cli.body.id}`)).status).toBeGreaterThanOrEqual(400);
    expect((await outra.put(`/api/erp/produtos/${prod.body.id}`, { nome: 'Invadido' })).status).toBeGreaterThanOrEqual(400);
    expect((await outra.del(`/api/erp/produtos/${prod.body.id}`)).status).toBeGreaterThanOrEqual(400);
    const meus = (await owner.get('/api/erp/produtos')).body;
    expect(JSON.stringify(meus)).toContain('Produto Secreto Varredura');
    expect(JSON.stringify(meus)).not.toContain('Invadido');
  });

  it('com ids reais, lixo em toda rota de produto, parceiro e conta não derruba o servidor', async () => {
    const prod = (await owner.post('/api/erp/produtos', { sku: 'VARR-2', nome: 'Alvo', precoBaseCents: 500 })).body;
    const cli = (await owner.post('/api/erp/crm/parceiros', { documento: fakeCnpj(), nome: 'Alvo Cliente', ehCliente: true })).body;
    const conta = (await owner.post('/api/erp/financeiro/contas', { nome: 'Alvo Conta', tipo: 'BANCO' })).body;
    const mapa: [string, string][] = [['/api/erp/produtos/', prod.id], ['/api/erp/crm/parceiros/', cli.id], ['/api/erp/financeiro/contas/', conta.id]];
    const antes = falhas.length;
    for (const r of rotas) {
      const alvo = mapa.find(([b]) => r.url.startsWith(b) && r.url.includes('naoexiste123'));
      if (!alvo || r.metodo === 'delete') continue;
      const rr = { ...r, url: r.url.replace('naoexiste123', alvo[1]) };
      if (r.metodo === 'get') await chama(owner, rr, 'id real', undefined, filtros);
      else { await chama(owner, rr, 'id real vazio', {}); await chama(owner, rr, 'id real lixo', lixo); }
    }
    const novas = falhas.slice(antes);
    if (novas.length) console.log(novas.join('\n'));
    expect(novas).toEqual([]);
  }, 120_000);
});
