import { db } from './db';

export const BACKUP_APP = 'minha-caixa-kofre';
export const BACKUP_VERSION = 1;

export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

export function base64ToBlob(b64: string, mime: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export async function exportBackup(): Promise<string> {
  const receipts = await db.receipts.toArray();
  const data = {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    incomeTypes: await db.incomeTypes.toArray(),
    incomes: await db.incomes.toArray(),
    incomeReceipts: await db.incomeReceipts.toArray(),
    bills: await db.bills.toArray(),
    installments: await db.installments.toArray(),
    settings: await db.settings.toArray(),
    receipts: await Promise.all(
      receipts.map(async (r) => ({
        id: r.id, mime: r.mime, name: r.name, size: r.size, createdAt: r.createdAt,
        data: await blobToBase64(r.blob),
      })),
    ),
  };
  return JSON.stringify(data);
}

/** Substitui TODOS os dados locais pelos do backup. */
export async function importBackup(json: string): Promise<{ bills: number; incomes: number; receipts: number }> {
  let data: any;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('Arquivo inválido: não é um JSON.');
  }
  if (data?.app !== BACKUP_APP) throw new Error('Este arquivo não é um backup do Minha Caixa Kofre.');
  if (data.version > BACKUP_VERSION) throw new Error('Backup de uma versão mais nova do app. Atualize o app.');
  const tables = [db.incomeTypes, db.incomes, db.incomeReceipts, db.bills, db.installments, db.receipts, db.settings];
  await db.transaction('rw', tables, async () => {
    await Promise.all(tables.map((t) => t.clear()));
    await db.incomeTypes.bulkAdd(data.incomeTypes ?? []);
    await db.incomes.bulkAdd(data.incomes ?? []);
    await db.incomeReceipts.bulkAdd(data.incomeReceipts ?? []);
    await db.bills.bulkAdd(data.bills ?? []);
    await db.installments.bulkAdd(data.installments ?? []);
    await db.settings.bulkAdd(data.settings ?? []);
    await db.receipts.bulkAdd(
      (data.receipts ?? []).map((r: any) => ({
        id: r.id, mime: r.mime, name: r.name, size: r.size, createdAt: r.createdAt,
        blob: base64ToBlob(r.data, r.mime),
      })),
    );
  });
  return { bills: data.bills?.length ?? 0, incomes: data.incomes?.length ?? 0, receipts: data.receipts?.length ?? 0 };
}
