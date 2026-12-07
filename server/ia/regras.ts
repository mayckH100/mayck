import { categoriaNoTexto, hojeSP, semAcento, type IntencaoBruta, type PeriodoBruto } from './intencao.js';

/**
 * 2.10.0 — Parser por regras (palavras-chave em português) para as perguntas comuns. É o caminho quando a IA não
 * está configurada ou falha, e cobre o contexto da conversa ("e em outubro?", "nesse cartão", "qual a diferença?").
 * Devolve sempre uma intenção estruturada; quem valida e calcula é o servidor/app.
 */

const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const NUMEROS: Record<string, number> = { um: 1, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, quinze: 15, vinte: 20, trinta: 30, sessenta: 60, noventa: 90 };
/** Estabelecimentos comuns escritos em minúsculas (o resto é reconhecido pela inicial maiúscula). */
const MARCAS = ['ifood', 'uber', 'carrefour', 'assai', 'atacadao', 'pao de acucar', 'amazon', 'mercado livre', 'shopee', 'magalu', 'drogasil', 'droga raia', 'mcdonalds', 'burger king', 'netflix', 'spotify', 'rappi', 'shein', 'americanas', 'renner', 'riachuelo', 'sabesp', 'enel', 'vivo', 'claro', 'tim'];
const NAO_ESTAB = new Set(['pix', 'cartao', 'cartão', 'credito', 'crédito', 'debito', 'débito', 'dinheiro', 'boleto', 'kofre', 'mck', 'hoje', 'ontem', 'mes', 'mês', 'ano', 'semana', 'categoria', 'total', 'média', 'media', ...MESES, 'março']);
const NAO_CARTAO = new Set(['de', 'do', 'da', 'credito', 'debito', 'que', 'e', 'no', 'na', 'nesse', 'neste', 'esse', 'este', 'mes', 'hoje', 'em', 'por', 'com', 'pago', 'pagas', 'pagos']);

type Achado = { pos: number; p: PeriodoBruto };

