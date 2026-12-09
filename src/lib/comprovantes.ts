import { db, type Bill, type PaymentMethod, type Receipt } from './db';
import { detectReceiptType } from './receipts';
import { ApiError, get, post } from './api';

/**
 * 2.7.0 — Comprovantes enviados pelo WhatsApp. O servidor só guarda a caixa de entrada; a despesa é criada AQUI
 * (dados no aparelho; se a conta está em um grupo compartilhado, a sincronização 2.4.0 leva para os outros celulares).
 * Cada item confirmado vira: conta de parcela única já paga (data e forma de pagamento do comprovante), com o
 * comprovante anexado ao pagamento e a origem "Comprovante via WhatsApp". Depois o app avisa o servidor (importado).
 */
export interface InboxItem {
  id: string; status: 'confirmado' | 'aguardando_confirmacao'; origem: 'whatsapp';
  descricao: string; estabelecimento: string | null; valorCents: number | null; data: string | null;
  categoria: string | null; pagamento: PaymentMethod | null; pagamentoLabel: string | null;
  duvidas: string[]; temArquivo: boolean; arquivoMime: string | null; createdAt: string; expiresAt: string | null;
}
export interface Inbox { confirmados: InboxItem[]; aguardando: InboxItem[] }

export const fetchInbox = () => get<Inbox>('/comprovantes');

/** Baixa o arquivo do comprovante (null se não houver mais). */
export type FileFetcher = (id: string) => Promise<Blob | null>;
const defaultFetcher: FileFetcher = async (id) => {
  try {
    const r = await fetch(`/api/comprovantes/${encodeURIComponent(id)}/arquivo`, { credentials: 'same-origin', cache: 'no-store' });
    return r.ok ? await r.blob() : null;
  } catch { return null; }
};

/** Cria a despesa local de um item confirmado. Idempotente pelo importId. Devolve o id da conta. */
export async function createExpenseFromItem(it: InboxItem, file: Blob | null): Promise<number> {
  const existing = await db.bills.where('importId').equals(it.id).first();
  if (existing) return existing.id!;
  if (!it.valorCents || !it.data) throw new Error('Comprovante sem valor ou data.');
  const now = Date.now();
  // 2.11.0: tipo pelos bytes (fora da transação do IndexedDB), com o tipo informado como reserva.
  const tipo = file ? await detectReceiptType(file) : null;
  return db.transaction('rw', [db.bills, db.installments, db.payments, db.receipts], async () => {
    let receiptId: number | undefined;
    if (file) {
      const mime = tipo?.mime ?? (file.type || it.arquivoMime || 'image/jpeg');
      const ext = tipo?.ext ?? (mime.includes('pdf') ? 'pdf' : 'jpg');
      const r: Receipt = { blob: file, mime, name: `comprovante-whatsapp-${it.data}.${ext}`, size: file.size, createdAt: now };
      receiptId = await db.receipts.add(r);
    }
    const bill: Bill = {
      description: it.descricao.slice(0, 120), totalCents: it.valorCents!, installmentsCount: 1,
      ...(it.categoria ? { category: it.categoria } : {}),
      ...(it.pagamento ? { paymentMethod: it.pagamento } : {}),
      ...(it.estabelecimento ? { merchant: it.estabelecimento } : {}),
      origin: 'whatsapp', importId: it.id, createdAt: now,
    };
    const billId = await db.bills.add(bill);
    const installmentId = await db.installments.add({
      billId, description: bill.description, number: 1, total: 1, amountCents: it.valorCents!, dueDate: it.data!,
      paid: 1, paidCents: it.valorCents!, paidAt: now,
    });
    await db.payments.add({ installmentId, billId, amountCents: it.valorCents!, date: it.data!, ...(receiptId != null ? { receiptId } : {}), createdAt: now });
    return billId;
  });
}

let running: Promise<number> | null = null;
/**
 * Importa os confirmados: cria cada despesa e avisa o servidor. Devolve quantas chegaram agora.
 * Uma rodada por vez; falha em um item não impede os outros (tenta de novo na próxima abertura).
 */
export function importConfirmed(fetchFile: FileFetcher = defaultFetcher): Promise<number> {
  if (running) return running;
  running = (async () => {
    let n = 0;
    const inbox = await fetchInbox();
    for (const it of inbox.confirmados) {
      try {
        const already = await db.bills.where('importId').equals(it.id).first();
        if (!already) {
          const file = it.temArquivo ? await fetchFile(it.id) : null;
          await createExpenseFromItem(it, file);
          n++;
        }
        await post(`/comprovantes/${it.id}/importado`);
      } catch (e) {
        if (e instanceof ApiError && e.offline) break;
      }
    }
    lastPending = inbox.aguardando;
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('kofre:comprovantes', { detail: inbox.aguardando }));
    return n;
  })().finally(() => { running = null; });
  return running;
}

let lastPending: InboxItem[] = [];
export const pendingItems = () => lastPending;

export const arrivedMessage = (n: number) => (n === 1 ? '1 despesa chegou pelo WhatsApp' : `${n} despesas chegaram pelo WhatsApp`);
