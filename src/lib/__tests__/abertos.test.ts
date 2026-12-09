import { describe, it, expect } from 'vitest';
import { abertoDoMes, dividaTotal } from '../abertos';
import { todayISO } from '../dates';
import type { Installment } from '../db';

let n = 0;
const mk = (dueDate: string, amountCents: number, extra: Partial<Installment> = {}): Installment =>
  ({ id: ++n, billId: 1, description: 'x', number: 1, total: 1, amountCents, dueDate, paid: 0, ...extra });

const lista = [
  mk('2026-11-10', 5_000),                       // vencida mês anterior
  mk('2026-10-05', 1_001),                       // vencida 2 meses atrás
  mk('2026-11-20', 9_999, { paid: 1 }),          // paga: fora
  mk('2026-12-01', 10_000),                      // mês atual, já venceu no mês
  mk('2026-12-15', 3_333, { paidCents: 1_000 }), // parcial: conta 2.333
  mk('2026-12-31', 7_000, { paid: 1, paidCents: 7_000 }), // paga
  mk('2027-01-10', 20_000),                      // mês seguinte
  mk('2027-03-01', 1),
];

describe('abertos 2.10.2', () => {
  it('Este mês: só o mês atual, vencidas anteriores separadas e não somadas', () => {
    const r = abertoDoMes(lista, '2026-12-09');
    expect(r.month).toBe('2026-12');
    expect(r.mesCents).toBe(10_000 + 2_333);
    expect(r.itensMes.map((i) => i.dueDate)).toEqual(['2026-12-01', '2026-12-15']);
    expect(r.vencidasCents).toBe(5_000 + 1_001);
    expect(r.vencidas.map((i) => i.dueDate)).toEqual(['2026-10-05', '2026-11-10']);
  });
  it('virada de mês: dezembro vira vencidas e janeiro passa a ser o mês', () => {
    const r = abertoDoMes(lista, '2027-01-01');
    expect(r.month).toBe('2027-01');
    expect(r.mesCents).toBe(20_000);
    expect(r.vencidasCents).toBe(5_000 + 1_001 + 10_000 + 2_333);
  });
  it('virada no fuso de São Paulo (02:59 UTC de 01/01 ainda é 31/12)', () => {
    expect(todayISO(new Date('2027-01-01T02:59:00Z'))).toBe('2026-12-31');
    expect(todayISO(new Date('2027-01-01T03:00:00Z'))).toBe('2027-01-01');
  });
  it('Dívida total: todas as não pagas, por mês, em centavos', () => {
    const t = dividaTotal(lista);
    expect(t.totalCents).toBe(5_000 + 1_001 + 10_000 + 2_333 + 20_000 + 1);
    expect(t.quantidade).toBe(6);
    expect(t.porMes.map((g) => [g.month, g.totalCents])).toEqual([
      ['2026-10', 1_001], ['2026-11', 5_000], ['2026-12', 12_333], ['2027-01', 20_000], ['2027-03', 1],
    ]);
    const m = abertoDoMes(lista, '2026-12-09');
    expect(t.totalCents).toBe(m.mesCents + m.vencidasCents + 20_000 + 1);
  });
  it('vazio', () => {
    expect(abertoDoMes([], '2026-12-09')).toMatchObject({ mesCents: 0, vencidasCents: 0 });
    expect(dividaTotal([])).toEqual({ totalCents: 0, quantidade: 0, porMes: [] });
  });
});
