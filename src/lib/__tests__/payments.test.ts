import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { db, KofreDB } from '../db';
import { generateFromInstallment, planInstallments, sumCents } from '../installments';
import { addPayment, billStatus, billTotals, deletePayment, installmentStatus, paymentsOf, payRemaining, planLabel, remainingCents } from '../payments';
import { exportBackup, importBackup } from '../backup';
import { monthlySummary } from '../projection';
import { pendingInstallments } from '../pending';
import { deleteBill, mergeWithPaid } from '../billEdit';

const pdf = (n = 'comprovante.pdf') => new File(['%PDF-1.4 teste'], n, { type: 'application/pdf' });
const nb = (s: string) => s.replace(/\u00a0/g, ' ');

async function conta(parcela = 150000, n = 2) {
  const billId = await db.bills.add({ description: 'Moto', totalCents: parcela * n, installmentsCount: n, createdAt: 1 });
  await db.installments.bulkAdd(generateFromInstallment(parcela, n, '2026-12-10').map((d) => ({ billId, description: 'Moto', ...d, paid: 0 as const })));
  const its = (await db.installments.where('billId').equals(billId).toArray()).sort((a, b) => a.number - b.number);
  return { billId, its };
}

describe('total calculado pelo valor da parcela', () => {
  it('10x de R$ 100,00 = R$ 1.000,00; 12x de R$ 1.500,00 = R$ 18.000,00; parcela única = total', () => {
    const p = planInstallments('parcela', 10000, 10, '2026-12-01');
    expect(sumCents(p)).toBe(100000);
    expect(p.every((x) => x.amountCents === 10000)).toBe(true);
    expect(nb(planLabel(p))).toBe('10x de R$ 100,00 = R$ 1.000,00');
    expect(nb(planLabel(planInstallments('parcela', 150000, 12, '2026-12-01')))).toBe('12x de R$ 1.500,00 = R$ 18.000,00');
    const unica = planInstallments('parcela', 4990, 1, '2026-12-01');
    expect(unica).toHaveLength(1);
    expect(unica[0].amountCents).toBe(4990);
    expect(nb(planLabel(unica))).toBe('Parcela única de R$ 49,90');
  });
});

