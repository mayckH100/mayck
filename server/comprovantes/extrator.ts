/**
 * 2.7.0 — Leitura de comprovantes (foto/PDF) com IA: Google Gemini pela API REST (generativelanguage.googleapis.com),
 * saída em JSON estruturado com a confiança de cada campo. Isolado atrás da interface `Extractor` para os testes
 * usarem uma leitura simulada (nada sai para a rede nos testes).
 *
 * Variáveis: GEMINI_API_KEY (obrigatória para ligar a leitura; sem ela o Kofre responde que a leitura automática ainda
 * não está disponível) e KOFRE_IA_MODEL (padrão "gemini-2.5-flash-lite"). A imagem nunca vai para log.
 */

/** Categorias das despesas — iguais às do app (src/lib/categories.ts; o teste confere). */
export const CATEGORIAS = ['Moradia', 'Mercado', 'Alimentação', 'Contas da casa', 'Transporte', 'Saúde', 'Educação', 'Cartão', 'Lazer', 'Outros'] as const;
export type Categoria = typeof CATEGORIAS[number];
export const PAGAMENTOS = ['credito', 'debito', 'pix', 'dinheiro', 'boleto', 'outro'] as const;
export type Pagamento = typeof PAGAMENTOS[number];
export const PAGAMENTO_LABEL: Record<Pagamento, string> = {
  credito: 'Cartão de crédito', debito: 'Cartão de débito', pix: 'Pix', dinheiro: 'Dinheiro', boleto: 'Boleto', outro: 'Outro',
};

export type Campo = 'valor' | 'data' | 'estabelecimento' | 'categoria' | 'pagamento';
export const CAMPOS: Campo[] = ['valor', 'data', 'estabelecimento', 'categoria', 'pagamento'];

export interface Extraction {
  /** A imagem é mesmo um comprovante/cupom/nota/recibo? */
  ehComprovante: boolean;
  valorCents: number | null;
  /** AAAA-MM-DD */
  data: string | null;
  estabelecimento: string | null;
  /** Descrição curta e genérica do gasto (ex.: "Restaurante", "Farmácia", "Posto de combustível"). */
  descricao: string | null;
  categoria: Categoria | null;
  pagamento: Pagamento | null;
  /** 0 a 1 por campo. */
  confianca: Record<Campo, number>;
}

export interface Extractor {
  readonly name: string;
  extract(file: Buffer, mime: string, hoje: string): Promise<Extraction>;
}

export class ExtractionError extends Error {}

export const iaModel = () => process.env.KOFRE_IA_MODEL?.trim() || 'gemini-2.5-flash-lite';
const apiKey = () => process.env.GEMINI_API_KEY?.trim() || '';

const PROMPT = (hoje: string) => `Você lê comprovantes de pagamento brasileiros (cupom fiscal, nota fiscal, NFC-e, recibo, comprovante de cartão ou de Pix).
Hoje é ${hoje} (America/Sao_Paulo). Extraia do arquivo:
- ehComprovante: true só se for um comprovante/cupom/nota/recibo de um gasto.
- valorTotal: o valor TOTAL pago em reais (número com ponto decimal, ex.: 85.9). Não use subtotal, troco nem valor de um item.
- data: data da compra no formato AAAA-MM-DD.
- estabelecimento: nome do estabelecimento ou de quem recebeu (curto, sem CNPJ).
- descricao: descrição curta e genérica do gasto em português, com inicial maiúscula (ex.: "Restaurante", "Supermercado", "Farmácia", "Posto de combustível", "Uber").
- categoria: uma de ${CATEGORIAS.join(', ')}. Restaurante, lanchonete, padaria, delivery de comida = Alimentação; supermercado/atacarejo = Mercado; farmácia/médico = Saúde; combustível/transporte por app/estacionamento = Transporte; luz/água/gás/internet = Contas da casa.
- formaPagamento: credito, debito, pix, dinheiro, boleto ou outro.
- confianca: para cada campo (valor, data, estabelecimento, categoria, pagamento) um número de 0 a 1. Use menos de 0.7 quando o campo estiver ilegível, cortado, ausente ou foi deduzido sem aparecer escrito (ex.: forma de pagamento não impressa).
Se um campo não existir, devolva null nele e confiança 0. Não invente.`;

