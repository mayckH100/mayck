import { describe, expect, it } from 'vitest';
import { parseExtratoRows, rowsFromLines, pdfItemsToRows, extrairContraparte } from '../extratoPdf';

/** Extratos 100% fictícios (nomes, documentos e valores inventados), só com o formato de cada banco. */

/** Linha em colunas fixas: Data(0) | Lançamentos(12) | Descrição(36) | Valor (termina na col. 72) | Saldo (termina na 88). */
const L = (data = '', lanc = '', desc = '', valor = '', saldo = '') => {
  let s = data.padEnd(12) + lanc.padEnd(24) + desc.padEnd(24);
  s = s.padEnd(72 - valor.length) + valor;
  return (s.padEnd(88 - saldo.length) + saldo).trimEnd();
};
const HEADER = L('Data', 'Lançamentos', 'Descrição', 'Valor (R$)', 'Saldo (R$)');

const ITAU = [
  'JOANA EXEMPLO TESTE',
  'CPF: 000.000.000-00  agência: 0000  conta: 00000-0',
  'Saldo em conta',
  'R$ 389,01',
  'Limite da Conta utilizado    Limite da Conta disponível',
  'R$ 0,00    R$ 0,00',
  'Extrato conta corrente',
  'Período de visualização: 01/11/2026 até 30/11/2026    Emitido em: 30/11/2026 10:00:00',
  HEADER,
  L('05/11/2026', 'PAGAMENTO DE PIX QR', 'LOJA FICTICIA', '-10,99'),
  L('', 'CODE', 'COMERCIO LTDA'),
  L('05/11/2026', 'PIX RECEBIDO', 'FULANO DE TAL', '500,00'),
  L('', '', 'SOBRENOME'),
  L('04/11/2026', '', '', '', '-100,00'),
  L('04/11/2026', 'PIX ENVIADO', 'JOANA EXEMPLO', '-200,00'),
  L('04/11/2026', '', 'TESTE'),
  L('', 'PAGAMENTO DE BOLETO', 'ENEL DISTRIBUICAO', '-80,00'),
  L('', '', 'SAO PAULO'),
  '--- página 2 ---',
  HEADER,
  L('03/11/2026', 'PIX DEVOLVIDO', 'LOJA FICTICIA', '10,99'),
  L('', '', 'COMERCIO LTDA'),
  L('02/11/2026', 'PAGAMENTO DE PIX QR', 'LOJA FICTICIA', '-10,99'),
  L('', 'CODE', 'COMERCIO LTDA'),
  L('02/11/2026', 'SAÍDA', 'PAGAMENTOCONTA', '-20,00'),
  L('', '', 'VIVOFIXO'),
  L('01/11/2026', 'PIX RECEBIDO', 'JOANA EXEMPLO', '100,00'),
  L('', '', 'TESTE'),
  L('31/10/2026', '', '', '', '100,00'),
];

describe('2.11.0 — extrato PDF: estilo Itaú (colunas, linhas quebradas, data da linha seguinte)', () => {
  const st = parseExtratoRows(rowsFromLines(ITAU));
  it('acha os 8 lançamentos, sem as linhas de saldo', () => {
    expect(st.lines).toHaveLength(8);
    expect(st.lines.map((l) => [l.date, l.amountCents])).toEqual([
      ['2026-11-05', -1099], ['2026-11-05', 50000], ['2026-11-04', -20000], ['2026-11-04', -8000],
      ['2026-11-03', 1099], ['2026-11-02', -1099], ['2026-11-02', -2000], ['2026-11-01', 10000],
    ]);
  });
  it('junta histórico e contraparte das linhas de continuação', () => {
    expect(st.lines[0]).toMatchObject({ historico: 'PAGAMENTO DE PIX QR CODE', contraparte: 'LOJA FICTICIA COMERCIO LTDA' });
    expect(st.lines[1]).toMatchObject({ historico: 'PIX RECEBIDO', contraparte: 'FULANO DE TAL SOBRENOME' });
    // continuação que veio com a data do próximo lançamento à esquerda
    expect(st.lines[2].contraparte).toBe('JOANA EXEMPLO TESTE');
    expect(st.lines[3]).toMatchObject({ date: '2026-11-04', historico: 'PAGAMENTO DE BOLETO', contraparte: 'ENEL DISTRIBUICAO SAO PAULO' });
  });
  it('lê titular, período e saldos; saldo inicial + entradas − saídas = saldo final', () => {
    expect(st.holder).toBe('JOANA EXEMPLO TESTE');
    expect([st.periodStart, st.periodEnd]).toEqual(['2026-11-01', '2026-11-30']);
    expect(st.saldoInicialCents).toBe(10000);
    expect(st.saldoFinalCents).toBe(38901);
    expect(st.saldoInicialCents! + st.lines.reduce((s, l) => s + l.amountCents, 0)).toBe(st.saldoFinalCents);
  });
});

