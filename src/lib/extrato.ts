import { db, type Bill, type Income, type PaymentMethod } from './db';
import { CAT_ESTORNO, CAT_PROPRIA, CAT_RECEITA, EXPENSE_CATEGORIES } from './categories';
import { guessMethod, importIdOf, type OfxStatement } from './ofx';
import { extrairContraparte, normTxt, type PdfStatement } from './extratoPdf';

/**
 * 2.11.0 — Importação unificada do extrato do banco (OFX ou PDF):
 * linhas → revisão (tipo Entrada/Saída, categoria, origem e tipo de receita sugeridos, desmarcar, "já importada")
 * → gravação (saídas = despesas pagas; entradas = receitas recebidas) → resumo do período. Tudo em centavos inteiros.
 * Pix/transferência do próprio titular fica como "Transferência entre contas próprias": fora dos totais e não é gravado.
 */

export type Formato = 'ofx' | 'pdf';
export type TipoLinha = 'entrada' | 'saida';

export interface LinhaBase {
  importId: string;
  date: string;
  /** Centavos com sinal: negativo = saída. */
  amountCents: number;
  historico: string;
  descricao: string;
  contraparte?: string;
}

export interface ExtratoFonte {
  formato: Formato;
  banco: string;
  holder?: string;
  periodoInicio?: string;
  periodoFim?: string;
  saldoInicialCents?: number;
  saldoFinalCents?: number;
  linhas: LinhaBase[];
}

export interface LinhaRevisao extends LinhaBase {
  tipo: TipoLinha;
  /** Valor positivo em centavos. */
  valorCents: number;
  categoria: string;
  /** Entradas: quem pagou (nome do Pix, "Salário"…). Saídas: para quem foi. */
  origem: string;
  /** Entradas: nome do tipo de receita sugerido (Salário, Renda extra, Benefício, Outro). */
  tipoReceita: string;
  metodo: PaymentMethod;
  incluir: boolean;
  jaImportada: boolean;
  /** Pix do próprio titular. */
  propria: boolean;
  /** Estorno: importId e descrição da saída original, quando achada no mesmo extrato. */
  refundOf?: string;
  refundDesc?: string;
}

// ---------------------------------------------------------------- hash e importId