const NUM = { type: 'NUMBER' };
const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    ehComprovante: { type: 'BOOLEAN' },
    valorTotal: { type: 'NUMBER', nullable: true },
    data: { type: 'STRING', nullable: true },
    estabelecimento: { type: 'STRING', nullable: true },
    descricao: { type: 'STRING', nullable: true },
    categoria: { type: 'STRING', nullable: true, enum: [...CATEGORIAS] },
    formaPagamento: { type: 'STRING', nullable: true, enum: [...PAGAMENTOS] },
    confianca: { type: 'OBJECT', properties: { valor: NUM, data: NUM, estabelecimento: NUM, categoria: NUM, pagamento: NUM }, required: ['valor', 'data', 'estabelecimento', 'categoria', 'pagamento'] },
  },
  required: ['ehComprovante', 'valorTotal', 'data', 'estabelecimento', 'descricao', 'categoria', 'formaPagamento', 'confianca'],
};

const clamp01 = (n: unknown) => { const x = Number(n); return Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0; };
const str = (v: unknown, max = 80) => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, max) : null);

/** Normaliza a resposta da IA (valida tudo: nunca confia no formato). */
export function normalizeExtraction(raw: any): Extraction {
  const conf = raw?.confianca ?? {};
  const valor = Number(raw?.valorTotal);
  const valorCents = Number.isFinite(valor) && valor > 0 && valor < 10_000_000 ? Math.round(valor * 100) : null;
  const d = typeof raw?.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.data) && !isNaN(Date.parse(`${raw.data}T12:00:00Z`)) ? raw.data : null;
  const cat = CATEGORIAS.find((c) => c === raw?.categoria) ?? null;
  const pag = PAGAMENTOS.find((p) => p === raw?.formaPagamento) ?? null;
  const out: Extraction = {
    ehComprovante: raw?.ehComprovante !== false,
    valorCents, data: d, estabelecimento: str(raw?.estabelecimento), descricao: str(raw?.descricao, 60), categoria: cat, pagamento: pag,
    confianca: { valor: clamp01(conf.valor), data: clamp01(conf.data), estabelecimento: clamp01(conf.estabelecimento), categoria: clamp01(conf.categoria), pagamento: clamp01(conf.pagamento) },
  };
  if (out.valorCents == null) out.confianca.valor = 0;
  if (out.data == null) out.confianca.data = 0;
  if (out.estabelecimento == null) out.confianca.estabelecimento = 0;
  if (out.categoria == null) out.confianca.categoria = 0;
  if (out.pagamento == null) out.confianca.pagamento = 0;
  return out;
}

let fetchImpl: typeof fetch = (...a) => fetch(...a);

export const geminiExtractor: Extractor = {
  name: 'gemini',
  async extract(file, mime, hoje) {
    const key = apiKey();
    if (!key) throw new ExtractionError('Leitura de comprovantes desativada (falta GEMINI_API_KEY).');
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(iaModel())}:generateContent`;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 45_000);
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: PROMPT(hoje) }, { inline_data: { mime_type: mime, data: file.toString('base64') } }] }],
          generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA },
        }),
      });
      const body: any = await res.json().catch(() => null);
      if (!res.ok) throw new ExtractionError(`IA respondeu ${res.status}: ${String(body?.error?.message ?? '').slice(0, 160)}`);
      const text = body?.candidates?.[0]?.content?.parts?.map((p: any) => p?.text ?? '').join('') ?? '';
      let parsed: unknown;
      try { parsed = JSON.parse(text); } catch { throw new ExtractionError('IA devolveu uma resposta que não é JSON.'); }
      return normalizeExtraction(parsed);
    } finally { clearTimeout(t); }
  },
};

let current: Extractor | null = null;
/** Extrator em uso (o de teste, se definido; senão o Gemini). */
export const extractor = (): Extractor => current ?? geminiExtractor;
/** Leitura ligada? (chave da IA presente, ou extrator de teste definido). */
export const extractionEnabled = () => !!current || !!apiKey();
export function setExtractorForTests(e: Extractor | null) { current = e; }
export function setGeminiFetchForTests(f: typeof fetch | null) { fetchImpl = f ?? ((...a) => fetch(...a)); }
