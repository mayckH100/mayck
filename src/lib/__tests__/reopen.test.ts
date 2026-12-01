import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { db } from '../db';
import { addPayment, reopenInstallment } from '../payments';

describe('reopenInstallment', () => {
  it('apaga pagamentos e comprovantes e volta a parcela para em aberto', async () => {
    const billId = await db.bills.add({ description: 'Teste', createdAt: Date.now() } as any);
    const id = await db.installments.add({ billId, description: 'Teste', number: 1, total: 1, amountCents: 10000, dueDate: '2026-12-15', paid: 0 } as any);
    const rid = await db.receipts.add({ blob: new Blob(['x']), mime: 'image/png', name: 'a.png' } as any);
    await addPayment(id, { amountCents: 4000, date: '2026-12-01' });
    await db.payments.where('installmentId').equals(id).modify({ receiptId: rid });
    await addPayment(id, { amountCents: 6000, date: '2026-12-01' });
    expect((await db.installments.get(id))!.paid).toBe(1);
    expect(await reopenInstallment(id)).toBe(2);
    const it2 = (await db.installments.get(id))!;
    expect(it2.paid).toBe(0);
    expect(it2.paidCents).toBe(0);
    expect(await db.payments.where('installmentId').equals(id).count()).toBe(0);
    expect(await db.receipts.get(rid)).toBeUndefined();
  });
});
