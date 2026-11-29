import { describe, it, expect } from 'vitest';
import { addMonthsClamped, daysInMonth, formatBR, parseBR, todayISO, addDays, diffDays, isValidISO } from '../dates';
import { formatBRL, parseBRL } from '../money';

describe('datas', () => {
  it('dias no mês e bissexto', () => {
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2100, 2)).toBe(28);
    expect(daysInMonth(2000, 2)).toBe(29);
  });
  it('addMonthsClamped', () => {
    expect(addMonthsClamped('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsClamped('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonthsClamped('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonthsClamped('2026-02-28', 1, 31)).toBe('2026-03-31');
  });
  it('formata e interpreta dd/mm/aaaa', () => {
    expect(formatBR('2026-03-05')).toBe('05/03/2026');
    expect(parseBR('5/3/2026')).toBe('2026-03-05');
    expect(parseBR('31/02/2026')).toBeNull();
    expect(isValidISO('2026-02-29')).toBe(false);
  });
  it('hoje no fuso de São Paulo', () => {
    // 02:30 UTC de 01/01/2027 ainda é 31/12/2026 em São Paulo (UTC-3)
    expect(todayISO(new Date('2027-01-01T02:30:00Z'))).toBe('2026-12-31');
    expect(todayISO(new Date('2027-01-01T03:30:00Z'))).toBe('2027-01-01');
  });
  it('soma e diferença de dias', () => {
    expect(addDays('2025-02-21', 1)).toBe('2025-02-22');
    expect(diffDays('2026-03-01', '2026-02-01')).toBe(28);
  });
});

describe('moeda', () => {
  it('formata BRL', () => {
    expect(formatBRL(100000).replace(/\s/g, ' ')).toBe('R$ 1.000,00');
  });
  it('interpreta valores digitados', () => {
    expect(parseBRL('1.000,50')).toBe(100050);
    expect(parseBRL('R$ 1000')).toBe(100000);
    expect(parseBRL('12,3')).toBe(1230);
    expect(parseBRL('1000.5')).toBe(100050);
    expect(parseBRL('1.000')).toBe(100000);
    expect(parseBRL('abc')).toBeNaN();
  });
});
