import type { Bill, Installment, PaymentMethod } from '../db';
import { PAYMENT_METHOD_LABEL } from '../db';
import { dayNumber, formatBR, monthLabel } from '../dates';
import { formatBRL } from '../money';

/**
 * 2.10.0 — MCK Kofre IA: cálculo e resposta. O servidor devolve a intenção já validada (período em datas
 * absolutas, fuso America/Sao_Paulo); aqui o app calcula sobre os dados REAIS do aparelho (contas e parcelas da
 * própria pessoa e do grupo que ela compartilha), sempre em centavos inteiros. O texto é montado só com os números
 * calculados aqui — nada vem da IA. Funções puras: testadas sem navegador.
 *
 * Lançamento = parcela de uma conta (despesa). Data = vencimento (nas despesas por comprovante/extrato, a data da
 * compra). Status: pago (parcela quitada) ou pendente (em aberto/parcial; vale o que falta pagar).
 */

export type Metrica = 'soma' | 'media' | 'contagem' | 'maior' | 'menor' | 'comparacao' | 'agrupamento';
export type Agrupar = 'categoria' | 'formaPagamento' | 'estabelecimento' | 'cartao' | 'mes' | 'dia';
export type FormaIA = PaymentMethod | 'cartao';
export interface PeriodoIA { inicio: string | null; fim: string | null; rotulo: string }
export interface FiltrosIA {
  categoria: string | null;
  formaPagamento: FormaIA | null;
  cartao: string | null;
  estabelecimento: string | null;
  status: 'pago' | 'pendente' | 'todos';
}
export interface IntencaoIA {
  tipo: 'consulta' | 'ajuda' | 'fora_do_escopo';
  metrica: Metrica;
  mediaPor: 'lancamento' | 'dia';
  periodo: PeriodoIA;
  comparacao: PeriodoIA | null;
  filtros: FiltrosIA;
  agruparPor: Agrupar | null;
  hoje: string;
}

export interface LancamentoIA {
  data: string;
  /** Valor da parcela. */
  valorCents: number;
  /** Quanto falta pagar (0 se paga). */
  abertoCents: number;
  pago: boolean;
  descricao: string;
  categoria: string | null;
  forma: PaymentMethod | null;
  banco: string | null;
  estabelecimento: string | null;
}

export function montarLancamentos(bills: Bill[], installments: Installment[]): LancamentoIA[] {
  const porId = new Map(bills.map((b) => [b.id, b]));
  const out: LancamentoIA[] = [];
  for (const it of installments) {
    const b = porId.get(it.billId);
    if (!b || !Number.isInteger(it.amountCents) || !it.dueDate) continue;
    const pagoCents = it.paidCents ?? (it.paid ? it.amountCents : 0);
    out.push({
      data: it.dueDate,
      valorCents: it.amountCents,
      abertoCents: it.paid ? 0 : Math.max(0, it.amountCents - pagoCents),
      pago: it.paid === 1,
      descricao: b.description || it.description || 'Conta',
      categoria: b.category ?? null,
      forma: b.paymentMethod ?? null,
      banco: b.bankName ?? null,
      estabelecimento: b.merchant ?? null,
    });
  }
  return out;
}

const norm = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const contem = (onde: Array<string | null | undefined>, oque: string) => { const q = norm(oque); return !!q && onde.some((x) => norm(x).includes(q)); };

export function filtrar(lancs: LancamentoIA[], p: PeriodoIA, f: FiltrosIA): LancamentoIA[] {
  return lancs.filter((l) => {
    if (p.inicio && l.data < p.inicio) return false;
    if (p.fim && l.data > p.fim) return false;
    if (f.status === 'pago' && !l.pago) return false;
    if (f.status === 'pendente' && (l.pago || l.abertoCents <= 0)) return false;
    if (f.categoria && norm(l.categoria) !== norm(f.categoria)) return false;
    if (f.formaPagamento === 'cartao') { if (!(l.forma === 'credito' || l.forma === 'debito' || l.categoria === 'Cartão')) return false; }
    else if (f.formaPagamento && l.forma !== f.formaPagamento) return false;
    if (f.cartao && !contem([l.banco, l.descricao, l.estabelecimento], f.cartao)) return false;
    if (f.estabelecimento && !contem([l.estabelecimento, l.descricao], f.estabelecimento)) return false;
    return true;
  });
}