function periodosNoTexto(t: string, hoje: string): Achado[] {
  const anoAtual = Number(hoje.slice(0, 4));
  const out: Achado[] = [];
  const add = (re: RegExp, f: (m: RegExpExecArray) => PeriodoBruto | null) => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(t))) { const p = f(m); if (p && !out.some((a) => a.pos === m!.index)) out.push({ pos: m.index, p }); }
  };
  add(/\bhoje\b/g, () => ({ tipo: 'hoje' }));
  add(/\bontem\b/g, () => ({ tipo: 'ontem' }));
  add(/\bultim[oa]s? (\d{1,3}|[a-z]+) dias\b/g, (m) => { const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUMEROS[m[1]]; return n ? { tipo: 'ultimos_dias', dias: Math.min(366, Math.max(1, n)) } : null; });
  add(/\b(?:nos|ha|em) (\d{1,3}) dias\b/g, (m) => ({ tipo: 'ultimos_dias', dias: Math.min(366, Math.max(1, Number(m[1]))) }));
  add(/\bultima semana\b/g, () => ({ tipo: 'ultimos_dias', dias: 7 }));
  add(/\b(?:esta|essa|nesta|nessa|desta|dessa) semana\b|\bsemana atual\b/g, () => ({ tipo: 'semana_atual' }));
  add(/\b(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?: de (\d{4}))?\b/g,
    (m) => ({ tipo: 'mes', mes: MESES.indexOf(m[1]) + 1, ano: m[2] ? Number(m[2]) : null }));
  add(/\bmes (?:passado|anterior)\b|\bultimo mes\b/g, () => ({ tipo: 'mes_passado' }));
  add(/\b(?:este|esse|neste|nesse|deste|desse|no|do|o) mes\b(?! (?:passado|anterior))|\bmes atual\b/g, () => ({ tipo: 'mes_atual' }));
  add(/\b(?:este|esse|neste|nesse|deste|desse|no|do) ano\b|\bano atual\b/g, () => ({ tipo: 'ano' }));
  add(/\bano passado\b/g, () => ({ tipo: 'ano', ano: null, dias: -1 }));
  add(/\b(?:desde sempre|todo o periodo|todos os tempos|total geral)\b/g, () => ({ tipo: 'tudo' }));
  // Datas dd/mm(/aaaa): duas = intervalo; uma = aquele dia.
  const datas = [...t.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/g)];
  if (datas.length) {
    const ano = anoAtual;
    const iso = (m: RegExpMatchArray) => `${m[3] ?? ano}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    const a = iso(datas[0]); const b = datas[1] ? iso(datas[1]) : a;
    out.push({ pos: datas[0].index ?? 0, p: { tipo: 'intervalo', inicio: a, fim: b } });
  }
  // "ano passado" usa dias=-1 só como marca: troca pelo ano anterior.
  for (const a of out) if (a.p.tipo === 'ano' && a.p.dias === -1) { a.p = { tipo: 'ano', ano: anoAtual - 1 }; }
  // Ano solto ("em 2025") quando não veio junto de um mês.
  const anoSolto = /\b(?:em|de|no ano de) (20\d\d)\b/.exec(t);
  if (anoSolto && !out.some((a) => a.p.tipo === 'mes' && a.p.ano === Number(anoSolto[1]))) out.push({ pos: anoSolto.index, p: { tipo: 'ano', ano: Number(anoSolto[1]) } });
  return out.sort((x, y) => x.pos - y.pos);
}

const AGRUPAR: Array<[RegExp, NonNullable<IntencaoBruta['agruparPor']>]> = [
  [/\bpor categorias?\b|\bcada categoria\b/, 'categoria'],
  [/\bpor (?:forma(?:s)? de pagamento|forma|meio de pagamento)\b/, 'formaPagamento'],
  [/\bpor cart(?:ao|oes)\b|\bcada cartao\b/, 'cartao'],
  [/\bpor (?:estabelecimento|loja|lugar|local)s?\b|\bonde (?:mais )?gastei\b|\bonde eu (?:mais )?gastei\b/, 'estabelecimento'],
  [/\bpor mes\b|\bmes a mes\b|\bcada mes\b/, 'mes'],
  [/\bdia a dia\b|\bcada dia\b/, 'dia'],
];

export function interpretarPorRegras(pergunta: string, anteriores: IntencaoBruta[] = [], hoje: string = hojeSP()): IntencaoBruta {
  const original = String(pergunta ?? '').slice(0, 300);
  const t = ' ' + semAcento(original).replace(/[?!;:"()]/g, ' ').replace(/[.,](?!\d)/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  const vazio: IntencaoBruta = {
    tipo: 'consulta', metrica: 'soma', mediaPor: 'lancamento', periodo: null, compararCom: null, agruparPor: null,
    filtros: { categoria: null, formaPagamento: null, cartao: null, estabelecimento: null, status: 'todos' },
  };

  if (/\b(apague|apagar|apaga|exclua|excluir|exclui|delete|deletar|remova|remover|cadastre|cadastrar|lance|lancar|adicione|adicionar|edite|editar|altere|alterar|marque|marcar|quite|quitar|pague|transfira|transferir)\b/.test(t)) {
    return { ...vazio, tipo: 'fora_do_escopo' };
  }

  const prev = anteriores[0];
  const periodos = periodosNoTexto(t, hoje);

  // Métrica
  let metrica: IntencaoBruta['metrica'] | null = null;
  let mediaPor: IntencaoBruta['mediaPor'] = 'lancamento';
  let agruparPor: IntencaoBruta['agruparPor'] = null;
  const ehMedia = /\bmedias?\b/.test(t);
  if (/\bcompar\w*|\bdiferenca\b|\bversus\b|\bvs\b|\b(?:mes|semana|ano|hoje|ontem|janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro|atual) x\b/.test(t)) metrica = 'comparacao';
  else if (ehMedia) { metrica = 'media'; if (/\bdiaria\b|\bpor dia\b|\bao dia\b/.test(t)) mediaPor = 'dia'; }
  else if (/\b(?:maior|mais car[ao]|mais alt[ao])\b/.test(t)) metrica = 'maior';
  else if (/\b(?:menor|mais barat[ao])\b/.test(t)) metrica = 'menor';
  else {
    const g = AGRUPAR.find(([re]) => re.test(t));
    if (g) { metrica = 'agrupamento'; agruparPor = g[1]; }
    else if (/\bquant[oa]s\b|\bquantidade\b|\bnumero de\b/.test(t)) metrica = 'contagem';
  }

  // Filtros
  let status: 'pago' | 'pendente' | 'todos' | null = null;
  if (/\b(?:pendentes?|em aberto|a pagar|nao pag\w*|vencid\w*|atrasad\w*|falta pagar|abert[ao]s?|a vencer|vencer)\b/.test(t)) status = 'pendente';
  else if (/\b(?:pag[ao]s?|quitad[ao]s?|paguei)\b/.test(t)) status = 'pago';

  let formaPagamento: IntencaoBruta['filtros']['formaPagamento'] = null;
  if (/\bcredito\b/.test(t)) formaPagamento = 'credito';
  else if (/\bdebito\b/.test(t)) formaPagamento = 'debito';
  else if (/\bpix\b/.test(t)) formaPagamento = 'pix';
  else if (/\b(?:dinheiro|especie)\b/.test(t)) formaPagamento = 'dinheiro';
  else if (/\bboletos?\b/.test(t)) formaPagamento = 'boleto';

  let cartao: string | null = null;
  const mc = /\bcartao (?:do |da |de )?([a-z0-9]+)/.exec(t);
  if (mc && !NAO_CARTAO.has(mc[1]) && !MESES.includes(mc[1])) cartao = mc[1];
  if (!formaPagamento && !cartao && /\bcartao\b/.test(t) && !/\b(?:nesse|neste|desse|deste|mesmo) cartao\b/.test(t) && agruparPor !== 'cartao') formaPagamento = 'cartao';

  let estabelecimento: string | null = null;
  let semMarca = t;
  for (const mk of MARCAS) {
    if (new RegExp(`\\b${mk}\\b`).test(t)) { estabelecimento = mk; semMarca = t.replace(new RegExp(`\\b${mk}\\b`, 'g'), ' '); break; }
  }
  if (!estabelecimento) {
    const me = /\b(?:estabelecimento|loja)\s+([\wÀ-ú'&.-]+(?:\s+[A-ZÀ-Ú][\wÀ-ú'&.-]*)?)/i.exec(original);
    if (me && !NAO_ESTAB.has(semAcento(me[1]))) estabelecimento = me[1];
  }
  if (!estabelecimento) {
    const re = /\b(?:no|na|em|do|da|com o|com a|pelo|pela)\s+([A-ZÀ-Ú][\wÀ-ú'&-]*(?:\s+(?:de\s+)?[A-ZÀ-Ú][\wÀ-ú'&-]*)*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(original))) {
      const cand = m[1].trim();
      const n = semAcento(cand);
      if (NAO_ESTAB.has(n) || categoriaNoTexto(n) || MESES.includes(n)) continue;
      estabelecimento = cand; break;
    }
  }
  const categoria = categoriaNoTexto(semMarca);

  const temVerbo = /\b(?:gast\w*|despes\w*|pag\w*|contas|conta de|compr\w*|custo\w*|saiu|saidas?|lancamentos?|total|valor)\b/.test(t);
  const sinal = !!(metrica || periodos.length || status || formaPagamento || cartao || estabelecimento || categoria || temVerbo);
  const demonstrativo = /\b(?:nesse|nessa|neste|nesta|desse|dessa|deste|desta|mesmo|mesma|isso|entao)\b/.test(t);
  const seguimento = !!prev && prev.tipo === 'consulta' && (/^ e\b/.test(t) || demonstrativo || (!temVerbo && !metrica && t.trim().split(' ').length <= 5));

  if ((!sinal && !seguimento) || /\b(?:o que (?:voce|vc) (?:faz|sabe)|como (?:voce )?funciona|ajuda|help)\b/.test(t)) return { ...vazio, tipo: 'ajuda' };

  // "Qual a diferença?" sem período: compara os dois últimos períodos perguntados (ou o último com o anterior a ele).
  if (metrica === 'comparacao' && !periodos.length && prev) {
    const outro = anteriores[1]?.periodo;
    const mesmo = JSON.stringify(outro) === JSON.stringify(prev.periodo);
    return {
      ...prev, tipo: 'consulta', metrica: 'comparacao', agruparPor: null,
      periodo: prev.periodo, compararCom: outro && !mesmo ? outro : null,
      filtros: { ...prev.filtros, ...(status ? { status } : {}), ...(categoria ? { categoria } : {}), ...(formaPagamento ? { formaPagamento } : {}), ...(cartao ? { cartao } : {}), ...(estabelecimento ? { estabelecimento } : {}) },
    };
  }

  const base: IntencaoBruta = seguimento ? { ...prev, tipo: 'consulta', filtros: { ...prev.filtros } } : { ...vazio, filtros: { ...vazio.filtros } };
  if (metrica) { base.metrica = metrica; base.mediaPor = mediaPor; base.agruparPor = agruparPor; }
  if (base.metrica !== 'comparacao') base.compararCom = null;
  if (periodos.length) {
    base.periodo = periodos[0].p;
    if (periodos.length > 1) { base.compararCom = periodos[1].p; if (!metrica) base.metrica = 'comparacao'; }
    else if (seguimento) base.compararCom = null;
  }
  if (status) base.filtros.status = status;
  if (categoria) base.filtros.categoria = categoria;
  if (formaPagamento) { base.filtros.formaPagamento = formaPagamento; if (!cartao && seguimento) base.filtros.cartao = null; }
  if (cartao) base.filtros.cartao = cartao;
  if (estabelecimento) base.filtros.estabelecimento = estabelecimento;
  return base;
}
