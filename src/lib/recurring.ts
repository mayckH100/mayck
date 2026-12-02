import { db, type Bill, type Installment } from './db';
import { addMonthsClamped, isValidISO, monthKey, parseISO, todayISO } from './dates';
import { hasPayments } from './payments';
import { formatBRL } from './money';

/**
 * Conta recorrente mensal (2.3.0): ex.: aluguel. A conta não tem nº de parcelas; os meses são gerados aos poucos
 * ("lazy"), sempre do início até o MÊS SEGUINTE ao atual (America/Sao_Paulo). O mês N vence no dia escolhido,
 * caindo no último dia do mês quando ele não existe (31 → 28/29/30).
 *
 * Nas parcelas, `total = 0` marca a conta aberta (sem fim) e `number` é o nº do mês desde o início (mês 1, 2, 3…).
 */
export const RECURRING_MONTHS_AHEAD = 1;

export const isRecurring = (b: Pick<Bill, 'recurrence'> | undefined | null): boolean => b?.recurrence === 'mensal';
export const isRecurringActive = (b: Pick<Bill, 'recurrence' | 'recurringActive'> | undefined | null): boolean =>
  isRecurring(b) && b!.recurringActive !== 0;

/** Parcela de conta recorrente (total 0 = sem fim). */
export const isRecurringInstallment = (it: Pick<Installment, 'total'>) => it.total === 0;

/** "3/12" para parcelada, "mês 3" para recorrente. */
export function installmentNumberLabel(it: Pick<Installment, 'number' | 'total'>): string {
  return isRecurringInstallment(it) ? `mês ${it.number}` : `${it.number}/${it.total}`;
}

const monthIndex = (iso: string) => { const { y, m } = parseISO(iso); return y * 12 + (m - 1); };

/** Vencimento do mês N (1 = mês do início), com o dia limitado ao último dia do mês. */
export function recurringDueDate(startISO: string, day: number, n: number): string {
  return addMonthsClamped(startISO, n - 1, day);
}

/** Nº do mês (1, 2, 3…) de uma data em relação ao início da recorrência. */
export function recurringNumberFor(startISO: string, iso: string): number {
  return monthIndex(iso) - monthIndex(startISO) + 1;
}

/** Último mês (AAAA-MM) que deve existir materializado: o mês seguinte ao de hoje. */
export function recurringHorizonMonth(today: string): string {
  return monthKey(addMonthsClamped(today.slice(0, 8) + '01', RECURRING_MONTHS_AHEAD));
}

export interface RecurringDraft { number: number; total: 0; amountCents: number; dueDate: string }

/**
 * Meses que faltam gerar (ou projetar) para uma conta recorrente ativa, do início (ou do ponto de reativação)
 * até `untilMonth` (AAAA-MM, inclusivo). Não repete números que já existem.
 */
export function missingRecurringMonths(bill: Bill, existingNumbers: Set<number>, untilMonth: string): RecurringDraft[] {
  if (!isRecurringActive(bill) || !bill.recurringStart || !isValidISO(bill.recurringStart)) return [];
  const day = bill.recurringDay ?? parseISO(bill.recurringStart).d;
  const amount = bill.recurringAmountCents ?? bill.totalCents;
  const from = Math.max(1, bill.recurringFrom ? recurringNumberFor(bill.recurringStart, bill.recurringFrom) : 1);
  const out: RecurringDraft[] = [];
  for (let n = from; n < from + 1200; n++) {
    const dueDate = recurringDueDate(bill.recurringStart, day, n);
    if (monthKey(dueDate) > untilMonth) break;
    if (!existingNumbers.has(n)) out.push({ number: n, total: 0, amountCents: amount, dueDate });
  }
  return out;
}

let running: Promise<number> | null = null;

/**
 * Garante que as contas recorrentes ativas tenham os meses gerados até o mês seguinte ao atual.
 * Roda ao abrir o app, no Início e na lista de contas. Chamadas simultâneas compartilham a mesma execução.
 * Retorna quantos meses foram criados.
 */
export function ensureRecurringInstallments(today = todayISO()): Promise<number> {
  if (running) return running;
  running = (async () => {
    const until = recurringHorizonMonth(today);
    let created = 0;
    const bills = (await db.bills.toArray()).filter(isRecurringActive);
    for (const b of bills) {
      created += await db.transaction('rw', db.bills, db.installments, async () => {
        const fresh = await db.bills.get(b.id!);
        if (!fresh || !isRecurringActive(fresh)) return 0;
        const its = await db.installments.where('billId').equals(b.id!).toArray();
        const drafts = missingRecurringMonths(fresh, new Set(its.map((i) => i.number)), until);
        if (!drafts.length) return 0;
        // uuid fixo por conta + mês: dois aparelhos do mesmo grupo geram o MESMO mês, sem duplicar (2.4.0).
        await db.installments.bulkAdd(drafts.map((d) => ({ billId: b.id!, description: fresh.description, ...d, paid: 0 as const, ...(fresh.uuid ? { uuid: `${fresh.uuid}:m${d.number}` } : {}) })));
        await db.bills.update(b.id!, { installmentsCount: its.length + drafts.length });
        return drafts.length;
      });
    }
    return created;
  })().finally(() => { running = null; });
  return running;
}

/**
 * Projeção (sem gravar) dos meses de contas recorrentes ativas que ainda não existem, até `untilMonth`.
 * Usada no gráfico/tabela de 6 meses do Início.
 */
