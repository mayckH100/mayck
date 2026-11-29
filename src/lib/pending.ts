import { addDays } from './dates';
import type { Installment } from './db';

export const PENDING_WINDOW_DAYS = 3;

/** Parcelas em aberto vencidas, vencendo hoje ou nos próximos 3 dias, em ordem de vencimento. */
export function pendingInstallments(all: Installment[], today: string): Installment[] {
  const limit = addDays(today, PENDING_WINDOW_DAYS);
  return all
    .filter((i) => i.paid === 0 && i.dueDate <= limit)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

export function dueStatus(dueDate: string, today: string): 'vencida' | 'hoje' | 'breve' | 'futura' {
  if (dueDate < today) return 'vencida';
  if (dueDate === today) return 'hoje';
  if (dueDate <= addDays(today, PENDING_WINDOW_DAYS)) return 'breve';
  return 'futura';
}
