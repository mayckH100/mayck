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

/**
 * Parcelas com o MESMO valor informado (o cliente digitou o valor da parcela): total = parcela × nº de parcelas,
 * sem divisão e sem erro de centavos.
 */
export function generateFromInstallment(installmentCents: number, count: number, firstDue: string): InstallmentDraft[] {
  if (!Number.isInteger(installmentCents) || installmentCents <= 0) throw new Error('Valor da parcela deve ser maior que zero.');
  if (!Number.isInteger(count) || count < 1 || count > 420) throw new Error('Número de parcelas inválido (1 a 420).');
  const anchor = parseISO(firstDue).d;
  return Array.from({ length: count }, (_, i) => ({ number: i + 1, total: count, amountCents: installmentCents, dueDate: addMonthsClamped(firstDue, i, anchor) }));
}

/** Como o valor foi informado na Nova conta: valor de cada parcela ou valor total. */
export type AmountMode = 'parcela' | 'total';

/** Monta as parcelas conforme o modo (à vista é sempre o valor da conta). */
export function planInstallments(mode: AmountMode, amountCents: number, count: number, firstDue: string): InstallmentDraft[] {
  return mode === 'parcela' && count > 1 ? generateFromInstallment(amountCents, count, firstDue) : generateInstallments(amountCents, count, firstDue);
}
