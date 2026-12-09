import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, markRemote, SYNC_TABLES } from '../db';
import { parseExtratoRows, rowsFromLines } from '../extratoPdf';
import { parseOfx } from '../ofx';
import {
  fonteDeOfx, fonteDePdf, importarExtrato, mesmoTitular, pdfImportIds, prepararRevisao, resumoExtrato, sugerirCategoriaSaida,
  sugerirLinha, sugerirTipoReceita, trocarCategoria, trocarTipo,
} from '../extrato';
import { CAT_ESTORNO, CAT_PROPRIA, CAT_RECEITA } from '../categories';

/** Tudo fictício. */
beforeEach(async () => {
  await db.open();
  await db.transaction('rw', SYNC_TABLES.map((t) => db.table(t)), async () => { markRemote(); for (const t of SYNC_TABLES) await db.table(t).clear(); });
  if (!(await db.incomeTypes.count())) await db.incomeTypes.bulkAdd(['Salário', 'Renda extra', 'Benefício', 'Outro'].map((name) => ({ name, builtin: true })));
});

const PDF = parseExtratoRows(rowsFromLines([
  'JOANA EXEMPLO TESTE',
  'CPF: 000.000.000-00  agência: 0000  conta: 00000-0',
  'Período de visualização: 01/11/2026 até 30/11/2026',
  'Data        Lançamentos             Descrição                   Valor (R$)      Saldo (R$)',
  '05/11/2026  PIX RECEBIDO            EMPRESA FICTICIA SA           3.000,00',
  '05/11/2026  PAGAMENTO DE BOLETO     ENEL DISTRIBUICAO               -150,00',
  '04/11/2026  PIX ENVIADO             JOANA EXEMPLO TESTE             -500,00',
  '03/11/2026  PIX DEVOLVIDO           LOJA FICTICIA LTDA                20,00',
  '02/11/2026  PAGAMENTO DE PIX QR     LOJA FICTICIA LTDA               -20,00',
  '02/11/2026  COMPRA DÉBITO           AUTO POSTO FICTICIO             -100,00',
  '01/11/2026  PIX RECEBIDO            JOANA EXEMPLO TESTE              400,00',
  '01/11/2026  PAGAMENTO DE PIX QR     IFOOD.COM AGENCIA DE              -50,00',
  '01/11/2026  PAGAMENTO DE PIX QR     IFOOD.COM AGENCIA DE              -50,00',
]));

describe('2.11.0 — sugestões', () => {
  it('categorias por palavras-chave', () => {
    const casos: [string, string][] = [
      ['COMPRA DÉBITO SUPERMERCADO FICTICIO', 'Mercado'], ['PAGAMENTO DE PIX QR MERCADO PAGO INSTITUICAO', 'Outros'],
      ['COMPRA DÉBITO AUTO POSTO FICTICIO', 'Combustível'], ['UBER DO BRASIL TECNOLOGIA', 'Transporte'], ['99APP CORRIDA', 'Transporte'],
      ['PAGAMENTO DE PIX QR IFOOD.COM AGENCIA', 'Alimentação'], ['PADARIA PAO BOM', 'Alimentação'],
      ['PAGAMENTO DE BOLETO ENEL DISTRIBUICAO', 'Contas da casa'], ['SAÍDA PAGAMENTOCONTA VIVOFIXO', 'Contas da casa'],
      ['DROGASIL FICTICIA', 'Saúde'], ['PAGAMENTO DE BOLETO CONJUNTO HABITACIONAL FICTICIO', 'Moradia'], ['ALUGUEL APTO', 'Moradia'],
      ['NETFLIX.COM', 'Assinaturas'], ['PIX ENVIADO MARIA FICTICIA', 'Transferências'], ['DARF IMPOSTO DE RENDA', 'Impostos'],
      ['TARIFA BANCARIA CESTA', 'Tarifas bancárias'], ['SAQUE 24H', 'Saque'], ['PAGAMENTO FATURA CARTAO', 'Cartão'], ['ALGO DESCONHECIDO LTDA', 'Outros'],
    ];
    for (const [t, c] of casos) expect([t, sugerirCategoriaSaida(t)]).toEqual([t, c]);
  });
  it('tipo de receita', () => {
    expect(sugerirTipoReceita('CRED SALARIO EMPRESA FICTICIA')).toBe('Salário');
    expect(sugerirTipoReceita('INSS BENEFICIO')).toBe('Benefício');
    expect(sugerirTipoReceita('CIELO VENDAS')).toBe('Renda extra');
    expect(sugerirTipoReceita('PIX RECEBIDO FULANO')).toBe('Outro');
  });
  it('titular: nome igual ou começo do nome com o mesmo 1º nome', () => {
    expect(mesmoTitular('JOANA EXEMPLO TESTE', 'Joana Exemplo Teste')).toBe(true);
    expect(mesmoTitular('JOANA EXEMPLO', 'JOANA EXEMPLO TESTE')).toBe(true);
    expect(mesmoTitular('EXEMPLO TESTE', 'JOANA EXEMPLO TESTE')).toBe(false);
    expect(mesmoTitular('JOANA OUTRA', 'JOANA EXEMPLO TESTE')).toBe(false);
  });
});

