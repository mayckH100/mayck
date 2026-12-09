/**
 * 2.11.0 — Leitura de extrato bancário em PDF (com texto). Tudo no aparelho: o arquivo não vai para o servidor.
 *
 * Parser genérico para extratos de bancos brasileiros:
 * 1) o pdf.js devolve pedaços de texto com posição (x, y); juntamos em linhas pela altura (y) e em células pela
 *    distância horizontal (x) — `pdfItemsToRows`;
 * 2) `parseExtratoRows` acha o cabeçalho das colunas (Data | Histórico/Lançamentos | Descrição | Valor | Débito |
 *    Crédito | Saldo), as datas (dd/mm/aaaa, dd/mm, dd-mm-aaaa, "01 DEZ 2026", ano pelo período do cabeçalho), os
 *    valores (R$ 1.234,56 com "-", "+", "D"/"C", "(-)" ou pela coluna), a descrição (com as linhas de continuação) e
 *    a contraparte (quem pagou/recebeu). Linhas de saldo e totais são ignoradas (mas os saldos servem para conferir).
 * Os testes montam as linhas com `rowsFromLines` (texto com colunas alinhadas), sem PDF.
 */

export interface PdfCell { x: number; w: number; text: string }
export interface PdfRow { page: number; y: number; cells: PdfCell[] }

export interface PdfTx {
  /** AAAA-MM-DD */
  date: string;
  /** Centavos com sinal: negativo = saída, positivo = entrada. */
  amountCents: number;
  /** Tipo do lançamento como o banco escreve (ex.: "PIX ENVIADO"). Pode ser vazio. */
  historico: string;
  /** Texto completo (histórico + descrição + continuações). */
  descricao: string;
  /** Nome de quem pagou/recebeu, quando o extrato mostra. */
  contraparte?: string;
}

export interface PdfStatement {
  bank: string;
  /** Nome do titular lido do cabeçalho (para achar Pix entre contas próprias). Não é gravado. */
  holder?: string;
  periodStart?: string;
  periodEnd?: string;
  /** Saldo antes do 1º lançamento e saldo ao final, quando aparecem (para conferir a leitura). */
  saldoInicialCents?: number;
  saldoFinalCents?: number;
  lines: PdfTx[];
}

export class ExtratoPdfError extends Error {
  constructor(message: string, readonly code: 'sem-texto' | 'sem-lancamentos' | 'senha') { super(message); }
}

// ---------------------------------------------------------------- utilidades de texto

export const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const normTxt = (s: string) => semAcento(s).toUpperCase().replace(/\s+/g, ' ').trim();

const MESES: Record<string, number> = { JAN: 1, FEV: 2, MAR: 3, ABR: 4, MAI: 5, JUN: 6, JUL: 7, AGO: 8, SET: 9, OUT: 10, NOV: 11, DEZ: 12 };
const pad = (n: number) => String(n).padStart(2, '0');
const validDate = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 1990 && y <= 2100;

/** Valor em reais: "-1.234,56", "R$ 45,90", "- R$ 10,00", "45,90 D", "1.000,00 (+)". */
const MONEY_RE = /(?:^|(?<=[\s:|]))([-−+]\s?)?(?:R\$\s?)?([-−+]\s?)?(\d{1,3}(?:\.\d{3})+|\d+),(\d{2})(?!\d)(?:\s?(\(\s?[-+]\s?\)|[DC](?![A-Za-zÀ-ú])|-))?/g;

interface MoneyTok { cents: number; sign: -1 | 0 | 1; start: number; end: number }

function moneyTokens(text: string): MoneyTok[] {
  const out: MoneyTok[] = [];
  MONEY_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MONEY_RE.exec(text))) {
    const pre = (m[1] || m[2] || '').trim();
    const suf = (m[5] || '').replace(/\s/g, '').toUpperCase();
    // "12,50-" vale como débito; mas "10,00-SALDO" não acontece em extratos. Datas e horas nunca casam (precisam de vírgula).
    let sign: -1 | 0 | 1 = 0;
    if (pre === '-' || pre === '−' || suf === 'D' || suf === '(-)' || suf === '-') sign = -1;
    else if (pre === '+' || suf === 'C' || suf === '(+)') sign = 1;
    const cents = Number(m[3].replace(/\./g, '')) * 100 + Number(m[4]);
    out.push({ cents, sign, start: m.index, end: m.index + m[0].length });
  }
  return out;
}

