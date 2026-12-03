/**
 * v1.63.4: confere o código de barras informado no cadastro de produto.
 * EAN-8, UPC-A (12), EAN-13 e GTIN-14 têm o último número conferido. Código com letras (Code 128 interno) passa sem conta.
 * Função pura (sem banco): usada pelo servidor e pelos testes.
 */
export function conferirCodigoBarras(codigo: string | null | undefined): { codigo: string | null; erro?: string } {
  if (!codigo) return { codigo: null };
  const c = codigo.replace(/[\s.-]/g, '');
  if (!c) return { codigo: null };
  if (!/^\d+$/.test(c)) return { codigo: c };
  if (![8, 12, 13, 14].includes(c.length)) return { codigo: c, erro: 'Código de barras inválido: use 8, 12, 13 ou 14 números, ou deixe vazio para o sistema gerar' };
  const soma = c.slice(0, -1).split('').reverse().reduce((a, d, i) => a + Number(d) * (i % 2 ? 1 : 3), 0);
  if (String((10 - (soma % 10)) % 10) !== c.slice(-1)) return { codigo: c, erro: 'Código de barras inválido: o último número não confere. Confira a digitação ou leia de novo' };
  return { codigo: c };
}
