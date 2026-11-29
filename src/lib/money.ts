/** Valores são guardados sempre em centavos (inteiros) para evitar erro de ponto flutuante. */

const fmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function formatBRL(cents: number): string {
  return fmt.format(cents / 100);
}

/**
 * Converte texto digitado ("1.000,50", "1000.5", "R$ 12", "12,3") em centavos.
 * Retorna NaN se não for possível interpretar.
 */
export function parseBRL(input: string): number {
  if (input == null) return NaN;
  let s = String(input).replace(/[R$\s]/g, '').trim();
  if (!s) return NaN;
  const neg = s.startsWith('-');
  s = s.replace(/^-/, '');
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > -1 && lastComma > lastDot) {
    // vírgula é o separador decimal
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > -1 && lastComma > -1) {
    // ponto decimal, vírgula de milhar
    s = s.replace(/,/g, '');
  } else if (lastDot > -1) {
    // só pontos: se houver mais de um, ou exatamente 3 dígitos após, trata como milhar
    const parts = s.split('.');
    if (parts.length > 2 || parts[parts.length - 1].length === 3) s = parts.join('');
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return NaN;
  const cents = Math.round(parseFloat(s) * 100);
  return neg ? -cents : cents;
}

/** Formata centavos para edição em campo de texto: 123456 -> "1.234,56" */
export function centsToInput(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