export function projectRecurring(bills: Bill[], installments: Installment[], untilMonth: string): Installment[] {
  const out: Installment[] = [];
  for (const b of bills.filter(isRecurringActive)) {
    const nums = new Set(installments.filter((i) => i.billId === b.id).map((i) => i.number));
    for (const d of missingRecurringMonths(b, nums, untilMonth))
      out.push({ billId: b.id!, description: b.description, ...d, paid: 0 });
  }
  return out;
}

/** Cria uma conta recorrente mensal e já gera os meses até o seguinte ao atual. Retorna o id. */
export async function createRecurringBill(input: {
  description: string; amountCents: number; firstDue: string; category?: string; bankName?: string; boletoLine?: string;
}, today = todayISO()): Promise<number> {
  const description = input.description.trim();
  if (!description) throw new Error('Informe a descrição.');
  if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) throw new Error('Informe o valor mensal.');
  if (!isValidISO(input.firstDue)) throw new Error('Informe a data do vencimento.');
  const billId = await db.bills.add({
    description, totalCents: input.amountCents, installmentsCount: 0,
    category: input.category || undefined, bankName: input.bankName?.trim() || undefined, boletoLine: input.boletoLine?.trim() || undefined,
    recurrence: 'mensal', recurringActive: 1, recurringDay: parseISO(input.firstDue).d, recurringStart: input.firstDue,
    recurringAmountCents: input.amountCents, createdAt: Date.now(),
  });
  await ensureRecurringInstallments(today);
  return billId;
}

/**
 * Edição de conta recorrente: descrição/categoria/banco valem para todos os meses; valor e dia do vencimento
 * valem para os meses EM ABERTO (sem pagamento) a partir do mês atual e para os próximos. Meses pagos não mudam.
 */
export async function saveRecurringEdit(billId: number, fields: {
  description: string; amountCents: number; day: number; category?: string; bankName?: string; boletoLine?: string;
}, today = todayISO()): Promise<void> {
  const description = fields.description.trim();
  if (!description) throw new Error('Informe a descrição.');
  if (!Number.isInteger(fields.amountCents) || fields.amountCents <= 0) throw new Error('Informe o valor mensal.');
  if (!Number.isInteger(fields.day) || fields.day < 1 || fields.day > 31) throw new Error('Escolha o dia do vencimento (1 a 31).');
  const curMonth = monthKey(today);
  await db.transaction('rw', db.bills, db.installments, async () => {
    const bill = await db.bills.get(billId);
    if (!bill || !isRecurring(bill)) throw new Error('Conta recorrente não encontrada.');
    const its = await db.installments.where('billId').equals(billId).toArray();
    for (const it of its) {
      const changes: Partial<Installment> = { description };
      if (!hasPayments(it) && monthKey(it.dueDate) >= curMonth) {
        changes.amountCents = fields.amountCents;
        changes.dueDate = recurringDueDate(bill.recurringStart!, fields.day, it.number);
      }
      await db.installments.update(it.id!, changes);
    }
    await db.bills.update(billId, {
      description, totalCents: fields.amountCents, recurringAmountCents: fields.amountCents, recurringDay: fields.day,
      category: fields.category || undefined, bankName: fields.bankName?.trim() || undefined, boletoLine: fields.boletoLine?.trim() || undefined,
    });
  });
}

/**
 * Desativa a recorrência: não gera mais meses. Os meses já gerados ficam; com `removeFutureUnpaid`, apaga os
 * meses com vencimento DEPOIS de hoje que ainda não têm pagamento. Retorna quantos meses foram apagados.
 */
export async function deactivateRecurrence(billId: number, opts: { removeFutureUnpaid?: boolean } = {}, today = todayISO()): Promise<number> {
  return db.transaction('rw', db.bills, db.installments, async () => {
    const bill = await db.bills.get(billId);
    if (!bill || !isRecurring(bill)) throw new Error('Conta recorrente não encontrada.');
    let removed: Installment[] = [];
    if (opts.removeFutureUnpaid) {
      const its = await db.installments.where('billId').equals(billId).toArray();
      removed = its.filter((i) => i.dueDate > today && !hasPayments(i) && i.paid === 0);
      await db.installments.bulkDelete(removed.map((i) => i.id!));
      await db.bills.update(billId, { installmentsCount: its.length - removed.length });
    }
    await db.bills.update(billId, { recurringActive: 0, recurringEndedAt: today });
    return removed.length;
  });
}

/**
 * Reativa a recorrência a partir de agora: o primeiro mês gerado é o atual (se o vencimento ainda não passou)
 * ou o próximo. Os meses do período desativado não são criados.
 */
export async function reactivateRecurrence(billId: number, today = todayISO()): Promise<void> {
  const bill = await db.bills.get(billId);
  if (!bill || !isRecurring(bill)) throw new Error('Conta recorrente não encontrada.');
  const day = bill.recurringDay ?? parseISO(bill.recurringStart!).d;
  let n = Math.max(1, recurringNumberFor(bill.recurringStart!, today));
  if (recurringDueDate(bill.recurringStart!, day, n) < today) n++;
  await db.bills.update(billId, { recurringActive: 1, recurringEndedAt: undefined, recurringFrom: recurringDueDate(bill.recurringStart!, day, n) });
  await ensureRecurringInstallments(today);
}

/** "Mensal · R$ 1.500,00 por mês (dia 10)" para o cartão da conta. */
export function recurringPlanLabel(bill: Bill): string {
  const day = bill.recurringDay ?? (bill.recurringStart ? parseISO(bill.recurringStart).d : undefined);
  const amount = bill.recurringAmountCents ?? bill.totalCents;
  return `Mensal · ${formatBRL(amount)} por mês${day ? ` (dia ${day})` : ''}${isRecurringActive(bill) ? '' : ' · desativada'}`;
}