/** Valor que conta: nas pendentes, o que falta pagar; no resto, o valor da parcela. */
const valor = (l: LancamentoIA, f: FiltrosIA) => (f.status === 'pendente' ? l.abertoCents : l.valorCents);
const soma = (ls: LancamentoIA[], f: FiltrosIA) => ls.reduce((s, l) => s + valor(l, f), 0);
/** Divisão inteira arredondada (meio para cima), sem ponto flutuante. */
export const divCents = (a: number, b: number) => (b <= 0 ? 0 : Math.floor((2 * a + b) / (2 * b)));

export type Resultado =
  | { tipo: 'vazio' }
  | { tipo: 'soma'; total: number; n: number; pagos: number; abertos: number }
  | { tipo: 'media'; total: number; n: number; media: number; dias?: number }
  | { tipo: 'contagem'; total: number; n: number }
  | { tipo: 'extremo'; total: number; n: number; item: LancamentoIA; valor: number; qual: 'maior' | 'menor' }
  | { tipo: 'comparacao'; a: { total: number; n: number }; b: { total: number; n: number }; diferenca: number; percentual: string | null }
  | { tipo: 'agrupamento'; total: number; n: number; grupos: Array<{ nome: string; total: number; n: number }> };

const chaveGrupo = (l: LancamentoIA, por: Agrupar): string => {
  switch (por) {
    case 'categoria': return l.categoria || 'Sem categoria';
    case 'formaPagamento': return l.forma ? PAYMENT_METHOD_LABEL[l.forma] : 'Não informada';
    case 'cartao': return l.forma === 'credito' || l.forma === 'debito' ? `${PAYMENT_METHOD_LABEL[l.forma]}${l.banco ? ` · ${l.banco}` : ''}` : l.categoria === 'Cartão' ? `Fatura · ${l.descricao}` : 'Sem cartão';
    case 'estabelecimento': return l.estabelecimento || l.descricao;
    case 'mes': return monthLabel(l.data.slice(0, 7));
    case 'dia': return formatBR(l.data);
  }
};

/** Percentual com 1 casa, em inteiros: (a-b)/b. */
export function percentual(a: number, b: number): string | null {
  if (b <= 0) return null;
  const milesimos = divCents(Math.abs(a - b) * 1000, b);
  const s = `${Math.floor(milesimos / 10)},${milesimos % 10}%`;
  return a >= b ? `+${s}` : `-${s}`;
}

export function calcular(intencao: IntencaoIA, lancs: LancamentoIA[]): Resultado {
  const f = intencao.filtros;
  const sel = filtrar(lancs, intencao.periodo, f);
  if (intencao.metrica === 'comparacao' && intencao.comparacao) {
    const outro = filtrar(lancs, intencao.comparacao, f);
    if (!sel.length && !outro.length) return { tipo: 'vazio' };
    const a = { total: soma(sel, f), n: sel.length }; const b = { total: soma(outro, f), n: outro.length };
    return { tipo: 'comparacao', a, b, diferenca: a.total - b.total, percentual: percentual(a.total, b.total) };
  }
  if (!sel.length) return { tipo: 'vazio' };
  const total = soma(sel, f); const n = sel.length;
  switch (intencao.metrica) {
    case 'media': {
      if (intencao.mediaPor === 'dia' && intencao.periodo.inicio && intencao.periodo.fim) {
        const fim = intencao.periodo.fim > intencao.hoje && intencao.periodo.inicio <= intencao.hoje ? intencao.hoje : intencao.periodo.fim;
        const dias = dayNumber(fim) - dayNumber(intencao.periodo.inicio) + 1;
        return { tipo: 'media', total, n, media: divCents(total, dias), dias };
      }
      return { tipo: 'media', total, n, media: divCents(total, n) };
    }
    case 'contagem': return { tipo: 'contagem', total, n };
    case 'maior': case 'menor': {
      const ord = [...sel].sort((x, y) => (intencao.metrica === 'maior' ? valor(y, f) - valor(x, f) : valor(x, f) - valor(y, f)) || x.data.localeCompare(y.data));
      return { tipo: 'extremo', total, n, item: ord[0], valor: valor(ord[0], f), qual: intencao.metrica };
    }
    case 'agrupamento': {
      const por = intencao.agruparPor ?? 'categoria';
      const m = new Map<string, { nome: string; total: number; n: number }>();
      for (const l of sel) {
        const k = chaveGrupo(l, por);
        const g = m.get(k) ?? { nome: k, total: 0, n: 0 };
        g.total += valor(l, f); g.n += 1; m.set(k, g);
      }
      const grupos = [...m.values()].sort((x, y) => (por === 'mes' || por === 'dia' ? 0 : y.total - x.total) || x.nome.localeCompare(y.nome));
      return { tipo: 'agrupamento', total, n, grupos };
    }
    default:
      return { tipo: 'soma', total, n, pagos: sel.filter((l) => l.pago).reduce((s, l) => s + l.valorCents, 0), abertos: sel.reduce((s, l) => s + l.abertoCents, 0) };
  }
}