describe('pagamentos por parcela', () => {
  it('soma pagamentos parciais em centavos e dá baixa automática ao completar', async () => {
    const { billId, its } = await conta(150000, 2);
    const id = its[0].id!;
    await addPayment(id, { amountCents: 50000, date: '2026-12-01', file: pdf() });
    let it = (await db.installments.get(id))!;
    expect(installmentStatus(it)).toBe('parcial');
    expect(it.paid).toBe(0);
    expect(remainingCents(it)).toBe(100000);
    // valores "quebrados" (0,1 + 0,2 em float daria erro)
    await addPayment(id, { amountCents: 10, date: '2026-12-02' });
    await addPayment(id, { amountCents: 20, date: '2026-12-02' });
    it = (await db.installments.get(id))!;
    expect(it.paidCents).toBe(50030);
    expect(remainingCents(it)).toBe(99970);
    await addPayment(id, { amountCents: 99970, date: '2026-12-05', file: pdf('segundo.pdf') });
    it = (await db.installments.get(id))!;
    expect(it.paid).toBe(1);
    expect(installmentStatus(it)).toBe('paga');
    expect(it.paidAt).toBeTruthy();
    const pays = await paymentsOf(id);
    expect(pays.map((p) => p.amountCents)).toEqual([50000, 10, 20, 99970]);
    expect(pays.filter((p) => p.receiptId != null)).toHaveLength(2);
    // conta: 1 de 2 paga → parcial; pagar a 2ª pelo "Pagar" → quitada
    let all = await db.installments.where('billId').equals(billId).toArray();
    expect(billStatus(all)).toBe('parcial');
    await payRemaining(its[1].id!, { file: pdf() });
    all = await db.installments.where('billId').equals(billId).toArray();
    expect(billStatus(all)).toBe('quitada');
    expect(billTotals(all)).toEqual({ total: 300000, pago: 300000, restante: 0 });
    expect((await paymentsOf(its[1].id!))[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('recusa excesso, zero, negativo e parcela já paga (sem deixar comprovante solto)', async () => {
    const { its } = await conta(10000, 1);
    const id = its[0].id!;
    const receiptsAntes = await db.receipts.count();
    await expect(addPayment(id, { amountCents: 10001, date: '2026-12-01', file: pdf() })).rejects.toThrow(/passa do que falta/);
    await expect(addPayment(id, { amountCents: 0, date: '2026-12-01' })).rejects.toThrow(/maior que zero/);
    await expect(addPayment(id, { amountCents: -5, date: '2026-12-01' })).rejects.toThrow(/maior que zero/);
    await expect(addPayment(id, { amountCents: 100, date: '31/12/2026' })).rejects.toThrow(/data/);
    expect(await db.receipts.count()).toBe(receiptsAntes);
    await addPayment(id, { amountCents: 4000, date: '2026-12-01' });
    await expect(addPayment(id, { amountCents: 6001, date: '2026-12-01' })).rejects.toThrow(/R\$\s60,00/);
    await addPayment(id, { amountCents: 6000, date: '2026-12-01' });
    await expect(payRemaining(id)).rejects.toThrow(/já está paga/);
    expect((await db.installments.get(id))!.paidCents).toBe(10000);
  });

  it('excluir pagamento apaga o comprovante e reabre a parcela', async () => {
    const { its } = await conta(150000, 1);
    const id = its[0].id!;
    await addPayment(id, { amountCents: 50000, date: '2026-12-01' });
    const pid = await addPayment(id, { amountCents: 100000, date: '2026-12-03', file: pdf() });
    const rid = (await db.payments.get(pid))!.receiptId!;
    expect((await db.installments.get(id))!.paid).toBe(1);
    await deletePayment(pid);
    const it = (await db.installments.get(id))!;
    expect(it.paid).toBe(0);
    expect(it.paidAt).toBeUndefined();
    expect(installmentStatus(it)).toBe('parcial');
    expect(remainingCents(it)).toBe(100000);
    expect(await db.receipts.get(rid)).toBeUndefined();
    await deletePayment((await paymentsOf(id))[0].id!);
    expect(installmentStatus((await db.installments.get(id))!)).toBe('aberta');
  });

  it('pendências, previsão e edição consideram só o restante / travam parcela com pagamento', async () => {
    const { billId, its } = await conta(150000, 2);
    await addPayment(its[0].id!, { amountCents: 50000, date: '2026-12-01' });
    const all = await db.installments.where('billId').equals(billId).toArray();
    expect(pendingInstallments(all, '2026-12-09').map((i) => i.number)).toEqual([1]);
    const [dez] = monthlySummary(['2026-12'], [], [], all);
    expect(dez.pagar).toBe(150000);
    expect(dez.emAberto).toBe(100000);
    const merged = mergeWithPaid(generateFromInstallment(20000, 3, '2026-12-20'), all);
    expect(merged[0]).toMatchObject({ amountCents: 150000, dueDate: '2026-12-10', paid: true });
    expect(merged[1]).toMatchObject({ amountCents: 20000 });
    expect(() => mergeWithPaid(generateFromInstallment(100, 1, '2026-12-20'), all.map((i) => (i.number === 2 ? { ...i, paidCents: 1 } : i)))).toThrow('parcela 2');
    await deleteBill(billId);
    expect(await db.payments.where('billId').equals(billId).count()).toBe(0);
  });
});

describe('migração e backup', () => {
  it('IndexedDB v1 → v2: parcela paga com comprovante vira um pagamento único, nada se perde', async () => {
    const name = 'kofre-migracao-teste';
    const v1 = new Dexie(name);
    v1.version(1).stores({
      incomeTypes: '++id, name', incomes: '++id, typeId, recurrence, startDate',
      incomeReceipts: '++id, incomeId, occurrenceDate, [incomeId+occurrenceDate]', bills: '++id, createdAt',
      installments: '++id, billId, dueDate, paid', receipts: '++id', settings: 'key',
    });
    const billId = (await v1.table('bills').add({ description: 'TV', totalCents: 30000, installmentsCount: 3, createdAt: 1 })) as number;
    const rid = (await v1.table('receipts').add({ blob: new Blob(['img']), mime: 'image/jpeg', name: 'c.jpg', size: 3, createdAt: 1 })) as number;
    const paidAt = Date.parse('2026-11-30T23:30:00-03:00'); // 01/12 em UTC, 30/11 em São Paulo
    await v1.table('installments').bulkAdd([
      { billId, description: 'TV', number: 1, total: 3, amountCents: 10000, dueDate: '2026-11-10', paid: 1, paidAt, receiptId: rid },
      { billId, description: 'TV', number: 2, total: 3, amountCents: 10000, dueDate: '2026-12-10', paid: 1, paidAt },
      { billId, description: 'TV', number: 3, total: 3, amountCents: 10000, dueDate: '2027-01-10', paid: 0 },
    ]);
    v1.close();

    const v2 = new KofreDB(name);
    await v2.open();
    expect(v2.verno).toBeGreaterThanOrEqual(2); // v3 (2.3.0) e seguintes mantêm a migração da v2
    const its = (await v2.installments.toArray()).sort((a, b) => a.number - b.number);
    const pays = await v2.payments.toArray();
    expect(pays).toHaveLength(2);
    expect(pays.find((p) => p.installmentId === its[0].id)).toMatchObject({ billId, amountCents: 10000, date: '2026-11-30', receiptId: rid, createdAt: paidAt });
    expect(pays.find((p) => p.installmentId === its[1].id)!.receiptId).toBeUndefined();
    expect(its.map((i) => [i.paid, i.paidCents, i.paidAt ?? null, i.receiptId ?? null])).toEqual([[1, 10000, paidAt, null], [1, 10000, paidAt, null], [0, 0, null, null]]);
    expect((await v2.receipts.get(rid))?.name).toBe('c.jpg');
    expect(await v2.bills.count()).toBe(1);
    v2.close();
  });

  it('backup v2 leva os pagamentos; backup antigo (v1) é convertido na importação', async () => {
    await db.delete();
    await db.open();
    const { its } = await conta(150000, 1);
    await addPayment(its[0].id!, { amountCents: 50000, date: '2026-12-01', file: pdf() });
    const json = await exportBackup();
    const parsed = JSON.parse(json);
    expect(parsed.version).toBe(2);
    expect(parsed.payments).toHaveLength(1);
    await db.payments.clear();
    expect(await importBackup(json)).toMatchObject({ payments: 1, receipts: 1 });
    const pays = await db.payments.toArray();
    expect(pays[0]).toMatchObject({ amountCents: 50000, date: '2026-12-01' });
    expect((await db.receipts.get(pays[0].receiptId!))?.mime).toBe('application/pdf');
    expect(installmentStatus((await db.installments.get(its[0].id!))!)).toBe('parcial');

    const antigo = {
      app: 'minha-caixa-kofre', version: 1,
      bills: [{ id: 7, description: 'Geladeira', totalCents: 100000, installmentsCount: 1, createdAt: 1 }],
      installments: [{ id: 70, billId: 7, description: 'Geladeira', number: 1, total: 1, amountCents: 100000, dueDate: '2026-12-01', paid: 1, paidAt: Date.parse('2026-12-01T12:00:00-03:00'), receiptId: 9 }],
      receipts: [{ id: 9, mime: 'image/jpeg', name: 'c.jpg', size: 3, createdAt: 1, data: btoa('ola') }],
    };
    expect(await importBackup(JSON.stringify(antigo))).toMatchObject({ bills: 1, receipts: 1, payments: 1 });
    expect(await db.payments.toArray()).toEqual([expect.objectContaining({ installmentId: 70, billId: 7, amountCents: 100000, date: '2026-12-01', receiptId: 9 })]);
    expect(await db.installments.get(70)).toMatchObject({ paid: 1, paidCents: 100000 });
    expect((await db.installments.get(70))!.receiptId).toBeUndefined();
  });
});
