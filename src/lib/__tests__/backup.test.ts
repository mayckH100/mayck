import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { db } from '../db';
import { exportBackup, importBackup } from '../backup';

describe('backup', () => {
  it('exporta e importa com comprovante em base64', async () => {
    await db.open();
    const billId = await db.bills.add({ description: 'Geladeira', totalCents: 100000, installmentsCount: 1, createdAt: 1 });
    const receiptId = await db.receipts.add({ blob: new Blob(['ola'], { type: 'image/jpeg' }), mime: 'image/jpeg', name: 'c.jpg', size: 3, createdAt: 1 });
    await db.installments.add({ billId, description: 'Geladeira', number: 1, total: 1, amountCents: 100000, dueDate: '2026-12-01', paid: 1, receiptId });
    const json = await exportBackup();
    const parsed = JSON.parse(json);
    expect(parsed.receipts[0].data).toBe(btoa('ola'));
    expect(parsed.incomeTypes.map((t: any) => t.name)).toContain('Salário');

    await db.bills.clear();
    await db.receipts.clear();
    const res = await importBackup(json);
    expect(res).toMatchObject({ bills: 1, incomes: 0, receipts: 1 });
    const r = await db.receipts.get(receiptId);
    expect(r?.mime).toBe('image/jpeg');
    expect(r?.size).toBe(3);
  });
  it('recusa arquivo de outro app', async () => {
    await expect(importBackup('{"app":"outro"}')).rejects.toThrow(/não é um backup/);
    await expect(importBackup('xx')).rejects.toThrow(/JSON/);
  });
});
