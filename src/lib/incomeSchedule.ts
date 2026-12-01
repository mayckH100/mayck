import { addDays, addMonthsClamped, parseISO } from './dates';
import type { Income, IncomeReceipt } from './db';
import { incomeOccurrences, type IncomeOccurrence } from './projection';

/** Ocorrência exibida nas listas; `future` indica o 1º recebimento fora da janela (renda que ainda vai começar). */
export interface ScheduledOccurrence extends IncomeOccurrence { future?: boolean }

/**
 * Primeiro recebimento da renda em `fromISO` ou depois (respeita o "até" e usa o último dia do mês
 * quando o dia não existe, ex.: todo dia 31 → 30/11, 28/02). `null` se a renda já terminou.
 */
export function nextIncomeOccurrence(income: Income, fromISO: string, receipts: IncomeReceipt[] = []): IncomeOccurrence | null {
  const isReceived = (date: string) => receipts.some((r) => r.incomeId === income.id && r.occurrenceDate === date);
  if (income.recurrence === 'unica') return income.startDate >= fromISO ? { income, date: income.startDate, received: isReceived(income.startDate) } : null;
  const anchor = parseISO(income.startDate).d;
  // Pula direto para perto de fromISO (sem percorrer anos de meses um por um).
  const s = parseISO(income.startDate); const f = parseISO(fromISO);
  let i = Math.max(0, (f.y - s.y) * 12 + (f.m - s.m) - 1);
  for (let guard = 0; guard < 600; guard++, i++) {
    const date = addMonthsClamped(income.startDate, i, anchor);
    if (income.endDate && date > income.endDate) return null;
    if (date >= fromISO) return { income, date, received: isReceived(date) };
  }
  return null;
}

/**
 * Recebimentos próximos e recentes (tela Rendas): ocorrências entre hoje-`back` e hoje+`ahead`.
 * Renda que ainda não tem ocorrência na janela (ex.: começa daqui a 3 meses) entra com o 1º recebimento futuro.
 */
export function incomeTimeline(incomes: Income[], receipts: IncomeReceipt[], today: string, back = 31, ahead = 45): ScheduledOccurrence[] {
  const from = addDays(today, -back);
  const to = addDays(today, ahead);
  const out: ScheduledOccurrence[] = [];
  for (const inc of incomes) {
    const occ = incomeOccurrences(inc, from, to, receipts);
    if (occ.length) out.push(...occ);
    else {
      const next = nextIncomeOccurrence(inc, today, receipts);
      if (next) out.push({ ...next, future: true });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.income.description.localeCompare(b.income.description));
}

/** Próximos recebimentos do Início: ainda não recebidos de hoje até hoje+`ahead`; renda sem nenhum nesse prazo mostra o 1º futuro. */
export function upcomingIncomes(incomes: Income[], receipts: IncomeReceipt[], today: string, ahead = 30, limit = 4): ScheduledOccurrence[] {
  const to = addDays(today, ahead);
  const out: ScheduledOccurrence[] = [];
  for (const inc of incomes) {
    const occ = incomeOccurrences(inc, today, to, receipts).filter((o) => !o.received);
    if (occ.length) out.push(...occ);
    else if (!incomeOccurrences(inc, today, to, receipts).length) {
      const next = nextIncomeOccurrence(inc, today, receipts);
      if (next && !next.received) out.push({ ...next, future: true });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date)).slice(0, limit);
}