interface DateTok { iso?: string; d: number; m: number; y?: number; start: number; end: number }

/** Data no começo de um texto: dd/mm/aaaa, dd/mm/aa, dd-mm-aaaa, dd/mm, "01 DEZ 2026", "1 de dezembro de 2026". */
function leadingDate(text: string): DateTok | null {
  const t = text.trimStart(); const off = text.length - t.length;
  let m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?(?![\d,])/.exec(t);
  if (m) {
    const d = +m[1], mo = +m[2];
    let y: number | undefined = m[3] ? +m[3] : undefined;
    if (y != null && y < 100) y += 2000;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return { d, m: mo, y, start: off, end: off + m[0].length };
  }
  m = /^(\d{1,2})\s*(?:de\s+)?(JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)[A-ZÇa-zç]*\.?(?:\s*(?:de\s+)?(\d{4}))?(?![\w,])/i.exec(t);
  if (m) {
    const d = +m[1], mo = MESES[m[2].toUpperCase()];
    if (d < 1 || d > 31) return null;
    return { d, m: mo, y: m[3] ? +m[3] : undefined, start: off, end: off + m[0].length };
  }
  return null;
}

/** Todas as datas completas de um texto (para período e ano de referência). */
function allFullDates(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/g)) if (validDate(+m[3], +m[2], +m[1])) out.push(`${m[3]}-${pad(+m[2])}-${pad(+m[1])}`);
  for (const m of text.matchAll(/(\d{1,2})\s*(?:de\s+)?(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)[a-zç]*\.?\s*(?:de\s+)?(\d{4})/gi)) {
    const mo = MESES[m[2].toUpperCase()]; if (validDate(+m[3], mo, +m[1])) out.push(`${m[3]}-${pad(mo)}-${pad(+m[1])}`);
  }
  return out;
}

// ---------------------------------------------------------------- PDF → linhas

interface RawItem { x: number; y: number; w: number; h: number; str: string; page: number }

/** Junta os pedaços de texto do pdf.js em linhas (mesma altura) e células (pedaços encostados). */
export function pdfItemsToRows(items: RawItem[]): PdfRow[] {
  const rows: PdfRow[] = [];
  const byPage = new Map<number, RawItem[]>();
  for (const it of items) if (it.str.trim()) (byPage.get(it.page) ?? byPage.set(it.page, []).get(it.page)!).push(it);
  for (const page of [...byPage.keys()].sort((a, b) => a - b)) {
    const its = byPage.get(page)!.sort((a, b) => b.y - a.y || a.x - b.x);
    const groups: { y: number; items: RawItem[] }[] = [];
    for (const it of its) {
      const tol = Math.max(2.5, Math.min(4, (it.h || 10) * 0.35));
      const g = groups.find((gr) => Math.abs(gr.y - it.y) <= tol);
      if (g) g.items.push(it); else groups.push({ y: it.y, items: [it] });
    }
    groups.sort((a, b) => b.y - a.y);
    for (const g of groups) {
      const cells: PdfCell[] = [];
      for (const it of g.items.sort((a, b) => a.x - b.x)) {
        const last = cells[cells.length - 1];
        const gap = last ? it.x - (last.x + last.w) : Infinity;
        const space = Math.max(1.5, (it.h || 10) * 0.15);
        if (last && gap < Math.max(5, (it.h || 10) * 0.6)) {
          const glue = gap > space && !last.text.endsWith(' ') && !it.str.startsWith(' ') ? ' ' : '';
          last.text += glue + it.str; last.w = it.x + it.w - last.x;
        } else cells.push({ x: it.x, w: it.w, text: it.str });
      }
      for (const c of cells) c.text = c.text.replace(/\s+/g, ' ').trim();
      rows.push({ page, y: g.y, cells: cells.filter((c) => c.text) });
    }
  }
  return rows;
}

/**
 * Para testes e texto colado: cada linha vira uma linha do PDF; células separadas por 2+ espaços ou "|";
 * x = posição do caractere × 5 (colunas alinhadas no texto ficam alinhadas no "PDF"). "--- página ---" muda de página.
 */
