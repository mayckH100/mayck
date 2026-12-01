import { describe, it, expect } from 'vitest';
import { incomeOccurrences, monthlySummary, nextMonths } from '../projection';
import type { Income, Installment } from '../db';

const salario: Income = { id: 1, description: 'Salário', typeId: 1, amountCents: 300000, recurrence: 'mensal', startDate: '2026-01-31', createdAt: 0 };
const extra: Income = { id: 2, description: 'Freela', typeId: 2, amountCents: 50000, recurrence: 'unica', startDate: '2026-02-10', createdAt: 0 };

describe('projeção', () => {
  it('renda mensal no dia 31 respeita meses curtos', () => {
    const occ = incomeOccurrences(salario, '2026-01-01', '2026-04-30');
    expect(occ.map((o) => o.date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  });
  it('marca recebida', () => {
    const occ = incomeOccurrences(salario, '2026-02-01', '2026-02-28', [{ incomeId: 1, occurrenceDate: '2026-02-28', receivedAt: 1 }]);
    expect(occ[0].received).toBe(true);
  });
  it('resumo mensal com saldo acumulado', () => {
    const inst: Installment[] = [
      { billId: 1, description: 'TV', number: 1, total: 2, amountCents: 100000, dueDate: '2026-01-15', paid: 0 },
      { billId: 1, description: 'TV', number: 2, total: 2, amountCents: 100000, dueDate: '2026-02-15', paid: 0 },
    ];
    const s = monthlySummary(['2026-01', '2026-02', '2026-03'], [salario, extra], [], inst);
    expect(s).toEqual([
      { month: '2026-01', receber: 300000, pagar: 100000, emAberto: 100000, saldo: 200000, acumulado: 200000 },
      { month: '2026-02', receber: 350000, pagar: 100000, emAberto: 100000, saldo: 250000, acumulado: 450000 },
      { month: '2026-03', receber: 300000, pagar: 0, emAberto: 0, saldo: 300000, acumulado: 750000 },
    ]);
  });
  it('nextMonths', () => {
    expect(nextMonths('2026-11-29', 3)).toEqual(['2026-11', '2026-12', '2027-01']);
  });
});
