import 'fake-indexeddb/auto';
import { describe, it, expect } from 'vitest';
import { monthSpending, buildSyncPayload } from '../sync';
import { offlineDecision, type Cached } from '../session';
import { db } from '../db';

describe('gasto do mês', () => {
  it('soma parcelas com vencimento no mês, por categoria', () => {
    const bills = new Map([[1, { id: 1, description: 'A', totalCents: 0, installmentsCount: 1, createdAt: 0, category: 'Mercado' }], [2, { id: 2, description: 'B', totalCents: 0, installmentsCount: 1, createdAt: 0 }]]);
    const insts = [
      { billId: 1, description: 'A', number: 1, total: 1, amountCents: 1000, dueDate: '2026-11-05', paid: 1 as const },
      { billId: 2, description: 'B', number: 1, total: 1, amountCents: 500, dueDate: '2026-11-20', paid: 0 as const },
      { billId: 1, description: 'A', number: 2, total: 2, amountCents: 999, dueDate: '2026-12-05', paid: 0 as const },
    ];
    expect(monthSpending(insts, bills as any, '2026-11')).toEqual({ total: 1500, byCategory: { Mercado: 1000 } });
  });
});

describe('payload de sincronização', () => {
  it('leva só o mínimo (sem linha digitável, banco ou comprovante)', async () => {
    const billId = await db.bills.add({ description: 'Luz', totalCents: 12000, installmentsCount: 1, boletoLine: '8366000000', bankName: 'Banco X', createdAt: 1, category: 'Contas da casa' });
    await db.installments.add({ billId, description: 'Luz', number: 1, total: 1, amountCents: 12000, dueDate: '2026-11-30', paid: 0, receiptId: 9 });
    const p = await buildSyncPayload('2026-11-29');
    expect(p.spentCents).toBe(12000);
    expect(p.bills[0]).toEqual({ localId: String(billId), description: 'Luz', totalCents: 12000, hasBoleto: true, category: 'Contas da casa', createdAt: 1 });
    expect(JSON.stringify(p)).not.toMatch(/8366|Banco X|receipt/);
  });
});

describe('cache offline da assinatura', () => {
  const base = (over: Partial<Cached['me']['subscription']>, cachedAt: number): Cached => ({
    cachedAt,
    me: { offlineGraceHours: 72, csrfToken: '', user: {} as any, subscription: { status: 'ATIVA', active: true, validUntil: new Date(Date.now() + 10 * 86400_000).toISOString(), source: 'MP', priceCents: 1500, trialDays: 2, lastPayment: null, checkedAt: '', ...over } },
  });
  it('libera dentro da validade do cache e do vencimento', () => {
    expect(offlineDecision(base({}, Date.now() - 3600_000))).toBe('ok');
    expect(offlineDecision(base({}, Date.now() - 80 * 3600_000))).toBe('expired-cache');
    expect(offlineDecision(base({ validUntil: new Date(Date.now() - 1000).toISOString() }, Date.now()))).toBe('subscription-ended');
    expect(offlineDecision(base({ active: false, status: 'BLOQUEADA' }, Date.now()))).toBe('subscription-ended');
    expect(offlineDecision(base({ status: 'MASTER', validUntil: null }, Date.now()))).toBe('ok');
  });
});
