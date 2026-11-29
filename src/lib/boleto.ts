/**
 * Leitura e validação de boletos brasileiros (padrão FEBRABAN), 100% local.
 *
 * - Boleto bancário (cobrança): linha digitável de 47 dígitos / código de barras de 44.
 * - Convênio / arrecadação (contas de consumo, tributos): linha de 48 dígitos / código de 44
 *   começando com "8".
 */
import { addDays, diffDays, isValidISO, toISO, todayISO } from './dates';

export type BoletoKind = 'bancario' | 'arrecadacao';

export interface BoletoInfo {
  kind: BoletoKind;
  /** Linha digitável só com dígitos (47 ou 48) */
  line: string;
  /** Código de barras (44) */
  barcode: string;
  /** Linha formatada para exibição */
  formatted: string;
  amountCents: number | null;
  dueDate: string | null; // AAAA-MM-DD
  /** true quando o vencimento foi deduzido por heurística (arrecadação) */
  dueDateEstimated?: boolean;
  bankCode?: string;
  bankName?: string;
  segment?: string;
}

export class BoletoError extends Error {}

export const onlyDigits = (s: string) => (s || '').replace(/\D/g, '');

/** Módulo 10 (pesos 2,1 da direita para a esquerda, somando os dígitos dos produtos). */
export function mod10(digits: string): number {
  let sum = 0;
  let w = 2;
  for (let i = digits.length - 1; i >= 0; i--) {
    let p = Number(digits[i]) * w;
    if (p > 9) p = Math.floor(p / 10) + (p % 10);
    sum += p;
    w = w === 2 ? 1 : 2;
  }
  return (10 - (sum % 10)) % 10;
}

function mod11Sum(digits: string): number {
  let sum = 0;
  let w = 2;
  for (let i = digits.length - 1; i >= 0; i--) {
    sum += Number(digits[i]) * w;
    w = w === 9 ? 2 : w + 1;
  }
  return sum;
}

/** DV geral do código de barras do boleto bancário (resto 0, 1 ou 10 → 1). */
export function mod11Bancario(digits: string): number {
  const dv = 11 - (mod11Sum(digits) % 11);
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv;
}

/** Módulo 11 da arrecadação (resto 0 ou 1 → 0; resto 10 → 1). */
export function mod11Arrecadacao(digits: string): number {
  const rest = mod11Sum(digits) % 11;
  if (rest === 0 || rest === 1) return 0;
  if (rest === 10) return 1;
  return 11 - rest;
}

export const BANKS: Record<string, string> = {
  '001': 'Banco do Brasil',
  '033': 'Santander',
  '041': 'Banrisul',
  '070': 'BRB',
  '077': 'Banco Inter',
  '104': 'Caixa Econômica Federal',
  '136': 'Unicred',
  '208': 'BTG Pactual',
  '212': 'Banco Original',
  '237': 'Bradesco',
  '260': 'Nubank',
  '290': 'PagBank',
  '323': 'Mercado Pago',
  '336': 'C6 Bank',
  '341': 'Itaú',
  '380': 'PicPay',
  '422': 'Safra',
  '748': 'Sicredi',
  '756': 'Sicoob',
};

const SEGMENTOS: Record<string, string> = {
  '1': 'Prefeituras',
  '2': 'Saneamento',
  '3': 'Energia elétrica e gás',
  '4': 'Telecomunicações',
  '5': 'Órgãos governamentais',
  '6': 'Carnês e assemelhados',
  '7': 'Multas de trânsito',
  '9': 'Uso exclusivo do banco',
};

const BASE_ANTIGA = '1997-10-07'; // fator 0000 = 07/10/1997 (até 21/02/2025, fator 9999)
const BASE_NOVA = '2025-02-22'; // a partir de 22/02/2025 o fator reinicia em 1000

/**
 * Converte o fator de vencimento em data.
 * Desde 22/02/2025 o fator voltou a 1000; como um mesmo fator pode significar duas datas
 * (a da base antiga e a da nova), escolhemos a mais próxima da data de referência (hoje).
 */
