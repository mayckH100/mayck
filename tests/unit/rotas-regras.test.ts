import { describe, it, expect } from 'vitest';
import { alertaKm, kmReal, normalizarPlaca, placaValida, vencimentosFrota } from '../../server/rotas/rotasRegras';

describe('MCK ROTAS · regras', () => {
  it('placa', () => {
    expect(normalizarPlaca('abc-1d23')).toBe('ABC1D23');
    expect(placaValida('ABC1D23')).toBe(true);
    expect(placaValida('ABC1234')).toBe(true);
    expect(placaValida('AB12345')).toBe(false);
  });
  it('km e alerta', () => {
    expect(kmReal(100, 250)).toBe(150);
    expect(kmReal(100, null)).toBeNull();
    expect(alertaKm({ kmPrevisto: 120, kmLimite: 130, hodometroInicial: 0, hodometroFinal: 125 })).toBeNull();
    expect(alertaKm({ kmPrevisto: 120, hodometroInicial: 0, hodometroFinal: 125 })).toContain('+5 km');
    expect(alertaKm({ kmPrevisto: 120 })).toBeNull();
  });
  it('vencimentos', () => {
    const v = vencimentosFrota([{ placa: 'ABC1234', licenciamentoVence: '2026-12-10', seguroVence: '2027-06-01' }], [{ nome: 'João', cnhVence: '2026-11-01' }], '2026-11-30');
    expect(v.map((x) => x.o)).toEqual(['CNH', 'Licenciamento']);
    expect(v[1].quem).toBe('ABC-1234');
  });
});
