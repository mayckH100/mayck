import { iaModel } from '../comprovantes/extrator.js';
import { AGRUPAMENTOS, CATEGORIAS_IA, FORMAS_IA, METRICAS, TIPOS_PERIODO, validarBruta, type IntencaoBruta } from './intencao.js';

/**
 * 2.10.0 — Interpretação da pergunta pela IA (mesmo provedor e mesmas variáveis da leitura de comprovantes:
 * GEMINI_API_KEY e KOFRE_IA_MODEL). A IA recebe só a pergunta, as perguntas anteriores e a última intenção; nunca
 * recebe valores, lançamentos nem dados da pessoa. A saída é JSON com esquema fixo e passa por validarBruta().
 * Nada da pergunta vai para log.
 */
export interface Interpretador {
  interpretar(pergunta: string, historico: string[], anteriores: IntencaoBruta[], hoje: string): Promise<IntencaoBruta | null>;
}

const chave = () => process.env.GEMINI_API_KEY?.trim() || '';

const PERIODO = {
  type: 'OBJECT', nullable: true,
  properties: {
    tipo: { type: 'STRING', enum: [...TIPOS_PERIODO] },
    mes: { type: 'INTEGER', nullable: true }, ano: { type: 'INTEGER', nullable: true }, dias: { type: 'INTEGER', nullable: true },
    inicio: { type: 'STRING', nullable: true }, fim: { type: 'STRING', nullable: true },
  },
  required: ['tipo'],
};
const ESQUEMA = {
  type: 'OBJECT',
  properties: {
    tipo: { type: 'STRING', enum: ['consulta', 'ajuda', 'fora_do_escopo'] },
    metrica: { type: 'STRING', enum: [...METRICAS] },
    mediaPor: { type: 'STRING', enum: ['lancamento', 'dia'] },
    periodo: PERIODO,
    compararCom: PERIODO,
    filtros: {
      type: 'OBJECT',
      properties: {
        categoria: { type: 'STRING', nullable: true, enum: [...CATEGORIAS_IA] },
        formaPagamento: { type: 'STRING', nullable: true, enum: [...FORMAS_IA] },
        cartao: { type: 'STRING', nullable: true },
        estabelecimento: { type: 'STRING', nullable: true },
        status: { type: 'STRING', enum: ['pago', 'pendente', 'todos'] },
      },
      required: ['status'],
    },
    agruparPor: { type: 'STRING', nullable: true, enum: [...AGRUPAMENTOS] },
  },
  required: ['tipo', 'metrica', 'mediaPor', 'periodo', 'filtros'],
};

const PROMPT = (hoje: string) => `Você interpreta perguntas sobre as DESPESAS de um app de finanças pessoais brasileiro e devolve SÓ uma intenção em JSON.
Hoje é ${hoje} (America/Sao_Paulo). Você não sabe nem calcula valores: só classifica a pergunta.
- tipo: "consulta" para perguntas sobre gastos/contas; "ajuda" para saudação ou "o que você faz"; "fora_do_escopo" para pedidos de criar, alterar, apagar, pagar ou qualquer outro assunto.
- metrica: soma (quanto gastei), media (média; mediaPor "dia" para média diária), contagem (quantas), maior, menor, comparacao (comparar/diferença entre dois períodos), agrupamento (por categoria, forma de pagamento, cartão, estabelecimento, mês ou dia; preencha agruparPor).
- periodo: mes_atual, mes_passado, mes (com mes 1-12 e ano se dito), hoje, ontem, ultimos_dias (dias), semana_atual, ano, intervalo (inicio/fim AAAA-MM-DD), tudo. null se não disser (o padrão é o mês atual).
- compararCom: o segundo período da comparação (null = período anterior ao principal).
- filtros: categoria (uma da lista), formaPagamento (credito, debito, pix, dinheiro, boleto, outro; "cartao" se disser só cartão), cartao (nome do cartão/banco se disser, ex.: "nubank"), estabelecimento (nome da loja), status (pago, pendente = em aberto/a pagar/vencidas, todos).
Use a última intenção para perguntas de continuação: "e em outubro?" mantém tudo e troca o período; "nesse cartão"/"nessa categoria" mantém o filtro; "qual a diferença?" compara os dois últimos períodos perguntados; "mês passado" troca o período.`;

let fetchImpl: typeof fetch = (...a) => fetch(...a);

export const geminiInterpretador: Interpretador = {
  async interpretar(pergunta, historico, anteriores, hoje) {
    const key = chave();
    if (!key) return null;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(iaModel())}:generateContent`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15_000);
    try {
      const contexto = JSON.stringify({ perguntasAnteriores: historico.slice(-10), ultimasIntencoes: anteriores.slice(0, 2) });
      const res = await fetchImpl(url, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: PROMPT(hoje) }] },
          contents: [{ role: 'user', parts: [{ text: `Contexto: ${contexto}\nPergunta: ${pergunta}` }] }],
          generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: ESQUEMA },
        }),
      });
      if (!res.ok) { console.warn('[ia] interpretação indisponível', res.status); return null; }
      const body: any = await res.json().catch(() => null);
      const text = body?.candidates?.[0]?.content?.parts?.map((p: any) => p?.text ?? '').join('') ?? '';
      try { return validarBruta(JSON.parse(text)); } catch { return null; }
    } catch {
      console.warn('[ia] interpretação indisponível (rede/tempo)');
      return null;
    } finally { clearTimeout(timer); }
  },
};

let atual: Interpretador | null = null;
export const interpretador = (): Interpretador => atual ?? geminiInterpretador;
export function setInterpretadorForTests(i: Interpretador | null) { atual = i; }
export function setIaFetchForTests(f: typeof fetch | null) { fetchImpl = f ?? ((...a) => fetch(...a)); }