export function rowsFromLines(lines: string[]): PdfRow[] {
  const rows: PdfRow[] = [];
  let page = 1, y = 800;
  for (const line of lines) {
    if (/^-{3}\s*p[aá]gina/i.test(line.trim())) { page++; y = 800; continue; }
    y -= 12;
    if (!line.trim()) continue;
    const cells: PdfCell[] = [];
    const re = /[^|]+?(?=\s{2,}|\s*\||$)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      const raw = m[0]; const text = raw.trim();
      if (text) { const x = (m.index + raw.indexOf(text)) * 5; cells.push({ x, w: text.length * 5, text }); }
      if (re.lastIndex === m.index) re.lastIndex++;
    }
    rows.push({ page, y, cells });
  }
  return rows;
}

/** Lê um PDF (com texto) e devolve as linhas. Pergunta a senha se o PDF for protegido. */
export async function readPdfRows(file: Blob, askPassword?: (wrong: boolean) => string | null): Promise<PdfRow[]> {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const data = new Uint8Array(await file.arrayBuffer());
  let password: string | undefined;
  let doc: Awaited<ReturnType<typeof pdfjs.getDocument>['promise']> | null = null;
  for (let tries = 0; !doc; tries++) {
    try {
      doc = await pdfjs.getDocument({ data: data.slice(), ...(password ? { password } : {}) }).promise;
    } catch (e: any) {
      if (e?.name !== 'PasswordException' || !askPassword || tries >= 3) {
        if (e?.name === 'PasswordException') throw new ExtratoPdfError('Este PDF é protegido por senha. Abra com a senha do banco (geralmente parte do CPF) ou baixe o extrato em OFX.', 'senha');
        throw e;
      }
      const p = askPassword(tries > 0);
      if (!p) throw new ExtratoPdfError('Importação cancelada: o PDF pede senha.', 'senha');
      password = p;
    }
  }
  const items: RawItem[] = [];
  try {
    const pages = Math.min(doc.numPages, 80);
    for (let p = 1; p <= pages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      for (const it of content.items as any[]) {
        if (!('str' in it)) continue;
        items.push({ x: it.transform[4], y: it.transform[5], w: it.width ?? 0, h: it.height || Math.abs(it.transform[3]) || 10, str: it.str, page: p });
      }
    }
  } finally { await doc.destroy(); }
  const chars = items.reduce((s, it) => s + it.str.trim().length, 0);
  if (chars < 40) throw new ExtratoPdfError('Este PDF parece ser uma imagem (escaneado ou foto) e não tem texto para ler. Baixe o extrato em PDF pelo app ou site do banco (não print) ou, melhor ainda, em OFX.', 'sem-texto');
  return pdfItemsToRows(items);
}

// ---------------------------------------------------------------- linhas → lançamentos

type ColKind = 'data' | 'hist' | 'desc' | 'valor' | 'debito' | 'credito' | 'saldo' | 'doc';
interface Col { kind: ColKind; x: number; right: number }

/** Linha de cabeçalho da tabela: tem "Data" e pelo menos uma coluna de valor/saldo/histórico. */
function headerCols(row: PdfRow): Col[] | null {
  const cols: Col[] = [];
  let hasData = false, hasNum = false;
  for (const c of row.cells) {
    const t = normTxt(c.text);
    const add = (kind: ColKind) => cols.push({ kind, x: c.x, right: c.x + c.w });
    if (/^DATA\b/.test(t) && t.length <= 20) { hasData = true; add('data'); }
    else if (/^(SALDO|SALDO \(R\$\)|SALDO R\$)/.test(t) && t.length <= 18) { hasNum = true; add('saldo'); }
    else if (/^(VALOR|VALOR \(R\$\)|VALOR R\$|MOVIMENTO|QUANTIA)/.test(t) && t.length <= 18) { hasNum = true; add('valor'); }
    else if (/^(DEBITO|DEBITOS|SAIDAS?)\b/.test(t) && t.length <= 18) { hasNum = true; add('debito'); }
    else if (/^(CREDITO|CREDITOS|ENTRADAS?)\b/.test(t) && t.length <= 18) { hasNum = true; add('credito'); }
    else if (/^(HISTORICO|LANCAMENTOS?|TIPO|TRANSACAO|MOVIMENTACAO)\b/.test(t)) add('hist');
    else if (/^(DESCRICAO|DETALHES?|ESTABELECIMENTO|FAVORECIDO|COMPLEMENTO)\b/.test(t)) add('desc');
    else if (/^(DOCTO?|DOCUMENTO|N[OºO°]? ?DOC|ID DA OPERACAO|DCTO|AGENCIA ORIGEM)\b/.test(t)) add('doc');
  }
  if (!hasData || !(hasNum || cols.some((c) => c.kind === 'hist'))) return null;
  if (row.cells.some((c) => moneyTokens(c.text).length)) return null;
  return cols;
}