/** Hash estável (FNV-1a 2×32 bits) em hexadecimal. */
export function hashTexto(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0; h2 = (h2 ^ (h2 >>> 15)) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

/** importId das linhas do PDF: "pdf:" + hash(data | valor | descrição sem espaços | nº da repetição igual na data). */
export function pdfImportIds(lines: { date: string; amountCents: number; descricao: string }[]): string[] {
  const seen = new Map<string, number>();
  return lines.map((l) => {
    const base = `${l.date}|${l.amountCents}|${normTxt(l.descricao).replace(/\s+/g, '')}`;
    const n = (seen.get(base) ?? 0) + 1; seen.set(base, n);
    return `pdf:${hashTexto(`${base}|${n}`)}`;
  });
}

export function fonteDePdf(st: PdfStatement): ExtratoFonte {
  const ids = pdfImportIds(st.lines);
  return {
    formato: 'pdf', banco: st.bank, holder: st.holder, periodoInicio: st.periodStart, periodoFim: st.periodEnd,
    saldoInicialCents: st.saldoInicialCents, saldoFinalCents: st.saldoFinalCents,
    linhas: st.lines.map((l, i) => ({ importId: ids[i], date: l.date, amountCents: l.amountCents, historico: l.historico, descricao: l.descricao, contraparte: l.contraparte })),
  };
}

export function fonteDeOfx(st: OfxStatement): ExtratoFonte {
  return {
    formato: 'ofx', banco: st.bank,
    linhas: st.lines.map((l) => {
      const cp = extrairContraparte(l.memo, '');
      return { importId: importIdOf(st, l), date: l.date, amountCents: l.amountCents, historico: l.memo, descricao: l.memo, ...(cp ? { contraparte: cp } : {}) };
    }),
  };
}

// ---------------------------------------------------------------- sugestões

const REGRAS_SAIDA: [RegExp, string][] = [
  [/\b(DARF|DAS\b|DAS-?MEI|IPVA|IPTU|LICENCIAMENTO|DETRAN|RECEITA FEDERAL|SEFAZ|TRIBUTO|IMPOSTO|GRU\b|GPS\b|MULTA DE TRANSITO)/, 'Impostos'],
  [/\b(TARIFA|TAR\b|CESTA DE SERV|PACOTE DE SERV|ANUIDADE|IOF|JUROS|ENCARGO|MORA\b|CUSTO DE SERV|MANUTENCAO DE CONTA)/, 'Tarifas bancárias'],
  [/\b(SAQUE|SAQ\b|RETIRADA)/, 'Saque'],
  [/\b(FATURA|CARTAO DE CREDITO|PAG(TO|AMENTO)? CARTAO|PAGAMENTO CARTAO)/, 'Cartão'],
  [/\b(AUTO ?POSTO|POSTO\b|COMBUST|SHELL|IPIRANGA|PETROBRAS|BR MANIA|GASOLINA|ETANOL|ALE COMBUST|RAIZEN)/, 'Combustível'],
  [/(NETFLIX|SPOTIFY|AMAZON ?PRIME|PRIME ?VIDEO|DISNEY|HBO|GLOBOPLAY|YOUTUBE|GOOGLE ?ONE|GOOGLE ?PLAY|APPLE\.COM|ICLOUD|DEEZER|PARAMOUNT|CRUNCHYROLL|MICROSOFT|XBOX|PLAYSTATION|CHATGPT|OPENAI|BYTEDANCE|TIKTOK|KWAI|ASSINATURA|TINDER|CANVA|DROPBOX)/, 'Assinaturas'],
  [/(\bENEL\b|SABESP|CPFL|\bLIGHT\b|CEMIG|COPEL|CELESC|COELBA|ELETROPAULO|\bEDP\b|ENERGIA|\bLUZ\b|\bAGUA\b|SANEAMENTO|COMGAS|\bGAS\b|NATURGY|VIVO|CLARO|\bTIM\b|\bOI\b|\bNET\b|INTERNET|TELEFON|TELECOM|\bSKY\b|ALGAR|BRISANET|FIBRA)/, 'Contas da casa'],
  [/(FARMA|DROGA|RAIA|DROGASIL|PAGUE MENOS|PACHECO|HOSPITAL|CLINICA|LABORAT|MEDIC|ODONTO|DENTIST|UNIMED|AMIL|HAPVIDA|SULAMERICA|NOTREDAME|EXAME|PSICOLOG|FISIOTERAP|OTICA)/, 'Saúde'],
  [/(ALUGUEL|CONDOMINIO|HABITACIONAL|IMOBILIARIA|QUINTOANDAR|QUINTO ANDAR|CDHU|FINANC(IAMENTO)? IMOB|COND\.? ED|RESIDENCIAL)/, 'Moradia'],
  [/(ESCOLA|COLEGIO|FACULDADE|UNIVERSIDADE|CURSO|UDEMY|ALURA|ESTACIO|ANHANGUERA|\bUNIP\b|ANHEMBI|MATERIAL ESCOLAR|LIVRARIA)/, 'Educação'],
  [/(SUPERMERC|(?<!LIVRE |PAGO )\bMERCADO\b(?! (PAGO|LIVRE|PAGAMENTO))|MERCADINHO|MINIMERC|ATACAD|ASSAI|CARREFOUR|\bEXTRA\b|PAO DE ACUCAR|HORTIFRUTI|SACOLAO|\bFEIRA\b|ACOUGUE|SAMS CLUB|\bTENDA\b|ROLDAO|OXXO|EMPORIO|QUITANDA)/, 'Mercado'],
  [/(IFOOD|RAPPI|RESTAURANTE|LANCHONETE|LANCHES|PADARIA|PANIFICADORA|\bPAES\b|PIZZ|BURGER|MCDONALD|MC DONALD|\bBK\b|HABIB|SUBWAY|\bCAFE|CAFETERIA|\bBAR\b|ACAI|SORVET|DOCES|PASTEL|CHURRASC|ZE DELIVERY|AIQFOME|DELIVERY|COZINHA|SUSHI|ESPETINHO|HAMBURG|SALGADO|OUTBACK|COCO BAMBU|STARBUCKS)/, 'Alimentação'],
  [/(\bUBER\b|\b99 ?(APP|POP|TAXI)?\b|CABIFY|METRO\b|SPTRANS|BILHETE UNICO|RECARGA TRANSPORTE|ESTACIONAMENTO|PEDAGIO|SEM PARAR|CONECTCAR|VELOE|ONIBUS|CPTM|BUSER|LATAM|GOL LINHAS|AZUL LINHAS|\bTAXI\b|BLABLACAR|\bTOP\b|ESTAPAR|ZONA AZUL)/, 'Transporte'],
  [/(CINEMA|INGRESSO|SYMPLA|EVENTIM|TICKET ?MASTER|TEATRO|PARQUE|HOTEL|BOOKING|AIRBNB|DECOLAR|ACADEMIA|SMART ?FIT|BLUEFIT|\bBET\b|APOSTA|STEAM|SHOW)/, 'Lazer'],
];
const TRANSFER_RE = /\b(PIX ENVIADO|PIX ENV|ENVIO DE PIX|PIX - ENVIADO|TRANSFERENCIA ENVIADA|TRANSF(ERENCIA)?\b|\bTED\b|\bDOC\b|PIX TRANSF|PIX\b(?!.*QR))/;
const ESTORNO_RE = /\b(DEVOLVID[OA]|DEVOLUCAO|ESTORNO|ESTORNAD[OA]|REEMBOLSO|CANCELAMENTO DE COMPRA|CHARGEBACK)\b/;

/** Categoria sugerida para uma saída, pelas palavras do histórico/descrição. */
export function sugerirCategoriaSaida(texto: string): string {
  const t = normTxt(texto);
  for (const [re, cat] of REGRAS_SAIDA) if (re.test(t)) return cat;
  if (TRANSFER_RE.test(t)) return 'Transferências';
  return 'Outros';
}

/** Tipo de receita sugerido (nome de um tipo padrão). */
export function sugerirTipoReceita(texto: string): string {
  const t = normTxt(texto);
  if (/\b(SALARIO|SAL\b|FOLHA|PROVENTO|REMUNERACAO|VENCIMENTOS?|PAGTO SAL|CRED(ITO)? SAL|ADIANTAMENTO SAL|13O|DECIMO TERCEIRO|FERIAS)\b/.test(t)) return 'Salário';
  if (/\b(INSS|BENEFICIO|AUXILIO|BOLSA FAMILIA|SEGURO DESEMPREGO|FGTS|PIS|PASEP|APOSENTADORIA|PENSAO|ABONO)\b/.test(t)) return 'Benefício';
  if (/\b(VENDA|VENDAS|CIELO|STONE|GETNET|PAGSEGURO|SUMUP|MAQUININHA|ANTECIPACAO|INFINITEPAY|TON\b)\b/.test(t)) return 'Renda extra';
  return 'Outro';
}

const STOP = new Set(['DE', 'DA', 'DO', 'DAS', 'DOS', 'E']);
const tokens = (s: string) => normTxt(s).replace(/[^A-Z ]/g, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w));

