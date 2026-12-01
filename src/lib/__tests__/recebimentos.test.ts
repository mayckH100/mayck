import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { todayISO } from '../dates';
import { incomeTimeline, nextIncomeOccurrence, upcomingIncomes } from '../incomeSchedule';

const base = { typeId: 1, amountCents: 400000, recurrence: 'mensal' as const, createdAt: 0 };

beforeEach(async () => {
  await db.incomes.clear();
  await db.incomeReceipts.clear();
});

describe('janela de recebimentos (com IndexedDB)', () => {
  it('renda "todo dia 30" aparece em 30/11 no fuso America/Sao_Paulo', async () => {
    // 30/11/2026 01:39 em São Paulo = 04:39 UTC (horário do print do dono).
    const madrugada = todayISO(new Date('2026-11-30T04:39:00Z'));
    const noite = todayISO(new Date('2026-12-01T02:30:00Z')); // 23:30 de 30/11 em SP
    expect(madrugada).toBe('2026-11-30');
    expect(noite).toBe('2026-11-30');
    await db.incomes.add({ ...base, description: 'Salário Amanda', startDate: '2026-11-30' });
    const incomes = await db.incomes.toArray();
    const occ = incomeTimeline(incomes, await db.incomeReceipts.toArray(), madrugada);
    expect(occ.map((o) => o.date)).toEqual(['2026-11-30', '2026-12-30']);
    expect(occ.some((o) => o.future)).toBe(false);
    expect(upcomingIncomes(incomes, [], madrugada).map((o) => o.date)).toEqual(['2026-11-30', '2026-12-30']);
  });

  it('renda iniciada em meses anteriores continua no dia 30', async () => {
    await db.incomes.add({ ...base, description: 'Salário', startDate: '2026-01-30' });
    const occ = incomeTimeline(await db.incomes.toArray(), [], '2026-11-30');
    expect(occ.map((o) => o.date)).toEqual(['2026-10-30', '2026-11-30', '2026-12-30']);
  });

  it('meses sem dia 30/31 usam o último dia do mês', async () => {
    await db.incomes.add({ ...base, description: 'Dia 30', startDate: '2026-01-30' });
    await db.incomes.add({ ...base, description: 'Dia 31', startDate: '2026-01-31' });
    const occ = incomeTimeline(await db.incomes.toArray(), [], '2027-02-10', 15, 30);
    expect(occ.map((o) => `${o.income.description} ${o.date}`)).toEqual([
      'Dia 30 2027-01-30', 'Dia 31 2027-01-31', 'Dia 30 2027-02-28', 'Dia 31 2027-02-28',
    ]);
    // Ano bissexto e mês de 30 dias
    const d31 = (await db.incomes.toArray()).find((i) => i.description === 'Dia 31')!;
    expect(nextIncomeOccurrence(d31, '2028-02-01')?.date).toBe('2028-02-29');
    expect(nextIncomeOccurrence(d31, '2026-11-01')?.date).toBe('2026-11-30');
  });

  it('startDate futura mostra o 1º recebimento futuro em vez de lista vazia', async () => {
    await db.incomes.add({ ...base, description: 'Novo emprego', startDate: '2027-03-30' });
    const incomes = await db.incomes.toArray();
    const occ = incomeTimeline(incomes, [], '2026-11-30');
    expect(occ).toHaveLength(1);
    expect(occ[0]).toMatchObject({ date: '2027-03-30', future: true, received: false });
    expect(upcomingIncomes(incomes, [], '2026-11-30')[0]).toMatchObject({ date: '2027-03-30', future: true });
  });

  it('recebida some do Início, mas continua nos recentes; renda encerrada não aparece', async () => {
    const id = await db.incomes.add({ ...base, description: 'Salário', startDate: '2026-11-30' });
    await db.incomes.add({ ...base, description: 'Antiga', startDate: '2025-01-05', endDate: '2025-06-05' });
    await db.incomeReceipts.add({ incomeId: id, occurrenceDate: '2026-11-30', receivedAt: 1 });
    const incomes = await db.incomes.toArray();
    const receipts = await db.incomeReceipts.toArray();
    const occ = incomeTimeline(incomes, receipts, '2026-11-30');
    expect(occ.map((o) => [o.date, o.received])).toEqual([['2026-11-30', true], ['2026-12-30', false]]);
    expect(upcomingIncomes(incomes, receipts, '2026-11-30').map((o) => o.date)).toEqual(['2026-12-30']);
  });
});
