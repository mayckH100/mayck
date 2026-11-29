import { findBoletoInText, type BoletoInfo } from './boleto';

/** Extrai o texto de um PDF localmente (pdf.js carregado sob demanda). */
export async function extractPdfText(file: Blob): Promise<string> {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  let text = '';
  const pages = Math.min(doc.numPages, 5);
  for (let p = 1; p <= pages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    text += content.items.map((it: any) => ('str' in it ? it.str : '')).join(' ') + '\n';
  }
  await doc.destroy();
  return text;
}

export async function readBoletoFromPdf(file: Blob): Promise<BoletoInfo | null> {
  const text = await extractPdfText(file);
  return findBoletoInText(text);
}
