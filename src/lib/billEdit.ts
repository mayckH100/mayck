import { db, type Bill, type Installment } from './db';
import { sumCents, type AmountMode, type InstallmentDraft } from './installments';

/** Rascunho na edição: parcelas já pagas vêm travadas (valor e data não mudam). */
export interface EditDraft extends InstallmentDraft { paid?: boolean }

/** Como a conta foi informada, para preencher a edição: parcelas iguais → "valor da parcela". */
export function planFromInstallments(its: Installment[]): { mode: AmountMode; amountCents: number; count: number; firstDue: string } {
  const sorted = [...its].sort((a, b) => a.number - b.number);
  const count = sorted.length || 1;
  const equal = sorted.every((i) => i.amountCents === sorted[0]?.amountCents);
  const mode: AmountMode = count > 1 && equal ? 'parcela' : 'total';
  return { mode, amountCents: mode === 'parcela' ? sorted[0].amountCents : sumCents(sorted), count, firstDue: sorted[0]?.dueDate ?? '' };
}

/** Junta o plano novo com as parcelas existentes: as pagas mantêm valor e vencimento. */
export function mergeWithPaid(drafts: InstallmentDraft[], existing: Installment[]): EditDraft[] {
  const paidByNumber = new Map(existing.filter((i) => i.paid).map((i) => [i.number, i]));
  const maxPaid = Math.max(0, ...paidByNumber.keys());
  if (maxPaid > drafts.length)
    throw new Error(`A parcela ${maxPaid} já foi paga. Para ter menos parcelas, desfaça a baixa dela primeiro.`);
  return drafts.map((d) => {
    const p = paidByNumber.get(d.number);
    return p ? { ...d, amountCents: p.amountCents, dueDate: p.dueDate, paid: true } : d;
  });
}

/**
 * Salva a edição de uma conta: atualiza os dados e refaz as parcelas em aberto conforme `drafts`.
 * Parcelas pagas (e seus comprovantes) são preservadas; parcelas em aberto que sobrarem são apagadas.
 */
export async function saveBillEdit(
  billId: number,
  fields: Pick<Bill, 'description'> & Partial<Pick<Bill, 'category' | 'bankName' | 'boletoLine'>>,
  drafts: EditDraft[],
): Promise<void> {
  const description = fields.description.trim();
  if (!description) throw new Error('Informe a descrição.');
  if (!drafts.length) throw new Error('A conta precisa de pelo menos 1 parcela.');
  await db.transaction('rw', db.bills, db.installments, async () => {
    const existing = await db.installments.where('billId').equals(billId).toArray();
    const merged = mergeWithPaid(drafts, existing);
    const total = merged.length;
    const byNumber = new Map(existing.map((i) => [i.number, i]));
    for (const d of merged) {
      const cur = byNumber.get(d.number);
      if (cur?.paid) await db.installments.update(cur.id!, { description, total });
      else if (cur) await db.installments.update(cur.id!, { description, total, amountCents: d.amountCents, dueDate: d.dueDate });
      else await db.installments.add({ billId, description, number: d.number, total, amountCents: d.amountCents, dueDate: d.dueDate, paid: 0 });
    }
    const extra = existing.filter((i) => i.number > total);
    if (extra.some((i) => i.paid)) throw new Error('Há parcela paga além do novo número de parcelas.');
    await db.installments.bulkDelete(extra.map((i) => i.id!));
    await db.bills.update(billId, {
      description, totalCents: sumCents(merged), installmentsCount: total,
      category: fields.category || undefined, bankName: fields.bankName?.trim() || undefined, boletoLine: fields.boletoLine?.trim() || undefined,
    });
  });
}

/** Exclui a conta com todas as parcelas e comprovantes. */
export async function deleteBill(billId: number): Promise<void> {
  await db.transaction('rw', db.bills, db.installments, db.receipts, async () => {
    const its = await db.installments.where('billId').equals(billId).toArray();
    await db.receipts.bulkDelete(its.map((i) => i.receiptId).filter((x): x is number => !!x));
    await db.installments.bulkDelete(its.map((i) => i.id!));
    await db.bills.delete(billId);
  });
}
