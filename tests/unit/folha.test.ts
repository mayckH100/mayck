import { describe, it, expect } from 'vitest';
import { calcularFolha, inss } from '../../server/lib/folha';

describe('Folha 2026 (INSS, IRRF com redução, FGTS)', () => {
  it('INSS progressivo e teto', () => {
    expect(inss(162100)).toBe(12158);       // 7,5% do mínimo
    expect(inss(300000)).toBe(24860);       // = 3.000 × 12% − 111,40 (parcela a deduzir)
    expect(inss(847555)).toBe(98809);       // teto R$ 988,09
    expect(inss(2000000)).toBe(98809);
  });
  it('até R$ 5.000 não paga IR (Lei 15.270)', () => {
    const f = calcularFolha({ brutoCents: 500000 });
    expect(f.irrfCents).toBe(0);
    expect(f.inssCents).toBe(50151);
    expect(f.fgtsCents).toBe(40000);
    expect(f.liquidoCents).toBe(500000 - 50151);
  });
  it('R$ 6.000: exemplo da Receita (simplificado) dá IR 574,29 − redução 179,75', () => {
    // Receita: base 6.000 − 607,20 = 5.392,80 → 574,29; redução = 978,62 − 0,133145 × 6.000 = 179,75
    const f = calcularFolha({ brutoCents: 600000 });
    expect(f.usouSimplificado).toBe(false); // INSS (641,51) é maior que o simplificado → usa as deduções legais
    const g = calcularFolha({ brutoCents: 600000, ano: 2026 });
    expect(g.reducaoIrrfCents).toBe(17975);
    expect(g.irrfCents).toBeGreaterThan(0);
  });
  it('acima de R$ 7.350 sem redução; dependentes reduzem a base', () => {
    const a = calcularFolha({ brutoCents: 1000000 });
    const b = calcularFolha({ brutoCents: 1000000, dependentes: 2 });
    expect(a.reducaoIrrfCents).toBe(0);
    expect(Math.abs(a.irrfCents - b.irrfCents - Math.round(2 * 18959 * 0.275))).toBeLessThanOrEqual(1);
    expect(calcularFolha({ brutoCents: 1000000, outrosDescontosCents: 5000 }).liquidoCents).toBe(a.liquidoCents - 5000);
  });
});
