import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, markRemote, SYNC_TABLES } from '../db';
import { detectReceiptType, isAcceptedReceipt, normalizeReceiptFile, receiptFileName, saveReceiptFile } from '../receipts';
import { addPayment } from '../payments';

/** 2.11.0 — Android manda o arquivo sem extensão e com tipo vazio/"application/octet-stream". */
const bytes = (...b: (number | string)[]) => new Uint8Array(b.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])));
const PDF = bytes('%PDF-1.7\n', 0x25, 0xe2, 'conteudo');
const JPG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 'JFIF');
const PNG = bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0);
const WEBP = bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 ');
const GIF = bytes('GIF89a', 1, 0);
const HEIC = bytes(0, 0, 0, 0x18, 'ftypheic', 0, 0, 0, 0);

beforeEach(async () => {
  await db.open();
  await db.transaction('rw', SYNC_TABLES.map((t) => db.table(t)), async () => { markRemote(); for (const t of SYNC_TABLES) await db.table(t).clear(); });
});

describe('2.11.0 — tipo do comprovante pelos bytes', () => {
  it('reconhece PDF, JPEG, PNG, WEBP, GIF e HEIC em Blob sem type', async () => {
    const casos: [Uint8Array<ArrayBuffer>, string][] = [[PDF, 'application/pdf'], [JPG, 'image/jpeg'], [PNG, 'image/png'], [WEBP, 'image/webp'], [GIF, 'image/gif'], [HEIC, 'image/heic']];
    for (const [b, mime] of casos) expect((await detectReceiptType(new Blob([b])))?.mime).toBe(mime);
  });
  it('octet-stream com nome sem extensão (caso do Android) é aceito e ganha tipo e extensão', async () => {
    const f = new File([PDF], 'conta de internet casa 11/2026', { type: 'application/octet-stream' });
    expect(await isAcceptedReceipt(f)).toBe(true);
    const n = await normalizeReceiptFile(f);
    expect(n.type).toBe('application/pdf');
    expect(n.name).toBe('conta de internet casa 11-2026.pdf');
    const foto = await normalizeReceiptFile(new File([JPG], 'IMG_0001', { type: '' }));
    expect([foto.type, foto.name]).toEqual(['image/jpeg', 'IMG_0001.jpg']);
  });
  it('sem bytes conhecidos: usa o tipo informado e depois a extensão; recusa o resto com mensagem clara', async () => {
    expect((await detectReceiptType(new File(['x'], 'a', { type: 'image/png' })))?.mime).toBe('image/png');
    expect((await detectReceiptType(new File(['x'], 'scan.PDF', { type: '' })))?.mime).toBe('application/pdf');
    await expect(normalizeReceiptFile(new File(['texto qualquer'], 'notas', { type: '' }))).rejects.toThrow(/Não reconheci “notas” como foto ou PDF/);
    await expect(normalizeReceiptFile(new File([], 'vazio.pdf', { type: 'application/pdf' }))).rejects.toThrow(/vazio/);
  });
  it('nome: mantém a extensão certa e troca a errada', () => {
    const pdf = { kind: 'pdf' as const, mime: 'application/pdf', ext: 'pdf' };
    expect(receiptFileName('boleto.pdf', pdf)).toBe('boleto.pdf');
    expect(receiptFileName('boleto.jpg', pdf)).toBe('boleto.jpg.pdf');
    expect(receiptFileName('', pdf)).toBe('comprovante.pdf');
  });
  it('grava com o mime detectado e o pagamento fica com o comprovante', async () => {
    const id = await saveReceiptFile(new File([PDF], 'conta de internet casa 11/2026', { type: '' }));
    expect(await db.receipts.get(id)).toMatchObject({ mime: 'application/pdf', name: 'conta de internet casa 11-2026.pdf' });
    const billId = await db.bills.add({ description: 'Internet', totalCents: 10000, installmentsCount: 1, createdAt: 1 });
    const instId = await db.installments.add({ billId, description: 'Internet', number: 1, total: 1, amountCents: 10000, dueDate: '2026-11-10', paid: 0 });
    const pid = await addPayment(instId, { amountCents: 10000, date: '2026-11-10', file: new File([JPG], 'foto', { type: 'application/octet-stream' }) });
    const p = await db.payments.get(pid);
    expect(p?.receiptId).toBeTypeOf('number');
    expect(await db.receipts.get(p!.receiptId!)).toMatchObject({ mime: 'image/jpeg', name: 'foto.jpg' });
  });
  it('arquivo inválido: o pagamento falha com o erro (nada gravado pela metade)', async () => {
    const billId = await db.bills.add({ description: 'X', totalCents: 500, installmentsCount: 1, createdAt: 1 });
    const instId = await db.installments.add({ billId, description: 'X', number: 1, total: 1, amountCents: 500, dueDate: '2026-11-10', paid: 0 });
    await expect(addPayment(instId, { amountCents: 500, date: '2026-11-10', file: new File(['oi'], 'nota', { type: '' }) })).rejects.toThrow(/foto ou PDF/);
    expect(await db.payments.count()).toBe(0);
    expect(await db.receipts.count()).toBe(0);
  });
});