export function fatorToDate(fator: number, refISO: string = todayISO()): string | null {
  if (!fator) return null;
  const antiga = addDays(BASE_ANTIGA, fator);
  if (fator < 1000) return antiga;
  const nova = addDays(BASE_NOVA, fator - 1000);
  return Math.abs(diffDays(nova, refISO)) < Math.abs(diffDays(antiga, refISO)) ? nova : antiga;
}

/** Data → fator (base nova a partir de 22/02/2025). */
export function dateToFator(iso: string): number {
  if (diffDays(iso, BASE_NOVA) >= 0) return 1000 + diffDays(iso, BASE_NOVA);
  return diffDays(iso, BASE_ANTIGA);
}

// ---------------------------------------------------------------------------
// Boleto bancário
// ---------------------------------------------------------------------------

/** Converte linha digitável (47) em código de barras (44). */
export function bancarioLineToBarcode(line: string): string {
  return line.slice(0, 4) + line[32] + line.slice(33, 47) + line.slice(4, 9) + line.slice(10, 20) + line.slice(21, 31);
}

/** Converte código de barras (44) em linha digitável (47). */
export function bancarioBarcodeToLine(bar: string): string {
  const c1 = bar.slice(0, 4) + bar.slice(19, 24);
  const c2 = bar.slice(24, 34);
  const c3 = bar.slice(34, 44);
  return c1 + mod10(c1) + c2 + mod10(c2) + c3 + mod10(c3) + bar[4] + bar.slice(5, 19);
}

export function formatBancario(line: string): string {
  return `${line.slice(0, 5)}.${line.slice(5, 10)} ${line.slice(10, 15)}.${line.slice(15, 21)} ${line.slice(21, 26)}.${line.slice(26, 32)} ${line[32]} ${line.slice(33)}`;
}

function parseBancarioBarcode(bar: string, line: string, refISO?: string): BoletoInfo {
  const dv = mod11Bancario(bar.slice(0, 4) + bar.slice(5));
  if (dv !== Number(bar[4])) throw new BoletoError('Dígito verificador geral inválido. Confira a digitação.');
  const fator = Number(bar.slice(5, 9));
  const valor = Number(bar.slice(9, 19));
  const bankCode = bar.slice(0, 3);
  return {
    kind: 'bancario',
    line,
    barcode: bar,
    formatted: formatBancario(line),
    amountCents: valor > 0 ? valor : null,
    dueDate: fatorToDate(fator, refISO),
    bankCode,
    bankName: BANKS[bankCode] ?? `Banco ${bankCode}`,
  };
}

function parseBancarioLine(line: string, refISO?: string): BoletoInfo {
  const campos: [string, number][] = [
    [line.slice(0, 9), 9],
    [line.slice(10, 20), 20],
    [line.slice(21, 31), 31],
  ];
  campos.forEach(([c, pos], i) => {
    if (mod10(c) !== Number(line[pos])) throw new BoletoError(`Dígito verificador do campo ${i + 1} inválido. Confira a digitação.`);
  });
  return parseBancarioBarcode(bancarioLineToBarcode(line), line, refISO);
}

// ---------------------------------------------------------------------------
// Arrecadação / convênio
// ---------------------------------------------------------------------------

function arrecadacaoDV(bar: string): (s: string) => number {
  const id = bar[2];
  if (id === '6' || id === '7') return mod10;
  if (id === '8' || id === '9') return mod11Arrecadacao;
  throw new BoletoError('Identificador de valor inválido no boleto de arrecadação.');
}

export function arrecadacaoBarcodeToLine(bar: string): string {
  const f = arrecadacaoDV(bar);
  let out = '';
  for (let i = 0; i < 4; i++) {
    const b = bar.slice(i * 11, i * 11 + 11);
    out += b + f(b);
  }
  return out;
}

export function arrecadacaoLineToBarcode(line: string): string {
  return [0, 1, 2, 3].map((i) => line.slice(i * 12, i * 12 + 11)).join('');
}

