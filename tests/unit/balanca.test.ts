import { describe, it, expect } from 'vitest';
import { eanValido, lerEtiquetaBalanca, pesoDaBalanca, qtdMilDaEtiqueta, variantesCodigoBalanca } from '../../server/erp/shared/balanca';

const comDv = (doze: string) => { const s = [...doze].reduce((a, d, i) => a + Number(d) * (i % 2 ? 3 : 1), 0); return doze + ((10 - (s % 10)) % 10); };

describe('balança v1.58.0', () => {
  it('etiqueta com preço: 2 0123 0 001990 (R$ 19,90)', () => {
    const c = comDv('201230001990');
    expect(eanValido(c)).toBe(true);
    const e = lerEtiquetaBalanca(c, 4, 'PRECO')!;
    expect(e).toMatchObject({ codigoProduto: '0123', valor: 1990 });
    expect(qtdMilDaEtiqueta(e, 3980)).toBe(500); // R$ 39,80/kg → 0,500 kg
  });
  it('etiqueta com peso e código de 5 dígitos', () => {
    const e = lerEtiquetaBalanca(comDv('212345001250'), 5, 'PESO')!;
    expect(e.codigoProduto).toBe('12345');
    expect(qtdMilDaEtiqueta(e, 0)).toBe(1250);
  });
  it('recusa EAN comum e verificador errado', () => {
    expect(lerEtiquetaBalanca(comDv('789123456789'))).toBeNull();
    const c = comDv('201230001990');
    expect(lerEtiquetaBalanca(c.slice(0, 12) + ((Number(c[12]) + 1) % 10))).toBeNull();
  });
  it('código de 6 dígitos, valor de 5', () => { expect(lerEtiquetaBalanca(comDv('200012301990'), 6)).toMatchObject({ codigoProduto: '000123', valor: 1990 }); });
  it('variantes do código', () => { expect(variantesCodigoBalanca('0123')).toEqual(expect.arrayContaining(['0123', '123', '00123'])); });
  it('peso da balança: formatos comuns', () => {
    expect(pesoDaBalanca('\x0201250\x03')).toEqual({ ok: true, gramas: 1250 });
    expect(pesoDaBalanca('ST,GS,+  1.250kg\r\n')).toEqual({ ok: true, gramas: 1250 });
    expect(pesoDaBalanca(' 0,350 kg')).toEqual({ ok: true, gramas: 350 });
    expect(pesoDaBalanca('IIIII').ok).toBe(false);
    expect(pesoDaBalanca('NNNNN').ok).toBe(false);
    expect(pesoDaBalanca('SSSSS').ok).toBe(false);
    expect(pesoDaBalanca('').ok).toBe(false);
  });
});
