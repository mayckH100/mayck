import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, markRemote, SYNC_TABLES } from '../db';
import { guessMethod, importOfx, parseOfx, previewOfx } from '../ofx';

const OFX = `OFXHEADER:100
DATA:OFXSGML
CHARSET:1252
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>0260<ACCTID>12345-6</BANKACCTFROM>
<BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261201120000[-3:BRT]<TRNAMT>-45.90<FITID>A1<MEMO>Transferência enviada pelo Pix - Padaria</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261202<TRNAMT>1500.00<FITID>A2<MEMO>Salário</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261203<TRNAMT>-1.234,56<FITID>A3<MEMO>Pagamento de boleto</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1><SIGNONMSGSRSV1><SONRS><FI><ORG>NU PAGAMENTOS</ORG></FI></SONRS></SIGNONMSGSRSV1></OFX>`;

beforeEach(async () => {
  await db.open();
  await db.transaction('rw', SYNC_TABLES.map((t) => db.table(t)), async () => { markRemote(); for (const t of SYNC_TABLES) await db.table(t).clear(); });
});

describe('2.9.0 — importar extrato OFX', () => {
  it('lê linhas, conta, banco e valores com vírgula', () => {
    const st = parseOfx(OFX);
    expect(st.account).toBe('12345-6');
    expect(st.bank).toBe('NU PAGAMENTOS');
    expect(st.lines.map((l) => [l.date, l.amountCents])).toEqual([['2026-12-01', -4590], ['2026-12-02', 150000], ['2026-12-03', -123456]]);
  });
  it('lança só as saídas como despesas pagas e não duplica', async () => {
    const st = parseOfx(OFX);
    expect(await previewOfx(st)).toMatchObject({ saidas: 2, novas: 2, totalNovasCents: 128046, entradas: 1 });
    expect(await importOfx(st)).toBe(2);
    expect(await importOfx(st)).toBe(0);
    const bills = await db.bills.toArray();
    expect(bills).toHaveLength(2);
    expect(bills.find((b) => b.importId === 'ofx:12345-6:A1')).toMatchObject({ totalCents: 4590, paymentMethod: 'pix', origin: 'ofx', bankName: 'NU PAGAMENTOS', dirty: 1 });
    const its = await db.installments.toArray();
    expect(its.every((i) => i.paid === 1)).toBe(true);
    expect((await db.payments.toArray()).map((p) => p.date).sort()).toEqual(['2026-12-01', '2026-12-03']);
  });
  it('deduz a forma de pagamento', () => {
    expect(guessMethod('COMPRA CARTAO DEBITO MERCADO')).toBe('debito');
    expect(guessMethod('SAQUE 24H')).toBe('dinheiro');
    expect(guessMethod('Tarifa')).toBe('outro');
  });
});
