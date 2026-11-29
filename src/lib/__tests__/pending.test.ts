import { describe, it, expect } from 'vitest';
import { pendingInstallments, dueStatus } from '../pending';
import type { Installment } from '../db';

const mk = (dueDate: string, paid: 0 | 1 = 0): Installment => ({ billId: 1, description: 'x', number: 1, total: 1, amountCents: 100, dueDate, paid });

describe('pendências', () => {
  it('pega vencidas, hoje e próximos 3 dias, ignora pagas e futuras', () => {
    const list = [mk('2026-12-03'), mk('2026-11-20'), mk('2026-11-29'), mk('2026-12-02'), mk('2026-11-28', 1)];
    expect(pendingInstallments(list, '2026-11-29').map((i) => i.dueDate)).toEqual(['2026-11-20', '2026-11-29', '2026-12-02']);
  });
  it('status', () => {
    expect(dueStatus('2026-11-28', '2026-11-29')).toBe('vencida');
    expect(dueStatus('2026-11-29', '2026-11-29')).toBe('hoje');
    expect(dueStatus('2026-12-02', '2026-11-29')).toBe('breve');
    expect(dueStatus('2026-12-03', '2026-11-29')).toBe('futura');
  });
});
