import { addMonthsClamped, monthKey, parseISO } from './dates';
import type { Income, IncomeReceipt, Installment } from './db';
import { remainingCents } from './payments';

export interface IncomeOccurrence {
  income: Income;
  date: string;
  received: boolean;
}

/** Gera as ocorrências de uma renda entre [from, to] (datas ISO inclusivas). */
export function incomeOccurrences(income: Income, from: string, to: string, receipts: IncomeReceipt[] = []): IncomeOccurrence[] {
  const out: IncomeOccurrence[] = [];
  const isReceived = (date: string) => receipts.some((r) => r.incomeId === income.id && r.occurrenceDate === date);
  if (income.recurrence === 'unica') {
    if (income.startDate >= from && income.startDate <= to)
      out.push({ income, date: income.startDate, received: isReceived(income.startDate) });
    return out;
  }
  const anchor = parseISO(income.startDate).d;
  for (let i = 0; i < 600; i++) {
    const date = addMonthsClamped(income.startDate, i, anchor);
    if (date > to) break;
    if (income.endDate && date > income.endDate) break;
    if (date >= from) out.push({ income, date, received: isReceived(date) });
  }
  return out;
}

export interface MonthSummary {
  month: string; // AAAA-MM
  receber: number;
  pagar: number;
  /** Quanto ainda falta pagar das parcelas do mês (parciais contam só o restante). */
  emAberto: number;
  saldo: number;
  /** saldo acumulado desde o primeiro mês da janela */
  acumulado: number;
}

/** Resumo mensal de entradas x saídas para uma lista de meses (AAAA-MM). */
export function monthlySummary(
  months: string[],
  incomes: Income[],
  receipts: IncomeReceipt[],
  installments: Installment[],
): MonthSummary[] {
  if (!months.length) return [];
  const from = `${months[0]}-01`;
  const to = `${months[months.length - 1]}-31`;
  const receber: Record<string, number> = {};
  const pagar: Record<string, number> = {};
  const aberto: Record<string, number> = {};
  for (const inc of incomes)
    for (const o of incomeOccurrences(inc, from, to, receipts))
      receber[monthKey(o.date)] = (receber[monthKey(o.date)] ?? 0) + inc.amountCents;
  for (const it of installments) {
    const k = monthKey(it.dueDate);
    if (!months.includes(k)) continue;
    pagar[k] = (pagar[k] ?? 0) + it.amountCents;
    aberto[k] = (aberto[k] ?? 0) + remainingCents(it);
  }
  let acc = 0;
  return months.map((m) => {
    const r = receber[m] ?? 0;
    const p = pagar[m] ?? 0;
    acc += r - p;
    return { month: m, receber: r, pagar: p, emAberto: aberto[m] ?? 0, saldo: r - p, acumulado: acc };
  });
}

export function nextMonths(startISO: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => monthKey(addMonthsClamped(startISO.slice(0, 8) + '01', i)));
}