const SKIP_RE = /^(SALDO|SDO\b|S A L D O|TOTAL|SUBTOTAL|LIMITE|RESUMO|POSICAO|\(\s?[=+-]\s?\))|\bSALDO (DO DIA|ANTERIOR|FINAL|INICIAL|EM CONTA|DISPONIVEL|BLOQUEADO)\b|^LANCAMENTOS FUTUROS/;
const SECTION_IN = /TOTAL DE ENTRADAS|^ENTRADAS$|^CREDITOS$|^RECEBIMENTOS$/;
const SECTION_OUT = /TOTAL DE SAIDAS|^SAIDAS$|^DEBITOS$|^PAGAMENTOS$/;
const KW_OUT = /\b(ENVIAD[OA]|ENVIO|PAGAMENTO|PAGTO|PGTO|PAG |COMPRA|SAQUE|TARIFA|DEBITO|DEB\b|SAIDA|APLICACAO|PIX ENV|TED ENV|DOC ENV|TRANSF(ERENCIA)? ENVIADA|BOLETO|FATURA|IOF|JUROS|ENCARGO|DARF|RECARGA)\b/;
const KW_IN = /\b(RECEBID[OA]|RECEBIMENTO|CREDITO|CRED\b|DEPOSITO|ESTORNO|DEVOLVID[OA]|DEVOLUCAO|REEMBOLSO|RENDIMENTO|SALARIO|PROVENTO|RESGATE|PIX REC|TED REC|CASHBACK)\b/;
/** Começo típico de um lançamento (para a linha "data + texto" sem valor que abre o lançamento seguinte). */
const STARTS_TX = /^(PIX|PAGAMENTO|PAGTO|PGTO|COMPRA|TRANSF|TED|DOC|SAQUE|TARIFA|DEPOSITO|BOLETO|SAIDA|ENTRADA|CREDITO|DEBITO|ESTORNO|RENDIMENTO|APLICACAO|RESGATE|IOF|JUROS)/;

/** Ruído de descrição: CPF/CNPJ mascarado, números de documento, horas, "Agência/Conta". */
export function limparDescricao(s: string): string {
  return s
    .replace(/[•*xX]{2,}[.\d•*xX-]*/g, ' ')
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b|\b\d{2}\.\d{3}\.\d{3}\b/g, ' ')
    .replace(/\bAg(e|ê)ncia:?\s*\d+[-\d]*|\bConta:?\s*[\d.-]+/gi, ' ')
    .replace(/\b\d{2}:\d{2}(:\d{2})?\b/g, ' ')
    .replace(/\b\d{2}\/\d{2}(\/\d{2,4})?\b/g, ' ')
    .replace(/(^|\s)\d{5,}(?=\s|$)/g, ' ')
    .replace(/\s+-\s+-\s+/g, ' - ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s-–:]+|[\s-–:]+$/g, '')
    .trim();
}

