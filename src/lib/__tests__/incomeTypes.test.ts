import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db';
import { addIncomeType, deleteIncomeType, incomeTypeUsage, renameIncomeType } from '../incomeTypes';

const typeId = async (name: string) => (await db.incomeTypes.toArray()).find((t) => t.name === name)!.id!;

beforeEach(async () => {
  await db.open();
  await db.incomes.clear();
  await db.incomeTypes.filter((t) => !t.builtin).delete();
});

describe('tipos de renda', () => {
  it('vêm com os 4 tipos padrão', async () => {
    expect((await db.incomeTypes.toArray()).filter((t) => t.builtin).map((t) => t.name)).toEqual(['Salário', 'Renda extra', 'Benefício', 'Outro']);
  });

  it('renomeia um tipo do usuário e as rendas acompanham', async () => {
    const id = await addIncomeType('Aluguel');
    await db.incomes.add({ description: 'Apto', typeId: id, amountCents: 1000, recurrence: 'mensal', startDate: '2026-11-05', createdAt: 0 });
    await renameIncomeType(id, '  Aluguel   recebido ');
    expect((await db.incomeTypes.get(id))!.name).toBe('Aluguel recebido');
    expect((await db.incomes.toArray())[0].typeId).toBe(id);
  });

  it('não deixa nome vazio, repetido ou mexer nos padrão', async () => {
    const id = await addIncomeType('Freela');
    await expect(renameIncomeType(id, ' ')).rejects.toThrow('Informe');
    await expect(renameIncomeType(id, 'salário')).rejects.toThrow('Já existe');
    await expect(renameIncomeType(await typeId('Salário'), 'Pagamento')).rejects.toThrow('padrão');
    await expect(deleteIncomeType(await typeId('Outro'))).rejects.toThrow('padrão');
    expect(await addIncomeType('freela')).toBe(id);
  });

  it('exclui tipo sem uso', async () => {
    const id = await addIncomeType('Pensão');
    expect(await deleteIncomeType(id)).toBe(0);
    expect(await db.incomeTypes.get(id)).toBeUndefined();
  });

  it('tipo em uso: recusa sem mover; com mover, as rendas vão para "Outro"', async () => {
    const id = await addIncomeType('Uber');
    await db.incomes.bulkAdd([1, 2].map((n) => ({ description: `Corrida ${n}`, typeId: id, amountCents: 100, recurrence: 'unica' as const, startDate: '2026-11-10', createdAt: 0 })));
    await expect(deleteIncomeType(id)).rejects.toThrow('2 renda');
    expect((await incomeTypeUsage())[id]).toBe(2);
    expect(await deleteIncomeType(id, { moveToFallback: true })).toBe(2);
    const outro = await typeId('Outro');
    expect((await db.incomes.toArray()).every((i) => i.typeId === outro)).toBe(true);
    expect(await db.incomeTypes.get(id)).toBeUndefined();
  });
});
