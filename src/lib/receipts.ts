import { db, type Receipt } from './db';

export const MAX_PDF_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_RAW_IMAGE_BYTES = 25 * 1024 * 1024; // antes da compressão
const MAX_DIM = 1600;
const JPEG_QUALITY = 0.72;

export interface ReceiptType { kind: 'pdf' | 'image'; mime: string; ext: string }

const T = (kind: 'pdf' | 'image', mime: string, ext: string): ReceiptType => ({ kind, mime, ext });
const PDF = T('pdf', 'application/pdf', 'pdf');
const ascii = (b: Uint8Array, from: number, len: number) => String.fromCharCode(...b.subarray(from, from + len));

/** 2.11.0 — tipo pelos primeiros bytes ("assinatura" do arquivo). `null` se não reconhecer. */
export function sniffReceiptType(b: Uint8Array): ReceiptType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return T('image', 'image/jpeg', 'jpg');
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return T('image', 'image/png', 'png');
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return T('image', 'image/webp', 'webp');
  if (b.length >= 6 && /^GIF8[79]a$/.test(ascii(b, 0, 6))) return T('image', 'image/gif', 'gif');
  if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp') {
    const brand = ascii(b, 8, 4);
    if (/^(avif|avis)$/.test(brand)) return T('image', 'image/avif', 'avif');
    if (/^(heic|heix|hevc|hevx|heim|heis|hevm|hevs)$/.test(brand)) return T('image', 'image/heic', 'heic');
    if (/^(mif1|msf1|heif)$/.test(brand)) return T('image', 'image/heif', 'heif');
  }
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return T('image', 'image/bmp', 'bmp');
  // "%PDF" no começo (alguns geradores põem lixo antes: o leitor de PDF aceita até 1 KB).
  const head = ascii(b, 0, Math.min(b.length, 1024));
  if (head.includes('%PDF-')) return PDF;
  return null;
}

const BY_EXT: Record<string, ReceiptType> = {
  pdf: PDF, jpg: T('image', 'image/jpeg', 'jpg'), jpeg: T('image', 'image/jpeg', 'jpg'), jfif: T('image', 'image/jpeg', 'jpg'),
  png: T('image', 'image/png', 'png'), webp: T('image', 'image/webp', 'webp'), gif: T('image', 'image/gif', 'gif'),
  heic: T('image', 'image/heic', 'heic'), heif: T('image', 'image/heif', 'heif'), avif: T('image', 'image/avif', 'avif'), bmp: T('image', 'image/bmp', 'bmp'),
};

/**
 * Tipo do comprovante: 1º pelos bytes; depois pelo tipo informado pelo aparelho (se for imagem/PDF); por último pela
 * extensão do nome. No Android o arquivo pode vir sem extensão e com tipo vazio ou "application/octet-stream".
 */
export async function detectReceiptType(file: Blob & { name?: string }): Promise<ReceiptType | null> {
  let bytes = new Uint8Array();
  try { bytes = new Uint8Array(await file.slice(0, 1024).arrayBuffer()); } catch { /* sem leitura: segue pelo tipo/nome */ }
  const byBytes = sniffReceiptType(bytes);
  if (byBytes) return byBytes;
  const declared = (file.type || '').toLowerCase();
  if (declared === 'application/pdf' || declared === 'application/x-pdf') return PDF;
  if (declared.startsWith('image/') && !declared.includes('svg')) {
    const ext = declared.slice(6).replace('jpeg', 'jpg').replace(/[^a-z0-9]/g, '') || 'jpg';
    return T('image', declared, ext);
  }
  const ext = /\.([a-z0-9]{2,5})$/i.exec(file.name || '')?.[1]?.toLowerCase();
  return ext ? BY_EXT[ext] ?? null : null;
}

export async function isAcceptedReceipt(file: Blob & { name?: string }): Promise<boolean> {
  return (await detectReceiptType(file)) != null;
}

/** Nome seguro para salvar/baixar: sem "/" e com a extensão certa (ex.: "conta de internet casa 11-2026.pdf"). */
export function receiptFileName(name: string | undefined, t: ReceiptType): string {
  let n = (name || '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() || 'comprovante';
  const cur = /\.([a-z0-9]{2,5})$/i.exec(n)?.[1]?.toLowerCase();
  if (!cur || BY_EXT[cur]?.mime !== t.mime) n += `.${t.ext}`;
  return n.slice(0, 120);
}

/**
 * Valida o arquivo escolhido e devolve um File com o tipo certo e o nome com extensão. Erro claro se não for
 * imagem/PDF ou se passar do tamanho. Usado ao escolher (mostra o erro na hora) e ao gravar.
 */
export async function normalizeReceiptFile(file: File): Promise<File> {
  const t = await detectReceiptType(file);
  if (!t) throw new Error(`Não reconheci “${file.name || 'arquivo'}” como foto ou PDF. Escolha uma foto (JPG, PNG, HEIC) ou um PDF.`);
  if (t.kind === 'pdf' && file.size > MAX_PDF_BYTES) throw new Error('PDF muito grande (máximo 5 MB).');
  if (t.kind === 'image' && file.size > MAX_RAW_IMAGE_BYTES) throw new Error('Imagem muito grande (máximo 25 MB).');
  if (!file.size) throw new Error('O arquivo escolhido está vazio.');
  const name = receiptFileName(file.name, t);
  if (file.type === t.mime && file.name === name) return file;
  return new File([file], name, { type: t.mime, lastModified: file.lastModified });
}

/** Reduz a imagem para no máximo 1600px no maior lado e converte para JPEG. */
export async function compressImage(file: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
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

/** Valida (pelos bytes, tipo ou extensão), comprime (se imagem) e grava o comprovante. Retorna o id. */
export async function saveReceiptFile(file: File): Promise<number> {
  const f = await normalizeReceiptFile(file);
  let blob: Blob = f;
  let mime = f.type;
  let name = f.name;
  if (mime !== 'application/pdf') {
    blob = await compressImage(f);
    if (blob !== f) {
      mime = 'image/jpeg';
      name = name.replace(/\.[^.]+$/, '') + '.jpg';
    }
  }
  const r: Receipt = { blob, mime, name, size: blob.size, createdAt: Date.now() };
  return db.receipts.add(r);
}