/** Contraparte é o próprio titular? (nome igual, ou o começo do nome com 2+ palavras e o mesmo 1º nome). */
export function mesmoTitular(contraparte: string | undefined, holder: string | undefined): boolean {
  if (!contraparte || !holder) return false;
  const c = tokens(contraparte), h = tokens(holder);
  if (c.length < 2 || h.length < 2 || c[0] !== h[0]) return false;
  const hs = new Set(h);
  return c.every((w) => hs.has(w));
}

function origemEntrada(l: LinhaBase, tipoReceita: string): string {
  if (l.contraparte) return l.contraparte;
  if (tipoReceita === 'Salário') return 'Salário';
  const t = normTxt(l.historico);
  if (/RENDIMENTO/.test(t)) return 'Rendimentos';
  return l.historico.slice(0, 60) || 'Sem origem';
}

/** Monta a linha de revisão com as sugestões (sem olhar o banco). */
export function sugerirLinha(l: LinhaBase, holder?: string, tipoForcado?: TipoLinha): LinhaRevisao {
  const tipo: TipoLinha = tipoForcado ?? (l.amountCents < 0 ? 'saida' : 'entrada');
  const texto = `${l.historico} ${l.contraparte ?? ''} ${l.descricao}`;
  const propria = mesmoTitular(l.contraparte, holder) && !ESTORNO_RE.test(normTxt(l.historico));
  const tipoReceita = sugerirTipoReceita(texto);
  let categoria: string;
  if (propria) categoria = CAT_PROPRIA;
  else if (tipo === 'saida') categoria = sugerirCategoriaSaida(texto);
  else categoria = ESTORNO_RE.test(normTxt(l.historico)) ? CAT_ESTORNO : CAT_RECEITA;
  return {
    ...l, tipo, valorCents: Math.abs(l.amountCents), categoria,
    origem: tipo === 'entrada' ? origemEntrada(l, tipoReceita) : (l.contraparte ?? ''),
    tipoReceita: categoria === CAT_ESTORNO ? 'Outro' : tipoReceita,
    metodo: guessMethod(texto), incluir: !propria, jaImportada: false, propria,
  };
}