export function formatArrecadacao(line: string): string {
  return [0, 1, 2, 3].map((i) => `${line.slice(i * 12, i * 12 + 11)}-${line[i * 12 + 11]}`).join(' ');
}

function parseArrecadacaoBarcode(bar: string, line: string): BoletoInfo {
  if (bar[0] !== '8') throw new BoletoError('Código de arrecadação deve começar com 8.');
  const f = arrecadacaoDV(bar);
  if (f(bar.slice(0, 3) + bar.slice(4)) !== Number(bar[3]))
    throw new BoletoError('Dígito verificador geral inválido. Confira a digitação.');
  const id = bar[2];
  const valor = Number(bar.slice(4, 15));
  // Não há campo padronizado de vencimento na arrecadação. Muitos convênios usam AAAAMMDD
  // logo no início do campo livre (posições 20–27). Usamos apenas se for uma data plausível.
  let dueDate: string | null = null;
  const cand = bar.slice(19, 27);
  const y = Number(cand.slice(0, 4));
  const iso = toISO(y, Number(cand.slice(4, 6)), Number(cand.slice(6, 8)));
  if (y >= 2000 && y <= 2099 && isValidISO(iso)) dueDate = iso;
  return {
    kind: 'arrecadacao',
    line,
    barcode: bar,
    formatted: formatArrecadacao(line),
    amountCents: (id === '6' || id === '8') && valor > 0 ? valor : null,
    dueDate,
    dueDateEstimated: dueDate != null,
    segment: SEGMENTOS[bar[1]] ?? `Segmento ${bar[1]}`,
  };
}

function parseArrecadacaoLine(line: string): BoletoInfo {
  if (line[0] !== '8') throw new BoletoError('Linha de arrecadação (48 dígitos) deve começar com 8.');
  const bar = arrecadacaoLineToBarcode(line);
  const f = arrecadacaoDV(bar);
  for (let i = 0; i < 4; i++) {
    const b = line.slice(i * 12, i * 12 + 11);
    if (f(b) !== Number(line[i * 12 + 11])) throw new BoletoError(`Dígito verificador do bloco ${i + 1} inválido. Confira a digitação.`);
  }
  return parseArrecadacaoBarcode(bar, line);
}

// ---------------------------------------------------------------------------
// Entrada única
// ---------------------------------------------------------------------------

/**
 * Aceita linha digitável (47/48 dígitos) ou código de barras (44 dígitos),
 * com ou sem pontos/espaços. Lança BoletoError com mensagem amigável.
 */
export function parseBoleto(input: string, refISO?: string): BoletoInfo {
  const d = onlyDigits(input);
  if (d.length === 47) return parseBancarioLine(d, refISO);
  if (d.length === 48) return parseArrecadacaoLine(d);
  if (d.length === 44) {
    if (d[0] === '8') return parseArrecadacaoBarcode(d, arrecadacaoBarcodeToLine(d));
    return parseBancarioBarcode(d, bancarioBarcodeToLine(d), refISO);
  }
  throw new BoletoError(
    `A linha digitável deve ter 47 dígitos (boleto bancário) ou 48 (contas de consumo/tributos). Você informou ${d.length}.`,
  );
}

/** Procura uma linha digitável ou código de barras em um texto livre (ex.: texto extraído de PDF). */
export function findBoletoInText(text: string, refISO?: string): BoletoInfo | null {
  // 1) sequências formatadas típicas, permitindo pontos, espaços e hífens entre os dígitos
  const candidates = new Set<string>();
  const re = /\d[\d.\s-]{42,70}\d/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const digits = onlyDigits(m[0]);
    if (digits.length >= 44) {
      // testa janelas de 48, 47 e 44 dentro da sequência
      for (const len of [48, 47, 44]) {
        for (let i = 0; i + len <= digits.length; i++) candidates.add(digits.slice(i, i + len));
      }
    }
  }
  for (const len of [47, 48, 44]) {
    for (const c of candidates) {
      if (c.length !== len) continue;
      try {
        return parseBoleto(c, refISO);
      } catch {
        /* tenta o próximo */
      }
    }
  }
  return null;
}