describe('2.11.0 — revisão, resumo e gravação', () => {
  it('importId "pdf:" estável e diferente para linhas iguais no mesmo dia', () => {
    const ids = pdfImportIds(PDF.lines);
    expect(ids.every((i) => /^pdf:[0-9a-f]{16}$/.test(i))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(pdfImportIds(PDF.lines)).toEqual(ids);
  });

  it('sugere tipo/categoria/origem; Pix próprio vem desmarcado; estorno ligado ao gasto', async () => {
    const fonte = fonteDePdf(PDF);
    const ls = await prepararRevisao(fonte);
    const by = (h: string, cents: number) => ls.find((l) => l.historico === h && l.valorCents === cents)!;
    expect(by('PIX RECEBIDO', 300000)).toMatchObject({ tipo: 'entrada', categoria: CAT_RECEITA, origem: 'EMPRESA FICTICIA SA', incluir: true });
    expect(by('PIX ENVIADO', 50000)).toMatchObject({ tipo: 'saida', categoria: CAT_PROPRIA, incluir: false, propria: true });
    expect(by('PIX RECEBIDO', 40000)).toMatchObject({ tipo: 'entrada', categoria: CAT_PROPRIA, incluir: false });
    expect(by('PIX DEVOLVIDO', 2000)).toMatchObject({ tipo: 'entrada', categoria: CAT_ESTORNO, refundOf: by('PAGAMENTO DE PIX QR', 2000).importId });
    expect(by('COMPRA DÉBITO', 10000)).toMatchObject({ categoria: 'Combustível', metodo: 'debito' });
    expect(by('PAGAMENTO DE BOLETO', 15000)).toMatchObject({ categoria: 'Contas da casa', metodo: 'boleto' });
  });

  it('resumo: totais sem as transferências próprias, saídas por categoria com %, entradas por origem', async () => {
    const r = resumoExtrato(await prepararRevisao(fonteDePdf(PDF)));
    expect(r).toMatchObject({ entradasCents: 302000, saidasCents: 37000, saldoCents: 265000, n: 7 });
    expect(r.proprias).toEqual({ n: 2, entradasCents: 40000, saidasCents: 50000 });
    expect(r.porCategoria).toEqual([
      { categoria: 'Contas da casa', cents: 15000, pct: 40.5 }, { categoria: 'Alimentação', cents: 10000, pct: 27 },
      { categoria: 'Combustível', cents: 10000, pct: 27 }, { categoria: 'Outros', cents: 2000, pct: 5.4 },
    ]);
    expect(r.porOrigem.map((o) => o.origem)).toEqual(['EMPRESA FICTICIA SA', `${CAT_ESTORNO} — LOJA FICTICIA LTDA`]);
  });

  it('grava saídas como despesas pagas e entradas como receitas recebidas; reimportar não duplica', async () => {
    const fonte = fonteDePdf(PDF);
    const ls = await prepararRevisao(fonte);
    expect(await importarExtrato(fonte, ls)).toEqual({ despesas: 5, receitas: 2 });
    const bills = await db.bills.toArray();
    expect(bills.every((b) => b.origin === 'pdf' && b.importId?.startsWith('pdf:'))).toBe(true);
    expect(bills.find((b) => b.category === 'Combustível')).toMatchObject({ totalCents: 10000, paymentMethod: 'debito', merchant: 'AUTO POSTO FICTICIO' });
    expect(await db.installments.where('paid').equals(1).count()).toBe(5);
    expect(await db.payments.count()).toBe(5);
    const incs = await db.incomes.toArray();
    expect(incs).toHaveLength(2);
    expect(incs.find((i) => i.amountCents === 300000)).toMatchObject({ recurrence: 'unica', startDate: '2026-11-05', origin: 'pdf', payer: 'EMPRESA FICTICIA SA' });
    expect(incs.find((i) => i.amountCents === 2000)).toMatchObject({ category: CAT_ESTORNO });
    expect(await db.incomeReceipts.count()).toBe(2);

    const de2 = await prepararRevisao(fonte);
    expect(de2.filter((l) => l.jaImportada)).toHaveLength(7);
    expect(await importarExtrato(fonte, de2)).toEqual({ despesas: 0, receitas: 0 });
    // mesmo forçando "incluir", o importId barra a duplicata
    expect(await importarExtrato(fonte, ls)).toEqual({ despesas: 0, receitas: 0 });
    expect(await db.bills.count()).toBe(5);
  });

  it('linhas desmarcadas, tipo trocado e categoria trocada', async () => {
    const fonte = fonteDePdf(PDF);
    let ls = await prepararRevisao(fonte);
    const boleto = ls.find((l) => l.historico === 'PAGAMENTO DE BOLETO')!;
    const proprio = ls.find((l) => l.categoria === CAT_PROPRIA && l.tipo === 'entrada')!;
    ls = ls.map((l) => (l === boleto ? { ...l, incluir: false } : l === proprio ? trocarCategoria(l, CAT_RECEITA) : l));
    const ifood = ls.find((l) => l.descricao.includes('IFOOD'))!;
    const virada = trocarTipo(ifood, 'entrada', fonte.holder);
    expect(virada).toMatchObject({ tipo: 'entrada', categoria: CAT_RECEITA, incluir: true });
    expect(await importarExtrato(fonte, ls)).toEqual({ despesas: 4, receitas: 3 });
  });

  it('OFX passa pela mesma revisão: entradas agora viram receitas; ids antigos "ofx:" continuam valendo', async () => {
    const st = parseOfx(`<OFX><BANKACCTFROM><ACCTID>99999-9</BANKACCTFROM><BANKTRANLIST>
<STMTTRN><DTPOSTED>20261201<TRNAMT>-45.90<FITID>F1<MEMO>Transferência enviada pelo Pix - Padaria Ficticia</STMTTRN>
<STMTTRN><DTPOSTED>20261202<TRNAMT>1500.00<FITID>F2<MEMO>Salário Empresa Ficticia</STMTTRN>
</BANKTRANLIST><ORG>BANCO FICTICIO</ORG></OFX>`);
    const fonte = fonteDeOfx(st);
    expect(fonte.linhas.map((l) => l.importId)).toEqual(['ofx:99999-9:F1', 'ofx:99999-9:F2']);
    const ls = await prepararRevisao(fonte);
    expect(ls[0]).toMatchObject({ tipo: 'saida', categoria: 'Alimentação', contraparte: 'Padaria Ficticia' });
    expect(ls[1]).toMatchObject({ tipo: 'entrada', tipoReceita: 'Salário' });
    expect(await importarExtrato(fonte, ls)).toEqual({ despesas: 1, receitas: 1 });
    const sal = (await db.incomes.toArray())[0];
    const tipo = await db.incomeTypes.get(sal.typeId);
    expect(tipo?.name).toBe('Salário');
    expect((await prepararRevisao(fonte)).every((l) => l.jaImportada)).toBe(true);
  });

  it('sugerirLinha sem titular nunca marca transferência própria', () => {
    const l = sugerirLinha({ importId: 'x', date: '2026-11-01', amountCents: 1000, historico: 'PIX RECEBIDO', descricao: 'PIX RECEBIDO', contraparte: 'JOANA EXEMPLO TESTE' });
    expect(l).toMatchObject({ propria: false, incluir: true, categoria: CAT_RECEITA });
  });
});
