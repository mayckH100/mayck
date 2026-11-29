import { db, type Receipt } from './db';

export const MAX_PDF_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_RAW_IMAGE_BYTES = 25 * 1024 * 1024; // antes da compressão
const MAX_DIM = 1600;
const JPEG_QUALITY = 0.72;

export function isAcceptedReceipt(file: File): boolean {
  return file.type.startsWith('image/') || file.type === 'application/pdf';
}

/** Reduz a imagem para no máximo 1600px no maior lado e converte para JPEG. */
export async function compressImage(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, MAX_DIM / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return file;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', JPEG_QUALITY));
  if (!out) return file;
  return out.size < file.size ? out : file;
}

/** Valida, comprime (se imagem) e grava o comprovante. Retorna o id. */
export async function saveReceiptFile(file: File): Promise<number> {
  if (!isAcceptedReceipt(file)) throw new Error('Envie uma foto (imagem) ou um PDF.');
  let blob: Blob = file;
  let mime = file.type;
  let name = file.name || 'comprovante';
  if (file.type === 'application/pdf') {
    if (file.size > MAX_PDF_BYTES) throw new Error('PDF muito grande (máximo 5 MB).');
  } else {
    if (file.size > MAX_RAW_IMAGE_BYTES) throw new Error('Imagem muito grande (máximo 25 MB).');
    blob = await compressImage(file);
    if (blob !== file) {
      mime = 'image/jpeg';
      name = name.replace(/\.[^.]+$/, '') + '.jpg';
    }
  }
  const r: Receipt = { blob, mime, name, size: blob.size, createdAt: Date.now() };
  return db.receipts.add(r);
}

/** Dá baixa na parcela: só funciona com comprovante anexado. */
export async function payInstallment(installmentId: number, file: File | null | undefined): Promise<void> {
  if (!file) throw new Error('Anexe o comprovante para marcar como paga.');
  const receiptId = await saveReceiptFile(file);
  await db.installments.update(installmentId, { paid: 1, paidAt: Date.now(), receiptId });
}

export async function undoPayment(installmentId: number): Promise<void> {
  const it = await db.installments.get(installmentId);
  if (!it) return;
  await db.transaction('rw', db.installments, db.receipts, async () => {
    if (it.receiptId) await db.receipts.delete(it.receiptId);
    await db.installments.update(installmentId, { paid: 0, paidAt: undefined, receiptId: undefined });
  });
}
