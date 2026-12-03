import { describe, it, expect } from 'vitest';
import { conferirCodigoBarras as c } from '../../server/erp/shared/codigoBarras';

describe('conferirCodigoBarras (1.63.4)', () => {
  it('aceita EAN-13, EAN-8, UPC-A e GTIN-14 válidos', () => {
    for (const v of ['7891000315507', '96385074', '036000291452', '17891000315504']) expect(c(v)).toEqual({ codigo: v });
  });
  it('tira espaços e traços', () => { expect(c('789 1000-315507')).toEqual({ codigo: '7891000315507' }); });
  it('recusa dígito errado e tamanho errado', () => {
    expect(c('7891000315508').erro).toMatch(/não confere/);
    expect(c('12345').erro).toMatch(/8, 12, 13 ou 14/);
  });
  it('vazio e código com letras passam', () => {
    expect(c(null)).toEqual({ codigo: null });
    expect(c('ABC123')).toEqual({ codigo: 'ABC123' });
  });
});