describe('2.11.0 — extrato PDF: outros bancos (fictícios)', () => {
  it('Nubank: seções Total de entradas/saídas dão o sinal; contraparte do Pix', () => {
    const st = parseExtratoRows(rowsFromLines([
      'Joana Exemplo Teste   CPF •••.000.000-••   Agência 0001   Conta 0000000-0',
      '01 DE NOVEMBRO DE 2026 a 30 DE NOVEMBRO DE 2026',
      '03 NOV 2026   Total de entradas   + 1.500,00',
      '              Transferência recebida pelo Pix   EMPRESA FICTICIA LTDA - 00.000.000/0001-00 - BANCO X   1.500,00',
      '              Total de saídas   - 45,90',
      '              Compra no débito   Padaria Pão Bom   45,90',
      '04 NOV 2026   Total de saídas   - 120,00',
      '              Transferência enviada pelo Pix   Maria Ficticia - •••.000.000-•• - BANCO Y   120,00',
      'Saldo final do período   1.334,10',
    ]));
    expect(st.bank).toBe('');
    expect(st.holder).toBe('Joana Exemplo Teste');
    expect(st.lines.map((l) => [l.date, l.amountCents, l.contraparte])).toEqual([
      ['2026-11-03', 150000, 'EMPRESA FICTICIA LTDA'], ['2026-11-03', -4590, 'Padaria Pão Bom'], ['2026-11-04', -12000, 'Maria Ficticia'],
    ]);
    expect(st.saldoFinalCents).toBe(133410);
  });

  it('Bradesco: colunas Crédito/Débito, data só no 1º do dia, REM: na linha de baixo, ano com 2 dígitos', () => {
    const C = (data = '', hist = '', doc = '', cred = '', deb = '', saldo = '') => {
      let s = data.padEnd(12) + hist.padEnd(28) + doc.padEnd(10);
      s = s.padEnd(64 - cred.length) + cred; s = s.padEnd(78 - deb.length) + deb; return (s.padEnd(92 - saldo.length) + saldo).trimEnd();
    };
    const st = parseExtratoRows(rowsFromLines([
      'Bradesco  Extrato de: Conta Corrente   Movimentação entre: 01/11/2026 e 30/11/2026',
      C('Data', 'Histórico', 'Docto.', 'Crédito (R$)', 'Débito (R$)', 'Saldo (R$)'),
      C('', 'SALDO ANTERIOR', '', '', '', '1.000,00'),
      C('02/11/2026', 'PIX RECEBIDO', '1234567', '300,00', '', '1.300,00'),
      C('', 'REM: CARLOS FICTICIO'),
      C('', 'TARIFA BANCARIA CESTA', '0000001', '', '35,00', '1.265,00'),
      C('05/11/26', 'UBER DO BRASIL TECNOLOGIA', '0000002', '', '22,50', '1.242,50'),
    ]));
    expect(st.bank).toBe('Bradesco');
    expect(st.lines.map((l) => [l.date, l.amountCents])).toEqual([['2026-11-02', 30000], ['2026-11-02', -3500], ['2026-11-05', -2250]]);
    expect(st.lines[0].contraparte).toBe('CARLOS FICTICIO');
    expect(st.lines[1].descricao).not.toMatch(/0000001/);
    expect(st.saldoInicialCents).toBe(100000);
    expect(st.saldoFinalCents).toBe(124250);
  });

  it('Caixa: sufixo C/D e saldo na mesma linha', () => {
    const st = parseExtratoRows(rowsFromLines([
      'CAIXA ECONOMICA FEDERAL - Extrato por período',
      '01/11/2026   000123   CRED PIX FULANO FICTICIO   250,00 C   1.250,00 C',
      '02/11/2026   000124   PAG BOLETO SABESP   89,90 D   1.160,10 C',
      '03/11/2026   000125   SAQUE ATM   100,00 D   1.060,10 C',
    ]));
    expect(st.bank).toBe('Caixa');
    expect(st.lines.map((l) => l.amountCents)).toEqual([25000, -8990, -10000]);
    expect(st.lines[0].descricao).toBe('CRED PIX FULANO FICTICIO');
  });

  it('Banco do Brasil: (+)/(−), S A L D O ignorado, data/hora fora da contraparte', () => {
    const st = parseExtratoRows(rowsFromLines([
      'Banco do Brasil   Extrato de conta corrente',
      '01/11/2026   Pix - Recebido   01/11 10:00 Fulano Ficticio   150,00 (+)',
      '02/11/2026   Pix - Enviado   02/11 11:00 Mercado Bom Preço   45,00 (-)',
      '             S A L D O   1.105,00 (+)',
    ]));
    expect(st.lines.map((l) => [l.amountCents, l.contraparte])).toEqual([[15000, 'Fulano Ficticio'], [-4500, 'Mercado Bom Preço']]);
  });

  it('Inter: data por extenso com "Saldo do dia", -R$ e aspas', () => {
    const st = parseExtratoRows(rowsFromLines([
      'Banco Inter   Período: 01/11/2026 a 30/11/2026',
      '1 de Novembro de 2026   Saldo do dia: R$ 1.000,00',
      'Pix enviado: "Maria Ficticia"   -R$ 50,00   R$ 950,00',
      'Pix recebido: "Empresa Exemplo"   R$ 2.000,00   R$ 2.950,00',
      '2 de Novembro de 2026   Saldo do dia: R$ 2.950,00',
      'Compra no debito: "Posto Ficticio"   -R$ 120,00   R$ 2.830,00',
    ]));
    expect(st.bank).toBe('Inter');
    expect(st.lines.map((l) => [l.date, l.amountCents, l.contraparte])).toEqual([
      ['2026-11-01', -5000, 'Maria Ficticia'], ['2026-11-01', 200000, 'Empresa Exemplo'], ['2026-11-02', -12000, 'Posto Ficticio'],
    ]);
  });

  it('Santander: dd/mm sem ano usa o período, inclusive na virada do ano', () => {
    const st = parseExtratoRows(rowsFromLines([
      'Santander   Período: 15/12/2025 a 14/01/2026',
      '20/12   PIX ENVIADO JOSE FICTICIO   -30,00',
      '05/01   PIX RECEBIDO ANA FICTICIA   80,00',
    ]));
    expect(st.lines.map((l) => [l.date, l.amountCents])).toEqual([['2025-12-20', -3000], ['2026-01-05', 8000]]);
    expect(st.lines[0].contraparte).toBe('JOSE FICTICIO');
  });

  it('Mercado Pago: dd-mm-aaaa, ID da operação fora da descrição, R$ -45,90', () => {
    const M = (d = '', desc = '', id = '', v = '', s = '') => (d.padEnd(12) + desc.padEnd(44) + id.padEnd(16) + v.padStart(12) + s.padStart(14)).trimEnd();
    const st = parseExtratoRows(rowsFromLines([
      'Mercado Pago   Extrato de conta   Período: 01-11-2026 a 30-11-2026',
      M('Data', 'Descrição', 'ID da operação', 'Valor', 'Saldo'),
      M('01-11-2026', 'Transferência Pix enviada Maria Ficticia', '12345678901', 'R$ -45,90', 'R$ 954,10'),
      M('02-11-2026', 'Rendimentos', '12345678902', 'R$ 0,15', 'R$ 954,25'),
    ]));
    expect(st.bank).toBe('Mercado Pago');
    expect(st.lines.map((l) => [l.date, l.amountCents, l.contraparte ?? null])).toEqual([['2026-11-01', -4590, 'Maria Ficticia'], ['2026-11-02', 15, null]]);
    expect(st.lines[0].descricao).not.toMatch(/12345678901/);
  });

  it('PicPay: "- R$" / "+ R$", hora junto da data, "para"/"de" fora do nome', () => {
    const st = parseExtratoRows(rowsFromLines([
      'PicPay   Extrato   01/11/2026 a 30/11/2026',
      '01/11/2026 10:30   Pix enviado para Maria Ficticia   - R$ 45,90',
      '02/11/2026 08:00   Pix recebido de Empresa Exemplo   + R$ 300,00',
    ]));
    expect(st.bank).toBe('PicPay');
    expect(st.lines.map((l) => [l.amountCents, l.contraparte])).toEqual([[-4590, 'Maria Ficticia'], [30000, 'Empresa Exemplo']]);
  });

  it('sem lançamentos reconhecíveis: lista vazia (o app mostra a mensagem e sugere OFX)', () => {
    expect(parseExtratoRows(rowsFromLines(['Documento qualquer', 'sem valores']))).toMatchObject({ lines: [] });
  });
});

describe('2.11.0 — pdf.js → linhas', () => {
  it('junta pedaços encostados (acentos separados) e separa colunas', () => {
    const rows = pdfItemsToRows([
      { page: 1, y: 500, x: 40, w: 30, h: 9, str: 'Descriç' }, { page: 1, y: 500, x: 70, w: 4, h: 9, str: 'ã' }, { page: 1, y: 500, x: 74, w: 4, h: 9, str: 'o' },
      { page: 1, y: 499, x: 416, w: 40, h: 9, str: '-10,99' }, { page: 1, y: 480, x: 40, w: 30, h: 9, str: 'CODE' },
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0].cells.map((c) => c.text)).toEqual(['Descrição', '-10,99']);
  });
  it('contraparte por palavras-chave', () => {
    expect(extrairContraparte('Transferência enviada pelo Pix Maria Ficticia - •••.000.000-•• - BANCO', '')).toBe('Maria Ficticia');
    expect(extrairContraparte('PIX ENVIADO', 'DA SILVA FICTICIO')).toBe('DA SILVA FICTICIO');
  });
});
