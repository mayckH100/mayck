import { describe, it, expect } from 'vitest';
import { generateFromInstallment, generateInstallments, planInstallments, sumCents } from '../installments';

describe('generateInstallments', () => {
  it('divide R$ 1.000 em 10 parcelas de R$ 100', () => {
    const p = generateInstallments(100000, 10, '2026-01-15');
    expect(p).toHaveLength(10);
    expect(p.every((x) => x.amountCents === 10000)).toBe(true);
    expect(p.map((x) => x.dueDate)).toEqual([
      '2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15', '2026-05-15',
      '2026-06-15', '2026-07-15', '2026-08-15', '2026-09-15', '2026-10-15',
    ]);
    expect(p[0].number).toBe(1);
    expect(p[9].number).toBe(10);
    expect(p[9].total).toBe(10);
  });

  it('coloca os centavos de arredondamento na última parcela', () => {
    const p = generateInstallments(100000, 3, '2026-03-10'); // 1000/3
    expect(p.map((x) => x.amountCents)).toEqual([33333, 33333, 33334]);
    expect(sumCents(p)).toBe(100000);
  });

  it('soma das parcelas sempre igual ao total', () => {
    for (const [total, n] of [[1, 1], [99, 7], [123457, 12], [999999, 11], [5, 4]]) {
      const p = generateInstallments(total, n, '2026-05-05');
      expect(sumCents(p)).toBe(total);
      expect(p.slice(0, -1).every((x) => x.amountCents === p[0].amountCents)).toBe(true);
    }
  });

  it('conta avulsa (1 parcela)', () => {
    const p = generateInstallments(25990, 1, '2026-12-20');
    expect(p).toEqual([{ number: 1, total: 1, amountCents: 25990, dueDate: '2026-12-20' }]);
  });

  it('vencimento dia 31 cai no último dia dos meses curtos e volta ao 31', () => {
    const p = generateInstallments(60000, 6, '2026-01-31');
    expect(p.map((x) => x.dueDate)).toEqual([
      '2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30',
    ]);
  });

  it('fevereiro de ano bissexto vai para 29', () => {
    const p = generateInstallments(20000, 2, '2028-01-31');
    expect(p[1].dueDate).toBe('2028-02-29');
  });

  it('vira o ano corretamente', () => {
    const p = generateInstallments(30000, 3, '2026-11-30');
    expect(p.map((x) => x.dueDate)).toEqual(['2026-11-30', '2026-12-30', '2027-01-30']);
  });

  it('rejeita entradas inválidas', () => {
    expect(() => generateInstallments(0, 2, '2026-01-01')).toThrow();
    expect(() => generateInstallments(1000, 0, '2026-01-01')).toThrow();
    expect(() => generateInstallments(10.5, 2, '2026-01-01')).toThrow();
  });
});

describe('valor da parcela informado', () => {
  it('12x de R$ 1.500,00 = R$ 18.000,00, todas iguais e mensais', () => {
    const p = generateFromInstallment(150000, 12, '2026-11-30');
    expect(p).toHaveLength(12);
    expect(p.every((x) => x.amountCents === 150000)).toBe(true);
    expect(sumCents(p)).toBe(1800000);
    expect(p[0].dueDate).toBe('2026-11-30');
    expect(p[1].dueDate).toBe('2026-12-30');
    expect(p[3].dueDate).toBe('2027-02-28');
    expect(p[11]).toMatchObject({ number: 12, total: 12, dueDate: '2027-10-30' });
  });

  it('parcela com centavos não sofre arredondamento (3x de R$ 333,33 = R$ 999,99)', () => {
    const p = planInstallments('parcela', 33333, 3, '2026-03-10');
    expect(p.map((x) => x.amountCents)).toEqual([33333, 33333, 33333]);
    expect(sumCents(p)).toBe(99999);
  });

  it('modo total continua dividindo com os centavos na última; à vista é sempre o valor da conta', () => {
    expect(planInstallments('total', 100000, 3, '2026-03-10').map((x) => x.amountCents)).toEqual([33333, 33333, 33334]);
    expect(planInstallments('parcela', 25990, 1, '2026-12-20')).toEqual([{ number: 1, total: 1, amountCents: 25990, dueDate: '2026-12-20' }]);
  });

  it('recusa valores inválidos', () => {
    expect(() => generateFromInstallment(0, 3, '2026-01-01')).toThrow();
    expect(() => generateFromInstallment(100, 0, '2026-01-01')).toThrow();
  });
});
