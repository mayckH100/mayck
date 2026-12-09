import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { builtinTypeUuid, db, KofreDB, markRemote, SYNC_TABLES } from '../db';
import { applyRemote, collectChanges, fromShared, joinGroup, pullChanges, pushChanges, type SharedRecord } from '../shared';
import { addPayment } from '../payments';
import { createRecurringBill } from '../recurring';
import { generateFromInstallment } from '../installments';
import { deleteBill } from '../billEdit';

/** Servidor de mentira: guarda o último de cada uuid (última gravação vence, como o real). */
function fakeServer() {
  const rows = new Map<string, SharedRecord>();
  return {
    rows,
    send: async (changes: any[]) => {
      for (const c of changes) {
        const k = `${c.table}:${c.uuid}`;
        const cur = rows.get(k);
        if (cur && cur.updatedAt >= c.updatedAt) continue;
        rows.set(k, { table: c.table, uuid: c.uuid, updatedAt: c.updatedAt, deleted: !!c.deleted, data: c.deleted ? null : JSON.parse(JSON.stringify(c.data)) });
      }
    },
    fetch: async () => ({ records: [...rows.values()], next: null, cursor: new Date().toISOString() }),
  };
}

async function wipeDevice() {
  await db.transaction('rw', [...SYNC_TABLES.map((t) => db.table(t)), db.settings], async () => {
    markRemote();
    for (const t of SYNC_TABLES) await db.table(t).clear();
    await db.settings.clear();
  });
  await db.incomeTypes.bulkAdd(['Salário', 'Renda extra', 'Benefício', 'Outro'].map((name) => ({ name, builtin: true, uuid: builtinTypeUuid(name) })));
}

beforeEach(async () => { await db.open(); await wipeDevice(); });

describe('uuid e marcação de mudanças (IndexedDB v4)', () => {
  it('migração da v3: linhas antigas ganham uuid e ficam a enviar; tipos padrão com uuid fixo', async () => {
    const name = 'kofre-migracao-v3';
    const old = new Dexie(name);
    old.version(3).stores({
      incomeTypes: '++id, name', incomes: '++id, typeId, recurrence, startDate', incomeReceipts: '++id, incomeId, occurrenceDate, [incomeId+occurrenceDate]',
      bills: '++id, createdAt, recurrence', installments: '++id, billId, dueDate, paid', receipts: '++id', settings: 'key', payments: '++id, installmentId, billId, date',
    });
    await old.open();
    await old.table('incomeTypes').bulkAdd([{ name: 'Salário', builtin: true }, { name: 'Freela' }]);
    const billId = await old.table('bills').add({ description: 'TV', totalCents: 100, installmentsCount: 1, createdAt: 1 });
    await old.table('installments').add({ billId, description: 'TV', number: 1, total: 1, amountCents: 100, dueDate: '2026-12-10', paid: 0, paidCents: 0 });
    old.close();
    const v4 = new KofreDB(name);
    await v4.open();
    expect(v4.verno).toBeGreaterThanOrEqual(4);
    const types = await v4.incomeTypes.toArray();
    expect(types.find((t) => t.name === 'Salário')!.uuid).toBe('builtin-salario');
    expect(types.find((t) => t.name === 'Freela')!.uuid).toMatch(/^[0-9a-f-]{36}$/);
    const [bill] = await v4.bills.toArray();
    const [inst] = await v4.installments.toArray();
    expect(bill).toMatchObject({ description: 'TV', dirty: 1 });
    expect(bill.uuid).toBeTruthy();
    expect(inst.uuid).toBeTruthy();
    expect(inst.uuid).not.toBe(bill.uuid);
    expect(await v4.installments.where('dirty').equals(1).count()).toBe(1);
    v4.close();
  });

  it('mudança local marca dirty; dado vindo de outro aparelho não', async () => {
    const id = await db.bills.add({ description: 'Luz', totalCents: 100, installmentsCount: 1, createdAt: 1 });
    expect(await db.bills.get(id)).toMatchObject({ dirty: 1 });
    await db.transaction('rw', db.bills, async () => { markRemote(); await db.bills.update(id, { dirty: 0, description: 'Luz (remoto)' }); });
    expect(await db.bills.get(id)).toMatchObject({ dirty: 0, description: 'Luz (remoto)' });
    await db.bills.update(id, { description: 'Luz casa' });
    expect(await db.bills.get(id)).toMatchObject({ dirty: 1 });
  });

  it('tipos de renda padrão têm o mesmo uuid em qualquer aparelho', () => {
    expect(builtinTypeUuid('Renda extra')).toBe('builtin-renda-extra');
    expect(builtinTypeUuid('Benefício')).toBe('builtin-beneficio');
  });
});

