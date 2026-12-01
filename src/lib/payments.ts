import { db, type Installment, type Payment } from './db';
import { isValidISO, todayISO } from './dates';
import { formatBRL } from './money';
import { saveReceiptFile } from './receipts';

/**
 * Pagamentos de parcelas (2.2.0): cada parcela pode ter vários pagamentos (total ou parciais), cada um com
 * data e comprovante opcional. Tudo em centavos inteiros. A parcela dá baixa sozinha (paid = 1) quando a soma
 * dos pagamentos chega ao valor dela, e reabre se um pagamento for excluído.
 */

export type InstallmentStatus = 'aberta' | 'parcial' | 'paga';
export type BillStatus = 'aberta' | 'parcial' | 'quitada';

export const paidCentsOf = (it: Pick<Installment, 'paid' | 'paidCents' | 'amountCents'>): number =>
  it.paidCents ?? (it.paid ? it.amountCents : 0);

/** Quanto falta pagar na parcela (nunca negativo). */
export const remainingCents = (it: Pick<Installment, 'paid' | 'paidCents' | 'amountCents'>): number =>
  it.paid ? 0 : Math.max(0, it.amountCents - paidCentsOf(it));

export function installmentStatus(it: Pick<Installment, 'paid' | 'paidCents' | 'amountCents'>): InstallmentStatus {
  if (it.paid || paidCentsOf(it) >= it.amountCents) return 'paga';
  return paidCentsOf(it) > 0 ? 'parcial' : 'aberta';
}

/** Parcela com algum pagamento lançado (fica travada na edição da conta). */
export const hasPayments = (it: Pick<Installment, 'paid' | 'paidCents' | 'amountCents'>) => paidCentsOf(it) > 0;

export function billStatus(its: Installment[]): BillStatus {
  if (its.length > 0 && its.every((i) => installmentStatus(i) === 'paga')) return 'quitada';
  return its.some((i) => paidCentsOf(i) > 0) ? 'parcial' : 'aberta';
}

/** Total da conta, total pago e restante (centavos). */
export function billTotals(its: Installment[]) {
  const total = its.reduce((s, i) => s + i.amountCents, 0);
  const pago = its.reduce((s, i) => s + Math.min(i.amountCents, paidCentsOf(i)), 0);
  return { total, pago, restante: its.reduce((s, i) => s + remainingCents(i), 0) };
}

/** "12x de R$ 1.500,00 = R$ 18.000,00" (parcelas iguais) ou "3 parcelas = R$ …"; parcela única: o valor. */
export function planLabel(its: Pick<Installment, 'amountCents' | 'number'>[]): string {
  const sorted = [...its].sort((a, b) => a.number - b.number);
  const total = sorted.reduce((s, i) => s + i.amountCents, 0);
  if (sorted.length <= 1) return `Parcela única de ${formatBRL(total)}`;
  const equal = sorted.every((i) => i.amountCents === sorted[0].amountCents);
  return equal ? `${sorted.length}x de ${formatBRL(sorted[0].amountCents)} = ${formatBRL(total)}` : `${sorted.length} parcelas = ${formatBRL(total)}`;
}

export async function paymentsOf(installmentId: number): Promise<Payment[]> {
  const list = await db.payments.where('installmentId').equals(installmentId).toArray();
  return list.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
}

/** Recalcula soma e status da parcela a partir dos pagamentos (usar dentro de uma transação com installments + payments). */
async function recompute(installmentId: number): Promise<void> {
  const it = await db.installments.get(installmentId);
  if (!it) return;
  const pays = await db.payments.where('installmentId').equals(installmentId).toArray();
  const sum = pays.reduce((s, p) => s + p.amountCents, 0);
  const paid = sum >= it.amountCents && sum > 0 ? 1 : 0;
  const last = pays.reduce((m, p) => Math.max(m, p.createdAt), 0);
  await db.installments.update(installmentId, { paidCents: sum, paid, paidAt: paid ? last || Date.now() : undefined });
}

export interface PaymentInput {
  amountCents: number;
  /** AAAA-MM-DD; padrão: hoje em America/Sao_Paulo. */
  date?: string;
  file?: File | null;
}

function validate(it: Installment | undefined, amountCents: number, date: string) {
  if (!it) throw new Error('Parcela não encontrada.');
  if (remainingCents(it) <= 0) throw new Error('Esta parcela já está paga.');
  if (!Number.isInteger(amountCents) || amountCents <= 0) throw new Error('Informe um valor maior que zero.');
  if (!isValidISO(date)) throw new Error('Informe a data do pagamento.');
  const rest = remainingCents(it);
  if (amountCents > rest) throw new Error(`O valor passa do que falta pagar (${formatBRL(rest)}).`);
}

/** Lança um pagamento (parcial ou total). Recusa valor 0, negativo ou maior que o restante. Retorna o id do pagamento. */
export async function addPayment(installmentId: number, input: PaymentInput): Promise<number> {
  const date = input.date || todayISO();
  validate(await db.installments.get(installmentId), input.amountCents, date);
  // O comprovante é gravado antes (a compressão da imagem não roda dentro da transação do IndexedDB).
  const receiptId = input.file ? await saveReceiptFile(input.file) : undefined;
  try {
    return await db.transaction('rw', db.installments, db.payments, async () => {
      const it = await db.installments.get(installmentId);
      validate(it, input.amountCents, date);
      const p: Payment = { installmentId, billId: it!.billId, amountCents: input.amountCents, date, createdAt: Date.now() };
      if (receiptId != null) p.receiptId = receiptId;
      const id = await db.payments.add(p);
      await recompute(installmentId);
      return id;
    });
  } catch (e) {
    if (receiptId != null) await db.receipts.delete(receiptId);
    throw e;
  }
}

/** "Pagar": quita o que falta da parcela. */
export async function payRemaining(installmentId: number, input: Omit<PaymentInput, 'amountCents'> = {}): Promise<number> {
  const it = await db.installments.get(installmentId);
  if (!it) throw new Error('Parcela não encontrada.');
  return addPayment(installmentId, { ...input, amountCents: remainingCents(it) });
}

/** "Voltar para em aberto": apaga todos os pagamentos da parcela (e os comprovantes deles). Retorna quantos foram apagados. */
export async function reopenInstallment(installmentId: number): Promise<number> {
  return db.transaction('rw', db.installments, db.payments, db.receipts, async () => {
    const pays = await db.payments.where('installmentId').equals(installmentId).toArray();
    for (const p of pays) if (p.receiptId != null) await db.receipts.delete(p.receiptId);
    await db.payments.bulkDelete(pays.map((p) => p.id!));
    const it = await db.installments.get(installmentId);
    if (it?.receiptId != null) await db.receipts.delete(it.receiptId);
    await db.installments.update(installmentId, { paidCents: 0, paid: 0, paidAt: undefined, receiptId: undefined });
    return pays.length;
  });
}

/** Exclui um pagamento lançado errado (e o comprovante dele) e recalcula o status da parcela. */
export async function deletePayment(paymentId: number): Promise<void> {
  await db.transaction('rw', db.installments, db.payments, db.receipts, async () => {
    const p = await db.payments.get(paymentId);
    if (!p) return;
    if (p.receiptId != null) await db.receipts.delete(p.receiptId);
    await db.payments.delete(paymentId);
    await recompute(p.installmentId);
  });
}