/** Quem pagou/recebeu: depois de "Pix enviado/recebido", "para", "de", "REM:", "FAV:" etc., ou a coluna Descrição. */
export function extrairContraparte(historico: string, detalhe: string): string | undefined {
  const clean = (s: string, prep = false) => {
    let c = limparDescricao(s).replace(/\s-\s.*$/, '').replace(/^[-:–\s]+/, '').replace(/^(?:REM|FAV|ORIGEM|DESTINO|DE|PARA)\s*:\s*/i, '');
    if (prep) c = c.replace(/^(?:para|de|do|da)\s+/i, '');
    c = c.replace(/^["“']|["”']$/g, '').trim();
    return c.length >= 2 && /[A-Za-zÀ-ú]/.test(c) ? c.slice(0, 80) : undefined;
  };
  if (detalhe.trim()) return clean(detalhe);
  const h = historico;
  const m = /(?:\b(?:pix|transfer[eê]ncia|ted|doc)\b[^:"“]*?\b(?:enviad[oa]|recebid[oa]|devolvid[oa])\b(?:\s+pelo\s+pix)?|\b(?:REM|FAV|DE|PARA|ORIGEM|DESTINO)\s*:)\s*[-:–]?\s*(.+)$/i.exec(h)
    ?? /\b(?:para|de)\s+([A-ZÀ-Úa-zà-ú].+)$/.exec(h)
    ?? /\bcompra\s+(?:no\s+)?d[eé]bito\s*[-:–]?\s*(.+)$/i.exec(h);
  return m ? clean(m[1], true) : undefined;
}

export interface ParseOpts { bank?: string; /** Ano usado quando o extrato não mostra ano em lugar nenhum. */ fallbackYear?: number }

/** Banco pelo texto do cabeçalho (só o nome, para mostrar). */
function detectBank(text: string): string {
  const t = normTxt(text);
  const list: [RegExp, string][] = [
    [/NU PAGAMENTOS|NUBANK|\bNU CONTA\b/, 'Nubank'], [/ITAU/, 'Itaú'], [/BRADESCO/, 'Bradesco'], [/BANCO DO BRASIL|\bBB\.COM|\bBB\b/, 'Banco do Brasil'],
    [/CAIXA ECONOMICA|\bCAIXA\b/, 'Caixa'], [/BANCO INTER|\bINTER\b/, 'Inter'], [/SANTANDER/, 'Santander'], [/MERCADO PAGO|MERCADOPAGO/, 'Mercado Pago'],
    [/PICPAY/, 'PicPay'], [/\bC6\b/, 'C6 Bank'], [/SICOOB/, 'Sicoob'], [/SICREDI/, 'Sicredi'], [/PAGBANK|PAGSEGURO/, 'PagBank'], [/NEON/, 'Neon'],
  ];
  for (const [re, name] of list) if (re.test(t)) return name;
  return '';
}

export function parseExtratoRows(rows: PdfRow[], opts: ParseOpts = {}): PdfStatement {
  const allText = rows.map((r) => r.cells.map((c) => c.text).join(' ')).join('\n');
  // Período: "Período de visualização: 10/09/2026 até 09/12/2026", "de 01/11/2026 a 30/11/2026", "01 DE NOVEMBRO DE 2026 a 30 ...".
  let periodStart: string | undefined, periodEnd: string | undefined;
  for (const r of rows.slice(0, 80)) {
    const t = r.cells.map((c) => c.text).join(' ');
    if (/per[ií]odo|extrato de|movimenta[cç][aã]o de|\bat[eé]\b|\s a \s/i.test(t)) {
      const ds = allFullDates(t);
      if (ds.length >= 2) { [periodStart, periodEnd] = [ds[0], ds[1]].sort(); break; }
    }
  }
  const refYear = periodEnd ? +periodEnd.slice(0, 4) : (allFullDates(allText)[0] ? +allFullDates(allText)[0].slice(0, 4) : opts.fallbackYear ?? new Date().getFullYear());
  const toIso = (dt: DateTok): string | null => {
    let y = dt.y;
    if (y == null) {
      y = refYear;
      // Extrato que cruza o ano (ex.: dez/2025 a jan/2026): data depois do fim do período é do ano anterior.
      if (periodEnd && `${y}-${pad(dt.m)}-${pad(dt.d)}` > periodEnd) y -= 1;
    }
    return validDate(y, dt.m, dt.d) ? `${y}-${pad(dt.m)}-${pad(dt.d)}` : null;
  };

  // Titular: "Nome: FULANO", ou a linha logo acima da que tem CPF/CNPJ/Agência no topo da 1ª página.
  let holder: string | undefined;
  const top = rows.filter((r) => r.page === 1).slice(0, 25);
  for (let i = 0; i < top.length && !holder; i++) {
    const t = top[i].cells.map((c) => c.text).join(' ');
    const lab = /\b(?:nome|titular|cliente|correntista)\s*:\s*([A-Za-zÀ-ú][A-Za-zÀ-ú .'-]{3,80})/i.exec(t);
    if (lab) holder = lab[1].replace(/\s+(CPF|CNPJ|AG[EÊ]NCIA|CONTA)\b.*$/i, '').trim();
    else if (top[i].cells.length > 1 && /\b(CPF|CNPJ)\b/i.test(t) && /^[A-Za-zÀ-ú .'-]+$/.test(top[i].cells[0].text) && top[i].cells[0].text.trim().split(/\s+/).length >= 2) holder = top[i].cells[0].text.trim();
    else if (i + 1 < top.length && /\b(CPF|CNPJ|AG[EÊ]NCIA)\b/i.test(top[i + 1].cells.map((c) => c.text).join(' ')) && /^[A-Za-zÀ-ú .'-]+$/.test(t) && t.trim().split(/\s+/).length >= 2 && !/EXTRATO|BANCO|CONTA/i.test(t)) holder = t.trim();
  }

  let cols: Col[] | null = null;
  let section: 'in' | 'out' | null = null;
  let anySigned = false;
  // 1ª passada: o extrato marca saídas com sinal? (aí valor sem sinal = entrada)
  for (const r of rows) for (const c of r.cells) for (const t of moneyTokens(c.text)) if (t.sign === -1) anySigned = true;

  interface Draft { date: string; cents: number; sign: -1 | 0 | 1; signFromCol: boolean; hist: string[]; desc: string[]; page: number; lastY: number; extra: number; section: 'in' | 'out' | null; saldo?: number }
  const drafts: Draft[] = [];
  const balances: { date: string | null; cents: number; idx: number }[] = [];
  let curDate: string | null = null;
  let pendingDate: string | null = null;
  let pendingStart: string[] | null = null;
  let open: Draft | null = null;
  let lineH = 14;
  let saldoLabelNext: 'inicial' | 'final' | null = null;
  let saldoInicialLabel: number | undefined, saldoFinalLabel: number | undefined;

  const colOf = (x: number, right: number): Col | undefined => {
    if (!cols) return undefined;
    const nums = cols.filter((c) => ['valor', 'debito', 'credito', 'saldo'].includes(c.kind));
    let best: Col | undefined, bd = Infinity;
    for (const c of nums) { const d = Math.min(Math.abs(c.right - right), Math.abs(c.x - x)); if (d < bd) { bd = d; best = c; } }
    return best;
  };
  const textKind = (x: number): 'hist' | 'desc' | 'other' => {
    if (!cols) return 'hist';
    const d = cols.find((c) => c.kind === 'desc'); const h = cols.find((c) => c.kind === 'hist');
    const doc = cols.find((c) => c.kind === 'doc');
    const firstNum = Math.min(...cols.filter((c) => ['valor', 'debito', 'credito', 'saldo'].includes(c.kind)).map((c) => c.x), Infinity);
    if (doc && Math.abs(x - doc.x) < 15) return 'other';
    if (x >= firstNum - 5) return 'other';
    if (d && h && d.x > h.x) return x >= d.x - 8 ? 'desc' : 'hist';
    return 'hist';
  };

  rows.forEach((row, idx) => {
    if (!row.cells.length) return;
    const hc = headerCols(row);
    if (hc) { cols = hc; open = null; pendingStart = null; return; }
    const rowText = row.cells.map((c) => c.text).join(' ');
    const nt = normTxt(rowText);

    // Data no começo da linha (1ª célula, à esquerda).
    const first = row.cells[0];
    const dataCol = (cols as Col[] | null)?.find((c) => c.kind === 'data');
    let dt: DateTok | null = null;
    if (first && (!dataCol || first.x < dataCol.x + 40)) dt = leadingDate(first.text);
    const iso = dt ? toIso(dt) : null;

    // Pedaços de texto e valores da linha.
    const textParts: { kind: 'hist' | 'desc' | 'other'; text: string }[] = [];
    const money: { cents: number; sign: -1 | 0 | 1; col?: Col }[] = [];
    row.cells.forEach((c, ci) => {
      let text = c.text;
      if (ci === 0 && dt) text = text.slice(dt.end).trim();
      const toks = moneyTokens(text);
      let rest = text;
      const shift = c.text.length - text.length;
      const cellMoney: typeof money = [];
      for (const t of [...toks].reverse()) {
        const right = c.x + (c.w * (t.end + shift)) / Math.max(1, c.text.length);
        const left = c.x + (c.w * (t.start + shift)) / Math.max(1, c.text.length);
        cellMoney.unshift({ cents: t.cents, sign: t.sign, col: colOf(left, right) });
        rest = rest.slice(0, t.start) + ' ' + rest.slice(t.end);
      }
      money.push(...cellMoney);
      rest = rest.replace(/\bR\$\s*$/, '').replace(/\s+/g, ' ').trim();
      if (rest) textParts.push({ kind: textKind(c.x), text: rest });
    });
    const textOnly = textParts.filter((p) => p.kind !== 'other').map((p) => p.text).join(' ').trim();
    const ntext = normTxt(textOnly);

    if (SECTION_IN.test(nt)) section = 'in';
    else if (SECTION_OUT.test(nt)) section = 'out';

    // Saldos (para conferência) e linhas que nunca são lançamentos.
    const isSaldoRow = SKIP_RE.test(ntext);
    let valueToks = money.filter((m) => !m.col || m.col.kind !== 'saldo');
    let saldoToks = money.filter((m) => m.col?.kind === 'saldo');
    // Sem cabeçalho de colunas: com 2+ valores na linha, o último é o saldo.
    if (!cols && money.length >= 2) { valueToks = money.slice(0, -1); saldoToks = money.slice(-1); }
    if (isSaldoRow || (!textOnly && !valueToks.length && saldoToks.length)) {
      const ehSaldo = /SALDO|S A L D O|^SDO\b/.test(ntext) || !textOnly;
      const b = saldoToks[saldoToks.length - 1] ?? (isSaldoRow && ehSaldo ? money[money.length - 1] : undefined);
      if (b && ehSaldo) {
        balances.push({ date: iso, cents: b.sign === -1 ? -b.cents : b.cents, idx });
        if (/SALDO ANTERIOR|SALDO INICIAL/.test(nt)) saldoInicialLabel = b.sign === -1 ? -b.cents : b.cents;
        if (/SALDO FINAL|SALDO ATUAL|SALDO EM CONTA|SALDO DISPONIVEL/.test(nt)) saldoFinalLabel ??= b.sign === -1 ? -b.cents : b.cents;
      } else if (/SALDO ANTERIOR|SALDO INICIAL/.test(nt)) saldoLabelNext = 'inicial';
      else if (/SALDO FINAL|SALDO ATUAL|SALDO EM CONTA|SALDO DISPONIVEL/.test(nt)) saldoLabelNext = 'final';
      if (iso) { curDate = iso; pendingDate = null; }
      open = null; pendingStart = null;
      return;
    }
    if (saldoLabelNext && !textOnly && money.length) {
      const v = money[0].sign === -1 ? -money[0].cents : money[0].cents;
      if (saldoLabelNext === 'inicial') saldoInicialLabel ??= v; else saldoFinalLabel ??= v;
      saldoLabelNext = null; return;
    }
    saldoLabelNext = null;

    if (valueToks.length && (textOnly || iso || curDate || pendingDate)) {
      // Linha com valor = novo lançamento.
      const date = iso ?? pendingDate ?? curDate;
      if (iso) curDate = iso;
      pendingDate = null;
      if (!date) { open = null; return; }
      const v = valueToks[0];
      let sign = v.sign; let signFromCol = false;
      if (v.col?.kind === 'debito') { sign = -1; signFromCol = true; }
      else if (v.col?.kind === 'credito') { sign = 1; signFromCol = true; }
      const hist = textParts.filter((p) => p.kind === 'hist').map((p) => p.text);
      const desc = textParts.filter((p) => p.kind === 'desc').map((p) => p.text);
      if (pendingStart && !hist.length) hist.unshift(...pendingStart);
      else if (pendingStart) hist.unshift(...pendingStart);
      pendingStart = null;
      if (open && row.page === open.page) lineH = Math.min(lineH, Math.max(6, open.lastY - row.y));
      open = { date, cents: v.cents, sign, signFromCol, hist, desc, page: row.page, lastY: row.y, extra: 0, section };
      drafts.push(open);
      const sb = saldoToks[saldoToks.length - 1];
      if (sb) { open.saldo = sb.sign === -1 ? -sb.cents : sb.cents; balances.push({ date, cents: open.saldo, idx }); }
      return;
    }

    if (!valueToks.length && textOnly) {
      // Linha só com texto: continuação do lançamento aberto (até 3 linhas, logo abaixo, mesma página).
      const o = open as Draft | null;
      const near = o && o.page === row.page && o.lastY - row.y <= Math.max(30, lineH * 2.4) && o.extra < 3;
      if (iso) {
        // Itaú: a continuação às vezes vem com a data do PRÓXIMO lançamento à esquerda.
        curDate = iso;
        if (near && !STARTS_TX.test(ntext)) {
          for (const p of textParts) if (p.kind === 'desc') o!.desc.push(p.text); else if (p.kind === 'hist') o!.hist.push(p.text);
          o!.extra++; o!.lastY = row.y; pendingDate = iso;
        } else { pendingStart = textParts.filter((p) => p.kind !== 'other').map((p) => p.text); pendingDate = iso; open = null; }
        return;
      }
      if (near) {
        for (const p of textParts) if (p.kind === 'desc') o!.desc.push(p.text); else if (p.kind === 'hist') o!.hist.push(p.text);
        o!.extra++; o!.lastY = row.y;
      } else if (pendingStart && STARTS_TX.test(ntext) === false && pendingStart.length < 3) pendingStart.push(textOnly);
      return;
    }
    if (iso && !textOnly && !money.length) { curDate = iso; pendingDate = iso; }
  });

  const lines: PdfTx[] = [];
  for (const d of drafts) {
    const historico = limparDescricao(d.hist.join(' '));
    const detalhe = d.desc.join(' ');
    const descricao = limparDescricao([historico, detalhe].filter(Boolean).join(' — ')) || 'Sem descrição';
    let sign = d.sign;
    if (!sign) {
      const k = normTxt(`${historico} ${detalhe}`);
      if (d.section === 'in') sign = 1;
      else if (d.section === 'out') sign = -1;
      else if (KW_IN.test(k) && !/\bENVIAD/.test(k)) sign = 1;
      else if (KW_OUT.test(k)) sign = -1;
      else sign = anySigned ? 1 : -1;
    }
    if (!d.cents) continue;
    const contraparte = extrairContraparte(historico, detalhe);
    lines.push({ date: d.date, amountCents: sign * d.cents, historico: historico || descricao, descricao, ...(contraparte ? { contraparte } : {}) });
  }

  // Saldos para conferência: inicial = saldo anterior (ou o saldo do dia mais antigo antes do 1º lançamento);
  // final = saldo final/em conta (ou o saldo do dia mais recente que não é anterior ao último lançamento).
  const txDates = lines.map((l) => l.date).sort();
  let saldoInicialCents = saldoInicialLabel, saldoFinalCents: number | undefined;
  if (txDates.length) {
    const minD = txDates[0], maxD = txDates[txDates.length - 1];
    // Extrato em ordem crescente (mais antigo primeiro) ou decrescente (Itaú): no mesmo dia, o saldo do fim do dia
    // é o último (crescente) ou o primeiro (decrescente) na ordem do documento.
    const asc = lines[0].date <= lines[lines.length - 1].date;
    const pick = (bs: typeof balances) => bs.sort((a, b) => (a.date! < b.date! ? 1 : a.date! > b.date! ? -1 : asc ? b.idx - a.idx : a.idx - b.idx))[0];
    if (saldoInicialCents == null) {
      const before = pick(balances.filter((b) => b.date && b.date < minD));
      if (before) saldoInicialCents = before.cents;
      else {
        // Saldo na própria linha do 1º lançamento (crescente): saldo inicial = saldo − valor.
        const firstIdx = asc ? 0 : drafts.length - 1;
        const d = drafts[firstIdx]; const l = lines[asc ? 0 : lines.length - 1];
        if (d?.saldo != null && l && lines.length === drafts.length) saldoInicialCents = d.saldo - l.amountCents;
      }
    }
    const after = pick(balances.filter((b) => b.date && b.date >= maxD));
    saldoFinalCents = after ? after.cents : saldoFinalLabel;
  }

  return {
    bank: opts.bank ?? detectBank(allText), ...(holder ? { holder } : {}),
    ...(periodStart ? { periodStart, periodEnd } : {}),
    ...(saldoInicialCents != null ? { saldoInicialCents } : {}), ...(saldoFinalCents != null ? { saldoFinalCents } : {}),
    lines,
  };
}

/** Lê o arquivo PDF e devolve os lançamentos. Erro claro quando é imagem ou quando nada foi reconhecido. */
export async function parsePdfExtrato(file: Blob, askPassword?: (wrong: boolean) => string | null): Promise<PdfStatement> {
  const rows = await readPdfRows(file, askPassword);
  const st = parseExtratoRows(rows);
  if (!st.lines.length) throw new ExtratoPdfError('Não reconheci lançamentos neste PDF. Se for fatura de cartão ou outro documento, use o extrato da conta; ou baixe o extrato em OFX no app/site do banco.', 'sem-lancamentos');
  return st;
}