describe('compartilhamento: envio, busca e mescla entre aparelhos', () => {
  it('outro aparelho recebe contas, parcelas, pagamentos, comprovante e rendas com as referências refeitas', async () => {
    const server = fakeServer();
    // Aparelho A
    const freela = await db.incomeTypes.add({ name: 'Freela' });
    const incomeId = await db.incomes.add({ description: 'Projeto', typeId: freela, amountCents: 50000, recurrence: 'unica', startDate: '2026-12-05', createdAt: 1 });
    await db.incomeReceipts.add({ incomeId, occurrenceDate: '2026-12-05', receivedAt: 1 });
    const billId = await db.bills.add({ description: 'Geladeira', totalCents: 30000, installmentsCount: 3, createdAt: 1 });
    await db.installments.bulkAdd(generateFromInstallment(10000, 3, '2026-12-10').map((d) => ({ billId, description: 'Geladeira', ...d, paid: 0 as const })));
    const first = (await db.installments.where('billId').equals(billId).toArray()).sort((a, b) => a.number - b.number)[0];
    const file = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31])], 'pix.pdf', { type: 'application/pdf' }); // "%PDF-1" (2.11.0: o tipo vem dos bytes)
    await addPayment(first.id!, { amountCents: 4000, date: '2026-12-02', file });
    await joinGroup('grupo-1', 'juntar');
    // 1 tipo (os padrão não sobem) + renda + recebimento + comprovante + conta + 3 parcelas + pagamento
    expect((await collectChanges()).map((c) => c.table)).toEqual(['incomeTypes', 'incomes', 'incomeReceipts', 'receipts', 'bills', 'installments', 'installments', 'installments', 'payments']);
    const sent = await pushChanges(server.send);
    expect(sent).toBe(9);
    expect(await collectChanges()).toEqual([]); // nada mais a enviar
    const billUuid = (await db.bills.get(billId))!.uuid!;

    // Aparelho B (vazio, ids diferentes)
    await wipeDevice();
    await db.bills.add({ description: 'só para deslocar os ids', totalCents: 1, installmentsCount: 1, createdAt: 1 });
    await db.bills.clear();
    await joinGroup('grupo-1', 'juntar');
    const n = await pullChanges(server.fetch);
    expect(n).toBe(9);
    const bill = await db.bills.where('uuid').equals(billUuid).first();
    expect(bill).toMatchObject({ description: 'Geladeira', dirty: 0 });
    expect(bill!.id).not.toBe(billId);
    const its = (await db.installments.where('billId').equals(bill!.id!).toArray()).sort((a, b) => a.number - b.number);
    expect(its.map((i) => [i.number, i.paidCents ?? 0])).toEqual([[1, 4000], [2, 0], [3, 0]]);
    const [pay] = await db.payments.toArray();
    expect(pay).toMatchObject({ installmentId: its[0].id, billId: bill!.id, amountCents: 4000 });
    const rec = await db.receipts.get(pay.receiptId!);
    expect(rec?.mime).toBe('application/pdf');
    expect(rec?.size).toBe(6);
    expect(new Uint8Array(await rec!.blob.arrayBuffer())[0]).toBe(0x25);
    const inc = (await db.incomes.toArray())[0];
    expect((await db.incomeTypes.get(inc.typeId))!.name).toBe('Freela');
    expect((await db.incomeReceipts.toArray())[0].incomeId).toBe(inc.id);
    expect(await collectChanges()).toEqual([]); // o que veio de fora não volta

    // B paga a 2ª parcela; A recebe e a parcela fica Paga lá
    await addPayment(its[1].id!, { amountCents: 10000 });
    await pushChanges(server.send);
    expect([...server.rows.values()].filter((r) => r.table === 'payments')).toHaveLength(2);

    // B exclui a conta inteira: lápides para conta, parcelas, pagamentos e comprovante
    await deleteBill(bill!.id!);
    const changes = await collectChanges();
    expect(changes.every((c) => c.deleted)).toBe(true);
    expect(changes.map((c) => c.table).sort()).toEqual(['bills', 'installments', 'installments', 'installments', 'payments', 'payments', 'receipts']);
    await pushChanges(server.send);
    expect([...server.rows.values()].filter((r) => ['bills', 'installments', 'payments'].includes(r.table)).every((r) => r.deleted)).toBe(true);
  });

  it('última gravação vence; mudança local mais nova não é sobrescrita; referência que falta fica pendente', async () => {
    await joinGroup('g', 'juntar');
    const id = await db.bills.add({ description: 'Aluguel', totalCents: 100, installmentsCount: 1, createdAt: 1 });
    const b = (await db.bills.get(id))!;
    // remoto mais antigo que a edição local: ignorado
    await applyRemote([{ table: 'bills', uuid: b.uuid!, updatedAt: b.updatedAt! - 1000, deleted: false, data: { description: 'Velho', totalCents: 1, installmentsCount: 1, createdAt: 1 } }]);
    expect((await db.bills.get(id))!.description).toBe('Aluguel');
    // remoto mais novo: vence
    await applyRemote([{ table: 'bills', uuid: b.uuid!, updatedAt: b.updatedAt! + 1000, deleted: false, data: { description: 'Aluguel novo', totalCents: 1, installmentsCount: 1, createdAt: 1 } }]);
    expect(await db.bills.get(id)).toMatchObject({ description: 'Aluguel novo', dirty: 0, id });
    // parcela cuja conta ainda não chegou: pendente; chega a conta depois → aplica
    const inst = { table: 'installments' as const, uuid: 'inst-1111-aaaa', updatedAt: 5, deleted: false, data: { billUuid: 'bill-9999-zzzz', description: 'X', number: 1, total: 1, amountCents: 10, dueDate: '2026-12-01', paid: 0, paidCents: 0 } };
    await applyRemote([inst]);
    expect(await db.installments.where('uuid').equals('inst-1111-aaaa').count()).toBe(0);
    await applyRemote([{ table: 'bills', uuid: 'bill-9999-zzzz', updatedAt: 5, deleted: false, data: { description: 'X', totalCents: 10, installmentsCount: 1, createdAt: 1 } }]);
    const got = await db.installments.where('uuid').equals('inst-1111-aaaa').first();
    expect(got?.billId).toBe((await db.bills.where('uuid').equals('bill-9999-zzzz').first())!.id);
    // lápide remota apaga aqui
    await applyRemote([{ table: 'installments', uuid: 'inst-1111-aaaa', updatedAt: 6, deleted: true, data: null }]);
    expect(await db.installments.where('uuid').equals('inst-1111-aaaa').count()).toBe(0);
  });

  it('comprovante grande fica só no aparelho de quem lançou', async () => {
    const big = { mime: 'application/pdf', name: 'grande.pdf', size: 3_000_000, createdAt: 1, localOnly: true };
    const row = fromShared('receipts', big, () => undefined) as Record<string, unknown>;
    expect(row.localOnly).toBe(true);
    expect((row.blob as Blob).size).toBe(0);
  });

  it('substituir: apaga os dados deste aparelho antes de receber os do grupo', async () => {
    await db.bills.add({ description: 'Minha conta antiga', totalCents: 1, installmentsCount: 1, createdAt: 1 });
    await db.incomeTypes.add({ name: 'Bico' });
    await joinGroup('g2', 'substituir');
    expect(await db.bills.count()).toBe(0);
    expect((await db.incomeTypes.toArray()).map((t) => t.name).sort()).toEqual(['Benefício', 'Outro', 'Renda extra', 'Salário']);
    expect(await collectChanges()).toEqual([]);
  });

  it('conta mensal: o mesmo mês gerado em dois aparelhos tem o mesmo uuid (não duplica)', async () => {
    const id = await createRecurringBill({ description: 'Aluguel', amountCents: 1000, firstDue: '2026-12-10' }, '2026-12-02');
    const bill = (await db.bills.get(id))!;
    const its = await db.installments.where('billId').equals(id).toArray();
    expect(its.map((i) => i.uuid).sort()).toEqual([`${bill.uuid}:m1`, `${bill.uuid}:m2`]);
  });
});
