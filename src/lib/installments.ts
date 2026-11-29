import { addMonthsClamped, parseISO } from './dates';

export interface InstallmentDraft {
  number: number; // 1..n
  total: number; // n
  amountCents: number;
  dueDate: string; // AAAA-MM-DD
}

/**
 * Divide o valor total em parcelas mensais.
 * - Cada parcela recebe o valor inteiro em centavos (divisão truncada);
 * - a diferença de arredondamento (centavos) vai para a ÚLTIMA parcela;
 * - vencimentos mensais mantêm o dia do 1º vencimento; se o dia não existir
 *   no mês, cai no último dia do mês.
 */
export function generateInstallments(totalCents: number, count: number, firstDue: string): InstallmentDraft[] {
  if (!Number.isInteger(totalCents) || totalCents <= 0) throw new Error('Valor total deve ser maior que zero.');
  if (!Number.isInteger(count) || count < 1 || count > 420) throw new Error('Número de parcelas inválido (1 a 420).');
  const base = Math.floor(totalCents / count);
  const anchor = parseISO(firstDue).d;
  const list: InstallmentDraft[] = [];
  for (let i = 0; i < count; i++) {
    const isLast = i === count - 1;
    list.push({
      number: i + 1,
      total: count,
      amountCents: isLast ? totalCents - base * (count - 1) : base,
      dueDate: addMonthsClamped(firstDue, i, anchor),
    });
  }
  return list;
}

export function sumCents(items: { amountCents: number }[]): number {
  return items.reduce((s, i) => s + i.amountCents, 0);
}
