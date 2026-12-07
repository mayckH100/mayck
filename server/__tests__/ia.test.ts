import './env.js';
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createApp } from '../app.js';
import { Client, signup } from './helpers.js';
import { interpretarPorRegras } from '../ia/regras.js';
import { periodoAnterior, resolverIntencao, resolverPeriodo, validarBruta, type IntencaoBruta } from '../ia/intencao.js';
import { setInterpretadorForTests, setIaFetchForTests } from '../ia/modelo.js';
import { IA_LIMITE_HORA, consumirCota, limparCotasForTests } from '../ia/routes.js';
import { calcular, divCents, montarLancamentos, montarResposta, percentual, type IntencaoIA } from '../../src/lib/ia/calculo.js';
import { estadoVazio, registrarTroca } from '../../src/lib/ia/conversa.js';
import type { Bill, Installment } from '../../src/lib/db.js';

const app = createApp({ staticDir: null });
const HOJE = '2026-12-07';
const r = (q: string, ant: IntencaoBruta[] = []) => interpretarPorRegras(q, ant, HOJE);
const res = (q: string, ant: IntencaoBruta[] = []) => resolverIntencao(r(q, ant), HOJE) as unknown as IntencaoIA;

// Dados de exemplo (centavos): dezembro e novembro de 2026.
const bills: Bill[] = [
  { id: 1, description: 'Restaurante', merchant: 'Cantina Bella', category: 'Alimentação', paymentMethod: 'credito', totalCents: 8590, installmentsCount: 1, createdAt: 1 },
  { id: 2, description: 'Supermercado', merchant: 'Carrefour', category: 'Mercado', paymentMethod: 'debito', totalCents: 32010, installmentsCount: 1, createdAt: 1 },
  { id: 3, description: 'Aluguel', category: 'Moradia', paymentMethod: 'boleto', bankName: 'Itaú', totalCents: 150000, installmentsCount: 2, createdAt: 1 },
  { id: 4, description: 'Lanche', merchant: 'Padaria Sol', category: 'Alimentação', paymentMethod: 'pix', totalCents: 1233, installmentsCount: 1, createdAt: 1 },
  { id: 5, description: 'Fatura Nubank', category: 'Cartão', totalCents: 99999, installmentsCount: 1, createdAt: 1 },
];
const its: Installment[] = [
  { id: 1, billId: 1, description: 'Restaurante', number: 1, total: 1, amountCents: 8590, dueDate: '2026-12-05', paid: 1, paidCents: 8590 },
  { id: 2, billId: 2, description: 'Supermercado', number: 1, total: 1, amountCents: 32010, dueDate: '2026-12-07', paid: 1, paidCents: 32010 },
  { id: 3, billId: 3, description: 'Aluguel', number: 1, total: 2, amountCents: 75000, dueDate: '2026-11-10', paid: 1, paidCents: 75000 },
  { id: 4, billId: 3, description: 'Aluguel', number: 2, total: 2, amountCents: 75000, dueDate: '2026-12-10', paid: 0, paidCents: 25000 },
  { id: 5, billId: 4, description: 'Lanche', number: 1, total: 1, amountCents: 1233, dueDate: '2026-11-20', paid: 1, paidCents: 1233 },
  { id: 6, billId: 5, description: 'Fatura Nubank', number: 1, total: 1, amountCents: 99999, dueDate: '2026-12-15', paid: 0, paidCents: 0 },
];
const lancs = montarLancamentos(bills, its);
const responder = (q: string, ant: IntencaoBruta[] = []) => { const it = res(q, ant); return { it, r: calcular(it, lancs), txt: montarResposta(it, calcular(it, lancs)) }; };

