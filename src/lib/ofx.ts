import { db, type Bill, type PaymentMethod } from './db';

/**
 * 2.9.0 — Importar extrato do banco (OFX). Tudo acontece no aparelho: o arquivo não vai para o servidor.
 * Cada saída do extrato (valor negativo) vira uma despesa paga de parcela única, com a data do extrato, a forma de
 * pagamento deduzida da descrição e a origem "Extrato do banco". Entradas (créditos) são ignoradas.
 * Idempotente: o importId "ofx:<conta>:<FITID>" impede lançar a mesma linha duas vezes.
 */
export interface OfxLine { fitId: string; date: string; amountCents: number; memo: string }
export interface OfxStatement { account: string; bank: string; lines: OfxLine[] }

/** Lê o texto do arquivo respeitando o CHARSET do cabeçalho (bancos brasileiros costumam usar 1252). */
export async function readOfxFile(file: Blob): Promise<string> {
  const buf = await file.arrayBuffer();
  const head = new TextDecoder('latin1').decode(buf.slice(0, 600));
  const utf8 = /ENCODING\s*:\s*UTF-?8|encoding="utf-8"/i.test(head) && !/CHARSET\s*:\s*1252/i.test(head);
  return new TextDecoder(utf8 ? 'utf-8' : 'windows-1252').decode(buf);
}

const tag = (b: string, t: string) => new RegExp(`<${t}>([^<\\r\\n]*)`, 'i').exec(b)?.[1]?.trim() ?? '';

export function parseOfx(text: string): OfxStatement {
  const lines: OfxLine[] = [];
  for (const b0 of text.split(/<STMTTRN>/i).slice(1)) {
    const b = b0.split(/<\/STMTTRN>/i)[0];
    const dt = tag(b, 'DTPOSTED');
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(dt);
    const raw = tag(b, 'TRNAMT').replace(/\s/g, '');
    // Aceita "1234.56", "-1234,56" e "1.234,56".
    const norm = raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw;
    const v = Number(norm);
    if (!m || !raw || !Number.isFinite(v)) continue;
    const memo = (tag(b, 'MEMO') || tag(b, 'NAME') || 'Sem descrição').replace(/\s+/g, ' ');
    lines.push({ fitId: tag(b, 'FITID') || `${dt.slice(0, 8)}-${raw}-${lines.length}`, date: `${m[1]}-${m[2]}-${m[3]}`, amountCents: Math.round(v * 100), memo });
  }
  return { account: tag(text, 'ACCTID') || 'conta', bank: tag(text, 'ORG') || tag(text, 'BANKID'), lines };
}

/** Forma de pagamento pela descrição da linha (palpite; o usuário pode editar a despesa depois). */
export function guessMethod(memo: string): PaymentMethod {
  const s = memo.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  if (/\bPIX\b/.test(s)) return 'pix';
  if (/BOLETO|PAGTO|PAGAMENTO DE TITULO|TITULO/.test(s)) return 'boleto';
  if (/SAQUE/.test(s)) return 'dinheiro';
  if (/CREDITO|FATURA/.test(s)) return 'credito';
  if (/DEBITO|COMPRA|CARTAO|ELO|VISA|MASTER/.test(s)) return 'debito';
  return 'outro';
}

export const importIdOf = (st: OfxStatement, l: OfxLine) => `ofx:${st.account}:${l.fitId}`;

/** Quantas saídas o arquivo tem, quantas são novas e o total das novas (para confirmar antes de importar). */
export async function previewOfx(st: OfxStatement) {
  const out = st.lines.filter((l) => l.amountCents < 0);
  const fresh: OfxLine[] = [];
  for (const l of out) if (!(await db.bills.where('importId').equals(importIdOf(st, l)).first())) fresh.push(l);
  return { saidas: out.length, novas: fresh.length, totalNovasCents: fresh.reduce((s, l) => s - l.amountCents, 0), entradas: st.lines.length - out.length, fresh };
}

/** Cria as despesas das saídas novas. Devolve quantas foram criadas. */
export async function importOfx(st: OfxStatement): Promise<number> {
  const { fresh } = await previewOfx(st);
  if (!fresh.length) return 0;
  const now = Date.now();
  await db.transaction('rw', [db.bills, db.installments, db.payments], async () => {
    for (const l of fresh) {
      const cents = -l.amountCents;
      const bill: Bill = {
        description: l.memo.slice(0, 120), totalCents: cents, installmentsCount: 1,
        paymentMethod: guessMethod(l.memo), ...(st.bank ? { bankName: st.bank.slice(0, 60) } : {}),
        origin: 'ofx', importId: importIdOf(st, l), createdAt: now,
      };
      const billId = await db.bills.add(bill);
      const installmentId = await db.installments.add({ billId, description: bill.description, number: 1, total: 1, amountCents: cents, dueDate: l.date, paid: 1, paidCents: cents, paidAt: now });
      await db.payments.add({ installmentId, billId, amountCents: cents, date: l.date, createdAt: now });
    }
  });
  return fresh.length;
}
