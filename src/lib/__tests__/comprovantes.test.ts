import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
let inbox: any = { confirmados: [], aguardando: [] };
vi.mock('../api', () => ({
  ApiError: class extends Error { status = 0; get offline() { return this.status === 0; } },
  get: vi.fn(async (url: string) => { calls.push(`GET ${url}`); return inbox; }),
  post: vi.fn(async (url: string) => { calls.push(`POST ${url}`); return { ok: true }; }),
}));

import { db, markRemote, SYNC_TABLES } from '../db';
import { arrivedMessage, createExpenseFromItem, importConfirmed, pendingItems, type InboxItem } from '../comprovantes';
import { CATEGORIES } from '../categories';

const item = (over: Partial<InboxItem> = {}): InboxItem => ({
  id: 'srv-1', status: 'confirmado', origem: 'whatsapp', descricao: 'Restaurante', estabelecimento: 'Cantina da Nona', valorCents: 8590,
  data: '2026-12-01', categoria: 'Alimentação', pagamento: 'credito', pagamentoLabel: 'Cartão de crédito', duvidas: [], temArquivo: true,
  arquivoMime: 'image/jpeg', createdAt: '2026-12-01T12:00:00Z', expiresAt: null, ...over,
});

beforeEach(async () => {
  await db.open();
  await db.transaction('rw', SYNC_TABLES.map((t) => db.table(t)), async () => { markRemote(); for (const t of SYNC_TABLES) await db.table(t).clear(); });
  calls.length = 0;
  inbox = { confirmados: [], aguardando: [] };
});

describe('2.7.0 — despesas que chegam pelo WhatsApp', () => {
  it('importa: conta paga de parcela única, comprovante anexado, forma de pagamento e origem; avisa o servidor', async () => {
    inbox = { confirmados: [item(), item({ id: 'srv-2', valorCents: 1250, descricao: 'Farmácia', categoria: 'Saúde', pagamento: 'pix', temArquivo: false })], aguardando: [item({ id: 'srv-3', status: 'aguardando_confirmacao', duvidas: ['pagamento'] })] };
    const fetchFile = vi.fn(async () => new Blob(['jpeg'], { type: 'image/jpeg' }));
    expect(await importConfirmed(fetchFile)).toBe(2);
    expect(fetchFile).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['GET /comprovantes', 'POST /comprovantes/srv-1/importado', 'POST /comprovantes/srv-2/importado']);
    const bills = await db.bills.orderBy('createdAt').toArray();
    expect(bills).toHaveLength(2);
    const b = bills.find((x) => x.importId === 'srv-1')!;
    expect(b).toMatchObject({ description: 'Restaurante', totalCents: 8590, installmentsCount: 1, category: 'Alimentação', paymentMethod: 'credito', origin: 'whatsapp', merchant: 'Cantina da Nona', dirty: 1 });
    expect(b.uuid).toBeTruthy(); // entra no compartilhamento como qualquer conta
    const its = await db.installments.where('billId').equals(b.id!).toArray();
    expect(its).toHaveLength(1);
    expect(its[0]).toMatchObject({ number: 1, total: 1, amountCents: 8590, dueDate: '2026-12-01', paid: 1, paidCents: 8590 });
    const pays = await db.payments.where('billId').equals(b.id!).toArray();
    expect(pays).toHaveLength(1);
    expect(pays[0]).toMatchObject({ amountCents: 8590, date: '2026-12-01' });
    const rec = await db.receipts.get(pays[0].receiptId!);
    expect(rec).toMatchObject({ mime: 'image/jpeg', name: 'comprovante-whatsapp-2026-12-01.jpg' });
    const b2 = bills.find((x) => x.importId === 'srv-2')!;
    expect((await db.payments.where('billId').equals(b2.id!).first())!.receiptId).toBeUndefined();
    expect(pendingItems().map((x) => x.id)).toEqual(['srv-3']);
    expect(arrivedMessage(2)).toBe('2 despesas chegaram pelo WhatsApp');
    expect(arrivedMessage(1)).toBe('1 despesa chegou pelo WhatsApp');
  });

  it('não importa duas vezes (mesmo item de novo, ex.: o ack falhou antes)', async () => {
    await createExpenseFromItem(item(), null);
    inbox = { confirmados: [item()], aguardando: [] };
    expect(await importConfirmed(async () => null)).toBe(0);
    expect(await db.bills.count()).toBe(1);
    expect(calls).toContain('POST /comprovantes/srv-1/importado');
  });

  it('categoria Alimentação existe no app', () => {
    expect(CATEGORIES).toContain('Alimentação');
  });
});