/** Troca Entrada/Saída numa linha (refaz a categoria sugerida). */
export function trocarTipo(l: LinhaRevisao, tipo: TipoLinha, holder?: string): LinhaRevisao {
  if (l.tipo === tipo) return l;
  const n = sugerirLinha(l, holder, tipo);
  return { ...n, incluir: l.jaImportada ? false : (n.categoria === CAT_PROPRIA ? false : true), jaImportada: l.jaImportada };
}

/** Troca a categoria (a categoria "própria" desmarca a linha; sair dela marca de novo). */
export function trocarCategoria(l: LinhaRevisao, categoria: string): LinhaRevisao {
  const propria = categoria === CAT_PROPRIA;
  return { ...l, categoria, propria, incluir: l.jaImportada ? false : !propria };
}

/** Liga cada estorno/devolução à saída original do mesmo extrato (mesma contraparte, valor ≥, data ≤, a mais próxima). */
export function ligarEstornos(linhas: LinhaRevisao[]): LinhaRevisao[] {
  const usadas = new Set<string>();
  return linhas.map((l) => {
    if (l.tipo !== 'entrada' || l.categoria !== CAT_ESTORNO || !l.contraparte) return l;
    const cp = normTxt(l.contraparte);
    const cands = linhas.filter((s) => s.tipo === 'saida' && !usadas.has(s.importId) && s.contraparte && normTxt(s.contraparte) === cp && s.date <= l.date && s.valorCents >= l.valorCents)
      .sort((a, b) => (Number(b.valorCents === l.valorCents) - Number(a.valorCents === l.valorCents)) || b.date.localeCompare(a.date) || a.valorCents - b.valorCents);
    const o = cands[0];
    if (!o) return l;
    usadas.add(o.importId);
    return { ...l, refundOf: o.importId, refundDesc: `${o.descricao.slice(0, 60)} de ${o.date.split('-').reverse().join('/')}` };
  });
}

/** importIds já gravados (despesas e receitas). */
async function idsJaImportados(ids: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (!ids.length) return out;
  for (const b of await db.bills.where('importId').anyOf(ids).toArray()) if (b.importId) out.add(b.importId);
  const want = new Set(ids);
  for (const i of await db.incomes.filter((x) => !!x.importId && want.has(x.importId)).toArray()) out.add(i.importId!);
  return out;
}

/** Linhas prontas para a tela de revisão (sugestões + "já importada"). */
export async function prepararRevisao(fonte: ExtratoFonte): Promise<LinhaRevisao[]> {
  const ja = await idsJaImportados(fonte.linhas.map((l) => l.importId));
  const linhas = fonte.linhas.map((l) => {
    const r = sugerirLinha(l, fonte.holder);
    return ja.has(l.importId) ? { ...r, jaImportada: true, incluir: false } : r;
  });
  return ligarEstornos(linhas);
}

// ---------------------------------------------------------------- resumo

export interface ResumoExtrato {
  entradasCents: number;
  saidasCents: number;
  saldoCents: number;
  porCategoria: { categoria: string; cents: number; pct: number }[];
  porOrigem: { origem: string; cents: number; pct: number }[];
  proprias: { n: number; entradasCents: number; saidasCents: number };
  n: number;
}

const pct = (v: number, total: number) => (total ? Math.round((v * 1000) / total) / 10 : 0);

/**
 * Resumo do período: conta as linhas marcadas e as já importadas (desmarcadas ficam de fora).
 * Transferências entre contas próprias ficam fora dos totais e aparecem à parte.
 */
