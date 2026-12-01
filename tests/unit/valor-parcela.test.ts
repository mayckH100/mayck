import { describe, it, expect } from 'vitest';
import { gerarParcelas, conferirParcelas } from '../../server/erp/financeiro/parcelas';

// v1.62.0 — "Informar: Valor da parcela": total = parcela × quantidade e todas as parcelas iguais.
describe('Financeiro: informar o valor da parcela', () => {
  it('total calculado e parcelas iguais ao valor digitado', () => {
    const parcela = 33333; const qtd = 7;
    const ps = gerarParcelas(parcela * qtd, qtd, '2026-12-10');
    expect(ps).toHaveLength(7);
    expect(ps.every((p) => p.valorCents === parcela)).toBe(true);
    expect(conferirParcelas(ps.map((p) => ({ vencimento: p.vencimento, valorCents: p.valorCents })), parcela * qtd).ok).toBe(true);
  });
});