describe('MCK Kofre IA — parser de intenção (regras)', () => {
  it('reconhece período, métrica e filtros das perguntas comuns', () => {
    expect(r('Quanto gastei este mês?')).toMatchObject({ tipo: 'consulta', metrica: 'soma', periodo: { tipo: 'mes_atual' } });
    expect(r('quanto gastei em novembro?').periodo).toMatchObject({ tipo: 'mes', mes: 11 });
    expect(r('quanto gastei com alimentação?').filtros.categoria).toBe('Alimentação');
    expect(r('gastos no cartão de crédito').filtros.formaPagamento).toBe('credito');
    expect(r('quanto gastei no cartão nubank').filtros.cartao).toBe('nubank');
    expect(r('qual foi minha maior despesa?').metrica).toBe('maior');
    expect(r('gastos dos últimos 7 dias').periodo).toMatchObject({ tipo: 'ultimos_dias', dias: 7 });
    expect(r('quanto gastei hoje').periodo).toMatchObject({ tipo: 'hoje' });
    expect(r('compare o mês atual com o anterior')).toMatchObject({ metrica: 'comparacao', periodo: { tipo: 'mes_atual' } });
    expect(r('quanto gastei no Carrefour?').filtros.estabelecimento).toBe('carrefour');
    expect(r('quanto gastei na Cantina Bella em novembro?').filtros.estabelecimento).toBe('Cantina Bella');
    expect(r('quanto gastei no ifood').filtros.estabelecimento).toBe('ifood');
    expect(r('qual minha média diária de gastos?')).toMatchObject({ metrica: 'media', mediaPor: 'dia' });
    expect(r('quais contas estão pendentes?').filtros.status).toBe('pendente');
    expect(r('contas pagas no mês').filtros.status).toBe('pago');
    expect(r('gastos por categoria')).toMatchObject({ metrica: 'agrupamento', agruparPor: 'categoria' });
    expect(r('quantas despesas tive em outubro?').metrica).toBe('contagem');
  });

  it('pedido de alteração é recusado (somente leitura) e saudação vira ajuda', () => {
    expect(r('apague a conta de luz').tipo).toBe('fora_do_escopo');
    expect(r('cadastre uma despesa de 50 reais').tipo).toBe('fora_do_escopo');
    expect(r('oi').tipo).toBe('ajuda');
  });

  it('contexto: "e em outubro?", "nesse cartão", "nessa categoria", "qual a diferença?", "mês passado"', () => {
    const a = r('quanto gastei com alimentação em novembro?');
    const b = r('e em outubro?', [a]);
    expect(b).toMatchObject({ metrica: 'soma', periodo: { tipo: 'mes', mes: 10 }, filtros: { categoria: 'Alimentação' } });
    const c = r('qual a diferença?', [b, a]);
    expect(c).toMatchObject({ metrica: 'comparacao', periodo: { mes: 10 }, compararCom: { mes: 11 }, filtros: { categoria: 'Alimentação' } });
    const d = r('quanto gastei no crédito este mês');
    expect(r('e mês passado nesse cartão?', [d])).toMatchObject({ periodo: { tipo: 'mes_passado' }, filtros: { formaPagamento: 'credito' } });
    const e = r('gastos com transporte em novembro');
    expect(r('e a maior despesa nessa categoria?', [e])).toMatchObject({ metrica: 'maior', filtros: { categoria: 'Transporte' }, periodo: { mes: 11 } });
  });

  it('valida JSON da IA: descarta campos extras e recusa formato errado', () => {
    expect(validarBruta({ tipo: 'consulta', metrica: 'soma', periodo: null, filtros: { status: 'todos' }, userId: 'outro' })).not.toHaveProperty('userId');
    expect(validarBruta({ tipo: 'apagar_tudo' })).toBeNull();
    expect(validarBruta({ tipo: 'consulta', metrica: 'soma', filtros: { categoria: 'comida', status: 'pago' } })!.filtros.categoria).toBe('Alimentação');
    expect(validarBruta({ tipo: 'consulta', periodo: { tipo: 'mes', mes: 13 } })).toBeNull();
  });

  it('resolve períodos no fuso de São Paulo', () => {
    expect(resolverPeriodo({ tipo: 'mes_atual' }, HOJE)).toMatchObject({ inicio: '2026-12-01', fim: '2026-12-31' });
    expect(resolverPeriodo({ tipo: 'mes_passado' }, '2026-01-15')).toMatchObject({ inicio: '2025-12-01', fim: '2025-12-31' });
    expect(resolverPeriodo({ tipo: 'ultimos_dias', dias: 7 }, HOJE)).toMatchObject({ inicio: '2026-12-01', fim: HOJE });
    expect(resolverPeriodo({ tipo: 'mes', mes: 2 }, '2026-01-10')).toMatchObject({ inicio: '2025-02-01', fim: '2025-02-28' });
    expect(periodoAnterior(resolverPeriodo({ tipo: 'mes', mes: 3, ano: 2026 }, HOJE))).toMatchObject({ inicio: '2026-02-01', fim: '2026-02-28' });
    expect(periodoAnterior(resolverPeriodo({ tipo: 'hoje' }, HOJE))).toMatchObject({ inicio: '2026-12-06', fim: '2026-12-06' });
  });
});