export function resumoExtrato(linhas: LinhaRevisao[]): ResumoExtrato {
  let ent = 0, sai = 0, n = 0;
  const cat = new Map<string, number>(); const org = new Map<string, number>();
  const proprias = { n: 0, entradasCents: 0, saidasCents: 0 };
  for (const l of linhas) {
    if (l.categoria === CAT_PROPRIA) {
      proprias.n++;
      if (l.tipo === 'entrada') proprias.entradasCents += l.valorCents; else proprias.saidasCents += l.valorCents;
      continue;
    }
    if (!l.incluir && !l.jaImportada) continue;
    n++;
    if (l.tipo === 'entrada') {
      ent += l.valorCents;
      const k = l.categoria === CAT_ESTORNO ? `${CAT_ESTORNO}${l.origem ? ` — ${l.origem}` : ''}` : (l.origem.trim() || 'Sem origem');
      org.set(k, (org.get(k) ?? 0) + l.valorCents);
    } else {
      sai += l.valorCents;
      cat.set(l.categoria || 'Outros', (cat.get(l.categoria || 'Outros') ?? 0) + l.valorCents);
    }
  }
  const ord = <K extends string>(m: Map<string, number>, total: number, key: K) =>
    [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, cents]) => ({ [key]: k, cents, pct: pct(cents, total) }) as { [P in K]: string } & { cents: number; pct: number });
  return {
    entradasCents: ent, saidasCents: sai, saldoCents: ent - sai,
    porCategoria: ord(cat, sai, 'categoria'), porOrigem: ord(org, ent, 'origem'), proprias, n,
  };
}

// ---------------------------------------------------------------- gravação

async function tipoReceitaId(nome: string, cache: Map<string, number>): Promise<number> {
  const key = nome.trim().toLowerCase() || 'outro';
  if (cache.has(key)) return cache.get(key)!;
  const all = await db.incomeTypes.toArray();
  let t = all.find((x) => x.name.toLowerCase() === key) ?? all.find((x) => x.name.toLowerCase() === 'outro');
  const id = t?.id ?? (await db.incomeTypes.add({ name: 'Outro', builtin: true }));
  cache.set(key, id);
  return id;
}

/**
 * Grava as linhas marcadas: saídas = despesa paga de parcela única (categoria, forma de pagamento, estabelecimento);
 * entradas = receita única já recebida (origem, tipo, categoria/estorno). Transferências próprias e linhas já
 * importadas nunca são gravadas. Idempotente pelo importId. Devolve quantas despesas e receitas foram criadas.
 */
export async function importarExtrato(fonte: Pick<ExtratoFonte, 'formato' | 'banco'>, linhas: LinhaRevisao[]): Promise<{ despesas: number; receitas: number }> {
  const alvo = linhas.filter((l) => l.incluir && !l.jaImportada && l.categoria !== CAT_PROPRIA && l.valorCents > 0);
  if (!alvo.length) return { despesas: 0, receitas: 0 };
  const now = Date.now();
  let despesas = 0, receitas = 0;
  const cache = new Map<string, number>();
  await db.transaction('rw', [db.bills, db.installments, db.payments, db.incomes, db.incomeReceipts, db.incomeTypes], async () => {
    const ja = await idsJaImportados(alvo.map((l) => l.importId));
    for (const l of alvo) {
      if (ja.has(l.importId)) continue;
      ja.add(l.importId);
      const descricao = (l.descricao || l.historico || 'Sem descrição').slice(0, 120);
      if (l.tipo === 'saida') {
        const cents = l.valorCents;
        const bill: Bill = {
          description: descricao, totalCents: cents, installmentsCount: 1, paymentMethod: l.metodo,
          ...(fonte.banco ? { bankName: fonte.banco.slice(0, 60) } : {}),
          ...(EXPENSE_CATEGORIES.includes(l.categoria) ? { category: l.categoria } : {}),
          ...(l.origem.trim() ? { merchant: l.origem.trim().slice(0, 80) } : {}),
          origin: fonte.formato, importId: l.importId, createdAt: now,
        };
        const billId = await db.bills.add(bill);
        const installmentId = await db.installments.add({ billId, description: bill.description, number: 1, total: 1, amountCents: cents, dueDate: l.date, paid: 1, paidCents: cents, paidAt: now });
        await db.payments.add({ installmentId, billId, amountCents: cents, date: l.date, createdAt: now });
        despesas++;
      } else {
        const inc: Income = {
          description: descricao, typeId: await tipoReceitaId(l.tipoReceita, cache), amountCents: l.valorCents,
          recurrence: 'unica', startDate: l.date, createdAt: now, origin: fonte.formato, importId: l.importId,
          ...(l.origem.trim() ? { payer: l.origem.trim().slice(0, 80) } : {}),
          ...(l.categoria !== CAT_RECEITA ? { category: l.categoria } : {}),
          ...(l.refundOf ? { refundOf: l.refundOf } : {}),
        };
        const incomeId = await db.incomes.add(inc);
        await db.incomeReceipts.add({ incomeId, occurrenceDate: l.date, receivedAt: now });
        receitas++;
      }
    }
  });
  return { despesas, receitas };
}
