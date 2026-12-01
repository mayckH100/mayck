import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { db } from '../db';
import { generateFromInstallment } from '../installments';
import { deleteBill, mergeWithPaid, planFromInstallments, saveBillEdit } from '../billEdit';

async function criar() {
  const billId = await db.bills.add({ description: 'TV', totalCents: 30000, installmentsCount: 3, createdAt: 1 });
  await db.installments.bulkAdd(generateFromInstallment(10000, 3, '2026-12-10').map((d) => ({ billId, description: 'TV', ...d, paid: 0 as const })));
  return billId;
}

describe('edição de conta', () => {
  it('lê o plano das parcelas', async () => {
    const billId = await criar();
    expect(planFromInstallments(await db.installments.where('billId').equals(billId).toArray()))
      .toEqual({ mode: 'parcela', amountCents: 10000, count: 3, firstDue: '2026-12-10' });
  });

  it('muda campos e número de parcelas, preservando a paga', async () => {
    const billId = await criar();
    const first = (await db.installments.where('billId').equals(billId).toArray())[0];
    await db.receipts.add({ blob: new Blob(['x']), mime: 'image/png', name: 'c', size: 1, createdAt: 1 }).then((rid) =>
      db.installments.update(first.id!, { paid: 1, paidAt: 1, receiptId: rid }));
    const drafts = generateFromInstallment(12000, 4, '2026-12-15');
    await saveBillEdit(billId, { description: 'TV Sala', category: 'Lazer' }, mergeWithPaid(drafts, await db.installments.where('billId').equals(billId).toArray()));
    const its = (await db.installments.where('billId').equals(billId).toArray()).sort((a, b) => a.number - b.number);
    expect(its.map((i) => [i.number, i.total, i.amountCents, i.dueDate, i.paid])).toEqual([
      [1, 4, 10000, '2026-12-10', 1], [2, 4, 12000, '2027-01-15', 0], [3, 4, 12000, '2027-02-15', 0], [4, 4, 12000, '2027-03-15', 0],
    ]);
    expect(its.every((i) => i.description === 'TV Sala')).toBe(true);
    expect(await db.bills.get(billId)).toMatchObject({ description: 'TV Sala', totalCents: 46000, installmentsCount: 4, category: 'Lazer' });
    // não reduz abaixo de uma parcela paga
    await db.installments.update(its[3].id!, { paid: 1 });
    expect(() => mergeWithPaid(generateFromInstallment(100, 2, '2026-12-15'), its.map((i, k) => (k === 3 ? { ...i, paid: 1 as const } : i)))).toThrow('parcela 4');
  });

  it('exclui conta, parcelas e comprovantes', async () => {
    const billId = await criar();
    const rid = await db.receipts.add({ blob: new Blob(['x']), mime: 'image/png', name: 'c', size: 1, createdAt: 1 });
    const [it] = await db.installments.where('billId').equals(billId).toArray();
    await db.installments.update(it.id!, { paid: 1, receiptId: rid });
    await deleteBill(billId);
    expect(await db.bills.get(billId)).toBeUndefined();
    expect(await db.installments.where('billId').equals(billId).count()).toBe(0);
    expect(await db.receipts.get(rid)).toBeUndefined();
  });
});