describe('MCK Kofre IA — cálculos (centavos, dados reais)', () => {
  it('gasto do mês com total, período, nº de lançamentos, pago e em aberto', () => {
    const { r: x, txt } = responder('quanto gastei este mês?');
    expect(x).toMatchObject({ tipo: 'soma', total: 8590 + 32010 + 75000 + 99999, n: 4, pagos: 40600, abertos: 50000 + 99999 });
    expect(txt).toContain('R$');
    expect(txt).toContain('4 lançamentos');
    expect(txt).toContain('dezembro/2026');
    expect(txt).toContain('Filtro:');
  });
  it('novembro, categoria, cartão, estabelecimento, hoje, 7 dias', () => {
    expect(responder('quanto gastei em novembro?').r).toMatchObject({ total: 76233, n: 2 });
    expect(responder('quanto gastei com alimentação este mês?').r).toMatchObject({ total: 8590, n: 1 });
    expect(responder('quanto gastei no cartão este mês?').r).toMatchObject({ total: 8590 + 32010 + 99999, n: 3 });
    expect(responder('quanto gastei no cartão nubank?').r).toMatchObject({ total: 99999, n: 1 });
    expect(responder('quanto gastei no Carrefour este mês?').r).toMatchObject({ total: 32010, n: 1 });
    expect(responder('quanto gastei hoje?').r).toMatchObject({ total: 32010, n: 1 });
    expect(responder('gastos dos últimos 7 dias').r).toMatchObject({ total: 40600, n: 2 });
  });
  it('maior despesa, média diária, pendentes (o que falta), pagas no mês, agrupamento', () => {
    const m = responder('qual foi minha maior despesa este mês?');
    expect(m.r).toMatchObject({ tipo: 'extremo', valor: 99999 });
    expect(m.txt).toContain('Fatura Nubank');
    // Média diária de dezembro conta só até hoje (7 dias).
    expect(responder('qual minha média diária este mês?').r).toMatchObject({ tipo: 'media', dias: 7, media: divCents(215599, 7) });
    expect(responder('quais contas estão pendentes?').r).toMatchObject({ total: 50000 + 99999, n: 2 });
    expect(responder('contas pagas no mês').r).toMatchObject({ total: 40600, n: 2 });
    const g = responder('gastos por categoria este mês').r;
    expect(g.tipo === 'agrupamento' && g.grupos[0]).toMatchObject({ nome: 'Cartão', total: 99999 });
  });
  it('comparar mês atual x anterior, com diferença e percentual sem float', () => {
    const c = responder('compare o mês atual com o anterior');
    expect(c.r).toMatchObject({ tipo: 'comparacao', a: { total: 215599, n: 4 }, b: { total: 76233, n: 2 }, diferenca: 215599 - 76233 });
    expect(percentual(200, 100)).toBe('+100,0%');
    expect(percentual(1, 3)).toBe('-66,7%');
    expect(c.txt).toContain('novembro/2026');
  });
  it('sem dados: diz que não encontrou, sem inventar valor', () => {
    const v = responder('quanto gastei em março?');
    expect(v.r.tipo).toBe('vazio');
    expect(v.txt).toMatch(/^Não encontrei registros/);
    expect(v.txt).not.toContain('R$');
  });
  it('contexto do app guarda só as últimas 10 trocas e 2 intenções', () => {
    let e = estadoVazio();
    for (let i = 0; i < 15; i++) e = registrarTroca(e, `p${i}`, { de: 'ia', texto: 'ok' }, { i });
    expect(e.historico).toHaveLength(10);
    expect(e.historico[0]).toBe('p5');
    expect(e.mensagens).toHaveLength(20);
    expect(e.anteriores).toEqual([{ i: 14 }, { i: 13 }]);
  });
});

