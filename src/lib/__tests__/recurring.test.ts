import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import {
  createRecurringBill, deactivateRecurrence, ensureRecurringInstallments, installmentNumberLabel, missingRecurringMonths,
  projectRecurring, reactivateRecurrence, recurringDueDate, recurringHorizonMonth, saveRecurringEdit,
} from '../recurring';
import { addPayment } from '../payments';
import { exportBackup, importBackup } from '../backup';
import { monthlySummary } from '../projection';

const its = async (billId: number) => (await db.installments.where('billId').equals(billId).toArray()).sort((a, b) => a.number - b.number);

beforeEach(async () => {
  await db.open();
  await Promise.all([db.bills.clear(), db.installments.clear(), db.payments.clear(), db.receipts.clear()]);
});

describe('datas da conta recorrente', () => {
  it('dia 31 cai no último dia dos meses curtos', () => {
    expect([1, 2, 3, 4, 5].map((n) => recurringDueDate('2026-12-31', 31, n))).toEqual(['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
    expect(recurringDueDate('2027-12-30', 30, 3)).toBe('2028-02-29');
  });
  it('horizonte = mês seguinte ao atual (fuso de SP)', () => {
    expect(recurringHorizonMonth('2026-12-02')).toBe('2027-01');
    expect(recurringHorizonMonth('2026-01-31')).toBe('2026-02');
  });
  it('rótulo "mês N" para recorrente e "N/T" para parcelada', () => {
    expect(installmentNumberLabel({ number: 3, total: 0 })).toBe('mês 3');
    expect(installmentNumberLabel({ number: 3, total: 10 })).toBe('3/10');
  });
});

describe('conta recorrente mensal', () => {
  it('gera do início até o mês seguinte e não duplica', async () => {
    const id = await createRecurringBill({ description: 'Aluguel', amountCents: 150000, firstDue: '2026-10-31', category: 'Moradia' }, '2026-12-02');
    let list = await its(id);
    expect(list.map((i) => [i.number, i.total, i.dueDate, i.amountCents])).toEqual([
      [1, 0, '2026-10-31', 150000], [2, 0, '2026-11-30', 150000], [3, 0, '2026-12-31', 150000], [4, 0, '2027-01-31', 150000],
    ]);
    // chamadas simultâneas e repetidas não duplicam
    await Promise.all([ensureRecurringInstallments('2026-12-02'), ensureRecurringInstallments('2026-12-02')]);
    expect((await its(id)).length).toBe(4);
    // passa o mês: entra mais um
    await ensureRecurringInstallments('2027-01-05');
    list = await its(id);
    expect(list.map((i) => i.dueDate).at(-1)).toBe('2027-02-28');
    expect(await db.bills.get(id)).toMatchObject({ recurrence: 'mensal', recurringActive: 1, recurringDay: 31, installmentsCount: 5 });
  });

  it('edição muda valor e dia só dos meses em aberto a partir do mês atual', async () => {
    const id = await createRecurringBill({ description: 'Aluguel', amountCents: 100000, firstDue: '2026-11-10' }, '2026-12-02');
    const [nov, dez, jan] = await its(id);
    await addPayment(dez.id!, { amountCents: 100000, date: '2026-12-01' });
    await saveRecurringEdit(id, { description: 'Aluguel apto', amountCents: 120000, day: 5 }, '2026-12-02');
    const list = await its(id);
    expect(list.map((i) => [i.number, i.amountCents, i.dueDate, i.description])).toEqual([
      [1, 100000, '2026-11-10', 'Aluguel apto'], // mês passado em aberto: não muda valor/data
      [2, 100000, '2026-12-10', 'Aluguel apto'], // pago: não muda
      [3, 120000, '2027-01-05', 'Aluguel apto'],
    ]);
    expect(nov.number + jan.number).toBe(4);
    await ensureRecurringInstallments('2027-01-10');
    expect((await its(id)).at(-1)).toMatchObject({ number: 4, amountCents: 120000, dueDate: '2027-02-05' });
  });

  it('desativar mantém os pagos, apaga futuros em aberto (opcional) e para de gerar; reativar volta do mês atual', async () => {
    const id = await createRecurringBill({ description: 'Academia', amountCents: 9990, firstDue: '2026-10-15' }, '2026-12-02');
    const list = await its(id); // out, nov, dez, jan
    await addPayment(list[0].id!, { amountCents: 9990, date: '2026-10-15' });
    const removed = await deactivateRecurrence(id, { removeFutureUnpaid: true }, '2026-12-02');
    expect(removed).toBe(2); // 15/12 e 15/01 (depois de hoje, sem pagamento)
    expect((await its(id)).map((i) => i.dueDate)).toEqual(['2026-10-15', '2026-11-15']);
    expect(await db.bills.get(id)).toMatchObject({ recurringActive: 0, recurringEndedAt: '2026-12-02' });
    await ensureRecurringInstallments('2027-03-01');
    expect((await its(id)).length).toBe(2);
    await reactivateRecurrence(id, '2027-03-20'); // dia 15 de março já passou → volta em abril
    expect((await its(id)).map((i) => [i.number, i.dueDate])).toEqual([[1, '2026-10-15'], [2, '2026-11-15'], [7, '2027-04-15']]);
  });

  it('desativar sem apagar mantém tudo', async () => {
    const id = await createRecurringBill({ description: 'Internet', amountCents: 10000, firstDue: '2026-12-20' }, '2026-12-02');
    expect(await deactivateRecurrence(id, {}, '2026-12-02')).toBe(0);
    expect((await its(id)).length).toBe(2);
  });

  it('projeção virtual dos meses seguintes no resumo de 6 meses', async () => {
    const id = await createRecurringBill({ description: 'Aluguel', amountCents: 50000, firstDue: '2026-12-10' }, '2026-12-02');
    const bills = await db.bills.toArray();
    const insts = await db.installments.toArray();
    const proj = projectRecurring(bills, insts, '2027-05');
    expect(proj.map((p) => p.dueDate)).toEqual(['2027-02-10', '2027-03-10', '2027-04-10', '2027-05-10']);
    expect(proj.every((p) => p.billId === id && p.id === undefined)).toBe(true);
    const sum = monthlySummary(['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05'], [], [], [...insts, ...proj]);
    expect(sum.map((s) => s.pagar)).toEqual([50000, 50000, 50000, 50000, 50000, 50000]);
    // conta desativada não projeta
    expect(missingRecurringMonths({ ...bills[0], recurringActive: 0 }, new Set(), '2027-05')).toEqual([]);
  });

  it('backup leva os campos novos; backup antigo continua importando', async () => {
    const id = await createRecurringBill({ description: 'Aluguel', amountCents: 50000, firstDue: '2026-12-10' }, '2026-12-02');
    const json = await exportBackup();
    await db.bills.clear();
    await importBackup(json);
    expect(await db.bills.get(id)).toMatchObject({ recurrence: 'mensal', recurringActive: 1, recurringDay: 10, recurringStart: '2026-12-10', recurringAmountCents: 50000 });
    const old = JSON.parse(json);
    old.version = 2;
    old.bills = [{ id: 99, description: 'TV', totalCents: 100, installmentsCount: 1, createdAt: 1 }];
    old.installments = [{ id: 99, billId: 99, description: 'TV', number: 1, total: 1, amountCents: 100, dueDate: '2026-12-01', paid: 0, paidCents: 0 }];
    old.payments = [];
    await importBackup(JSON.stringify(old));
    expect(await db.bills.get(99)).toMatchObject({ description: 'TV' });
    expect((await db.bills.get(99))?.recurrence).toBeUndefined();
  });
});