// ---------- texto da resposta ----------
const FORMA_TXT: Record<FormaIA, string> = { ...PAYMENT_METHOD_LABEL, cartao: 'Cartão (crédito ou débito)' };
export function descreverFiltros(f: FiltrosIA): string {
  const p: string[] = [];
  if (f.status === 'pago') p.push('pagas');
  if (f.status === 'pendente') p.push('em aberto');
  if (f.categoria) p.push(`categoria ${f.categoria}`);
  if (f.formaPagamento) p.push(FORMA_TXT[f.formaPagamento]);
  if (f.cartao) p.push(`cartão "${f.cartao}"`);
  if (f.estabelecimento) p.push(`estabelecimento "${f.estabelecimento}"`);
  return p.length ? p.join(' · ') : 'nenhum (todas as despesas)';
}
const lanc = (n: number) => `${n} ${n === 1 ? 'lançamento' : 'lançamentos'}`;

export function montarResposta(intencao: IntencaoIA, r: Resultado): string {
  const per = intencao.periodo.rotulo;
  const filtro = `Filtro: ${descreverFiltros(intencao.filtros)}.`;
  if (r.tipo === 'vazio') {
    const quando = intencao.comparacao ? `${per} nem em ${intencao.comparacao.rotulo}` : per;
    return `Não encontrei registros de despesas no período: ${quando}.\n${filtro}`;
  }
  const base = (total: number, n: number) => `Total: ${formatBRL(total)} · ${lanc(n)} · Período: ${per}.\n${filtro}`;
  switch (r.tipo) {
    case 'soma': {
      const det = intencao.filtros.status === 'todos' && r.abertos > 0 ? `\nJá pago: ${formatBRL(r.pagos)} · Em aberto: ${formatBRL(r.abertos)}.` : '';
      return `${base(r.total, r.n)}${det}`;
    }
    case 'media':
      return r.dias != null
        ? `Média diária: ${formatBRL(r.media)} (${r.dias} ${r.dias === 1 ? 'dia' : 'dias'}).\n${base(r.total, r.n)}`
        : `Média por lançamento: ${formatBRL(r.media)}.\n${base(r.total, r.n)}`;
    case 'contagem':
      return `Você tem ${lanc(r.n)}.\n${base(r.total, r.n)}`;
    case 'extremo':
      return `${r.qual === 'maior' ? 'Maior' : 'Menor'} despesa: ${r.item.descricao} — ${formatBRL(r.valor)} em ${formatBR(r.item.data)}${r.item.pago ? ' (paga)' : ' (em aberto)'}.\n${base(r.total, r.n)}`;
    case 'comparacao': {
      const b = intencao.comparacao!;
      const dif = r.diferenca === 0 ? 'mesmo valor' : `${r.diferenca > 0 ? 'a mais' : 'a menos'}: ${formatBRL(Math.abs(r.diferenca))}${r.percentual ? ` (${r.percentual})` : ''}`;
      return `${per}: ${formatBRL(r.a.total)} (${lanc(r.a.n)})\n${b.rotulo}: ${formatBRL(r.b.total)} (${lanc(r.b.n)})\nDiferença — ${dif}.\n${filtro}`;
    }
    case 'agrupamento': {
      const top = r.grupos.slice(0, 8).map((g) => `• ${g.nome}: ${formatBRL(g.total)} (${lanc(g.n)})`);
      const resto = r.grupos.slice(8);
      if (resto.length) top.push(`• Outros (${resto.length}): ${formatBRL(resto.reduce((s, g) => s + g.total, 0))}`);
      return `${top.join('\n')}\n${base(r.total, r.n)}`;
    }
  }
}

export const RESPOSTA_AJUDA = 'Sou a MCK Kofre IA. Respondo perguntas sobre as suas despesas, por exemplo:\n• Quanto gastei este mês?\n• Quanto gastei com alimentação em novembro?\n• Qual foi minha maior despesa?\n• Compare este mês com o anterior.\n• Quais contas estão pendentes?\nEu só consulto: não crio, altero nem apago nada.';
export const RESPOSTA_SO_LEITURA = 'Eu só consulto e analiso as suas despesas: não crio, altero, pago nem apago nada. Para isso, use as telas do app (Contas, Nova, Mais).';