describe('MCK Kofre IA — endpoint /api/ia/chat', () => {
  beforeEach(() => limparCotasForTests());
  afterEach(() => { setInterpretadorForTests(null); setIaFetchForTests(null); });

  it('exige login e não tem rota de alteração', async () => {
    expect((await new Client(app).post('/api/ia/chat', { pergunta: 'quanto gastei?' })).status).toBe(401);
    const { c } = await signup(app);
    expect((await c.del('/api/ia/chat')).status).toBe(404);
    expect((await c.put('/api/ia/chat', { pergunta: 'x' })).status).toBe(404);
  });

  it('sem IA configurada usa as regras e devolve a intenção resolvida (sem valores)', async () => {
    delete process.env.GEMINI_API_KEY;
    const { c } = await signup(app);
    const x = await c.post('/api/ia/chat', { pergunta: 'quanto gastei com alimentação em novembro?' });
    expect(x.status).toBe(200);
    expect(x.body.intencao).toMatchObject({ tipo: 'consulta', metrica: 'soma', filtros: { categoria: 'Alimentação' } });
    expect(x.body.intencao.periodo.inicio).toMatch(/^\d{4}-11-01$/);
    expect(JSON.stringify(x.body)).not.toMatch(/gemini|google/i);
    const y = await c.post('/api/ia/chat', { pergunta: 'e em outubro?', anteriores: [x.body.bruta] });
    expect(y.body.intencao).toMatchObject({ filtros: { categoria: 'Alimentação' } });
    expect(y.body.intencao.periodo.inicio).toMatch(/^\d{4}-10-01$/);
  });

  it('IA com resposta inválida ou fora do ar cai nas regras; IA nunca recebe valores', async () => {
    delete process.env.GEMINI_API_KEY;
    const recebido: unknown[] = [];
    setInterpretadorForTests({ async interpretar(p, h, a) { recebido.push({ p, h, a }); return validarBruta({ tipo: 'invalido' }); } });
    const { c } = await signup(app);
    const x = await c.post('/api/ia/chat', { pergunta: 'qual foi minha maior despesa?', historico: ['quanto gastei?'], valores: [123] });
    expect(x.body.intencao.metrica).toBe('maior');
    expect(JSON.stringify(recebido)).not.toContain('123');
    setInterpretadorForTests({ async interpretar() { throw new Error('caiu'); } });
    expect((await c.post('/api/ia/chat', { pergunta: 'quanto gastei hoje?' })).body.intencao.periodo.inicio).toBeTruthy();
    // Gemini simulado com erro: sem nome de provedor para o cliente.
    setInterpretadorForTests(null);
    process.env.GEMINI_API_KEY = 'chave-de-teste';
    setIaFetchForTests((async () => new Response('{"error":{"message":"quota"}}', { status: 429 })) as typeof fetch);
    const z = await c.post('/api/ia/chat', { pergunta: 'quanto gastei este mês?' });
    expect(z.status).toBe(200);
    expect(JSON.stringify(z.body)).not.toMatch(/gemini|google|quota/i);
    delete process.env.GEMINI_API_KEY;
  });

  it('usa a intenção da IA quando válida', async () => {
    setInterpretadorForTests({ async interpretar() { return validarBruta({ tipo: 'consulta', metrica: 'agrupamento', agruparPor: 'estabelecimento', periodo: { tipo: 'ultimos_dias', dias: 30 }, filtros: { status: 'pago' } }); } });
    const { c } = await signup(app);
    const x = await c.post('/api/ia/chat', { pergunta: 'onde mais gastei no último mês?' });
    expect(x.body.intencao).toMatchObject({ metrica: 'agrupamento', agruparPor: 'estabelecimento', filtros: { status: 'pago' } });
  });

  it('isolamento: usa só a sessão (ids no corpo são ignorados) e o limite por hora é por usuário', async () => {
    const a = await signup(app);
    const b = await signup(app);
    const x = await a.c.post('/api/ia/chat', { pergunta: 'quanto gastei?', userId: b.me.user.id, empresaId: 'x' });
    expect(x.status).toBe(200);
    expect(JSON.stringify(x.body)).not.toContain(b.me.user.id);
    for (let i = 1; i < IA_LIMITE_HORA; i++) consumirCota(a.me.user.id);
    expect((await a.c.post('/api/ia/chat', { pergunta: 'quanto gastei?' })).status).toBe(429);
    expect((await b.c.post('/api/ia/chat', { pergunta: 'quanto gastei?' })).status).toBe(200);
    expect((await a.c.post('/api/ia/chat', { pergunta: '' })).status).toBe(400);
  });
});
