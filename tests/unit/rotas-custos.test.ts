/** v1.66.0 — MCK ROTAS: custos (combustível, pedágio, outros), lucro por rota, totais do mês e abas Coleta/Entrega dos Locais. */
import { describe, it, expect } from 'vitest';
import { custosRotaCents, lucroRotaCents, totaisRotas, localNaAba } from '../../server/rotas/rotasRegras';

describe('MCK ROTAS · custos e lucro (v1.66.0)', () => {
  it('custos = combustível + pedágio + outros; lucro = frete − custos', () => {
    const r = { freteCents: 35000, combustivelCents: 21000, pedagioCents: 1300, outrosCustosCents: 0 };
    expect(custosRotaCents(r)).toBe(22300);
    expect(lucroRotaCents(r)).toBe(12700);
  });
  it('sem custos o lucro é o frete; valores ausentes contam zero; lucro pode ser negativo', () => {
    expect(lucroRotaCents({ freteCents: 35000 })).toBe(35000);
    expect(custosRotaCents({})).toBe(0);
    expect(lucroRotaCents({ freteCents: 1000, combustivelCents: 1500, outrosCustosCents: null })).toBe(-500);
  });
  it('totais do mês somam frete, custos por tipo e lucro, sem as canceladas', () => {
    const t = totaisRotas([
      { status: 'CONCLUIDA', freteCents: 35000, combustivelCents: 21000, pedagioCents: 1300 },
      { status: 'PLANEJADA', freteCents: 10000, outrosCustosCents: 500 },
      { status: 'CANCELADA', freteCents: 99999, combustivelCents: 99999 },
    ]);
    expect(t).toEqual({ freteCents: 45000, combustivelCents: 21000, pedagioCents: 1300, outrosCustosCents: 500, custosCents: 22800, lucroCents: 22200 });
    expect(totaisRotas([])).toMatchObject({ freteCents: 0, custosCents: 0, lucroCents: 0 });
  });
  it('Locais: coleta = origem, entrega = destino, "ambos" nas duas abas', () => {
    expect(localNaAba({ papel: 'ORIGEM' }, 'COLETA')).toBe(true);
    expect(localNaAba({ papel: 'ORIGEM' }, 'ENTREGA')).toBe(false);
    expect(localNaAba({ papel: 'DESTINO' }, 'ENTREGA')).toBe(true);
    expect(localNaAba({ papel: 'DESTINO' }, 'COLETA')).toBe(false);
    expect(localNaAba({ papel: 'AMBOS' }, 'COLETA') && localNaAba({ papel: 'AMBOS' }, 'ENTREGA')).toBe(true);
  });
});
