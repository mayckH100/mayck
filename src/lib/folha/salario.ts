import { tabelasDoAno, type TabelasFolha } from './tabelas';

/**
 * Salário líquido a partir do bruto (CLT), calculado só no aparelho: nada disto vai para o servidor.
 *  Bruto − INSS − IRRF − descontos da empresa = Líquido. FGTS é só informativo (depositado pela empresa).
 * Tudo em centavos inteiros; alíquotas em pontos-base. Tabelas em ./tabelas.ts (uma por ano).
 */

export type DescontoTipo = 'vt' | 'combustivel' | 'refeicao' | 'saude' | 'odonto' | 'pensao' | 'consignado' | 'sindical' | 'outro';
export const DESCONTO_NOMES: Record<DescontoTipo, string> = {
  vt: 'Vale-transporte',
  combustivel: 'Vale/auxílio-combustível',
  refeicao: 'Vale-refeição/alimentação',
  saude: 'Plano de saúde',
  odonto: 'Plano odontológico',
  pensao: 'Pensão alimentícia (judicial)',
  consignado: 'Consignado/empréstimo',
  sindical: 'Contribuição sindical',
  outro: 'Outro',
};
export const DESCONTO_ORDEM: DescontoTipo[] = ['vt', 'combustivel', 'refeicao', 'saude', 'odonto', 'pensao', 'consignado', 'sindical', 'outro'];

/** Um desconto da empresa. VT usa `beneficioCents` (quanto recebe de vale); os demais, valor fixo OU % do salário bruto. */
export interface DescontoInput {
  tipo: DescontoTipo;
  ativo: boolean;
  modo?: 'fixo' | 'percentual';
  valorCents?: number;
  /** Percentual em pontos-base (6% = 600). */
  percentualBp?: number;
  /** Vale-transporte: valor do benefício recebido no mês. */
  beneficioCents?: number;
  /** Nome livre (para "Outro"). */
  nome?: string;
}

export interface SalarioInput {
  brutoCents: number;
  dependentes?: number;
  descontos?: DescontoInput[];
  ano?: number;
}

export interface DescontoLinha { tipo: DescontoTipo; nome: string; valorCents: number; detalhe: string; deduzIrrf: boolean }
export interface IrrfDetalhe {
  baseCents: number;
  deducao: 'simplificado' | 'legal';
  deducaoCents: number;
  deducoesLegaisCents: number;
  impostoTabelaCents: number;
  reducaoCents: number;
  irrfCents: number;
  aliquotaBp: number;
}
export interface SalarioResultado {
  ano: number;
  brutoCents: number;
  inssCents: number;
  irrf: IrrfDetalhe;
  dependentes: number;
  descontos: DescontoLinha[];
  totalDescontosEmpresaCents: number;
  totalDescontosCents: number;
  liquidoCents: number;
  fgtsCents: number;
}

const pct = (cents: number, bp: number) => Math.round((cents * bp) / 10000);
const brlBp = (bp: number) => `${(bp / 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`;

/** INSS do empregado: progressivo por faixas até o teto. Soma exata das faixas, arredondada no fim (como a tabela oficial). */
export function calcularInss(brutoCents: number, t: TabelasFolha = tabelasDoAno()): number {
  let anterior = 0;
  let acumulado = 0; // centavos × pontos-base
  for (const f of t.inss.faixas) {
    if (brutoCents <= anterior) break;
    acumulado += (Math.min(brutoCents, f.ateCents) - anterior) * f.aliquotaBp;
    anterior = f.ateCents;
  }
  return Math.round(acumulado / 10000);
}

/**
 * IRRF mensal: base = rendimento − maior entre (INSS + dependentes + pensão judicial) e o desconto simplificado;
 * imposto pela tabela progressiva; depois a redução da Lei 15.270/2025, que olha o RENDIMENTO tributável (não a base)
 * e é limitada ao imposto calculado.
 */
export function calcularIrrf(rendimentoCents: number, o: { inssCents: number; dependentes?: number; pensaoCents?: number }, t: TabelasFolha = tabelasDoAno()): IrrfDetalhe {
  const legal = o.inssCents + Math.max(0, o.dependentes ?? 0) * t.irrf.deducaoDependenteCents + (o.pensaoCents ?? 0);
  const simplificado = t.irrf.descontoSimplificadoCents;
  const usaSimplificado = simplificado > legal;
  const deducaoCents = usaSimplificado ? simplificado : legal;
  const baseCents = Math.max(0, rendimentoCents - deducaoCents);
  const faixa = t.irrf.faixas.find((f) => f.ateCents === null || baseCents <= f.ateCents)!;
  const impostoTabelaCents = Math.max(0, Math.round((baseCents * faixa.aliquotaBp) / 10000) - faixa.parcelaDeduzirCents);
  let reducao = 0;
  const r = t.irrf.reducao;
  if (r) {
    if (rendimentoCents <= r.isencaoAteCents) reducao = r.reducaoMaxCents;
    else if (rendimentoCents <= r.reducaoAteCents) reducao = Math.max(0, r.reducaoBaseCents - Math.round((rendimentoCents * r.fatorPorMilhao) / 1_000_000));
  }
  const reducaoCents = Math.min(reducao, impostoTabelaCents);
  return {
    baseCents, deducao: usaSimplificado ? 'simplificado' : 'legal', deducaoCents, deducoesLegaisCents: legal,
    impostoTabelaCents, reducaoCents, irrfCents: impostoTabelaCents - reducaoCents, aliquotaBp: faixa.aliquotaBp,
  };
}

/** Valor de um desconto da empresa (0 se desligado). Vale-transporte: menor entre 6% do salário-base e o benefício recebido. */
export function calcularDesconto(d: DescontoInput, brutoCents: number, t: TabelasFolha = tabelasDoAno()): DescontoLinha | null {
  if (!d.ativo) return null;
  const nome = d.tipo === 'outro' ? (d.nome?.trim() || DESCONTO_NOMES.outro) : DESCONTO_NOMES[d.tipo];
  const deduzIrrf = d.tipo === 'pensao';
  if (d.tipo === 'vt') {
    const seis = pct(brutoCents, t.valeTransporteBp);
    const beneficio = Math.max(0, d.beneficioCents ?? 0);
    const valor = Math.min(seis, beneficio);
    return { tipo: 'vt', nome, valorCents: valor, detalhe: beneficio < seis ? `limitado ao benefício recebido` : `${brlBp(t.valeTransporteBp)} do salário-base`, deduzIrrf };
  }
  if (d.modo === 'percentual') {
    const bp = Math.max(0, Math.min(10000, d.percentualBp ?? 0));
    return { tipo: d.tipo, nome, valorCents: pct(brutoCents, bp), detalhe: `${brlBp(bp)} do salário bruto`, deduzIrrf };
  }
  return { tipo: d.tipo, nome, valorCents: Math.max(0, d.valorCents ?? 0), detalhe: 'valor fixo', deduzIrrf };
}

export function calcularSalario(input: SalarioInput): SalarioResultado {
  const t = tabelasDoAno(input.ano);
  const brutoCents = Math.max(0, Math.round(input.brutoCents));
  const dependentes = Math.max(0, Math.floor(input.dependentes ?? 0));
  const descontos = (input.descontos ?? [])
    .map((d) => calcularDesconto(d, brutoCents, t))
    .filter((d): d is DescontoLinha => !!d && d.valorCents > 0);
  const inssCents = calcularInss(brutoCents, t);
  const pensaoCents = descontos.filter((d) => d.deduzIrrf).reduce((s, d) => s + d.valorCents, 0);
  const irrf = calcularIrrf(brutoCents, { inssCents, dependentes, pensaoCents }, t);
  const totalDescontosEmpresaCents = descontos.reduce((s, d) => s + d.valorCents, 0);
  const totalDescontosCents = inssCents + irrf.irrfCents + totalDescontosEmpresaCents;
  return {
    ano: t.ano, brutoCents, inssCents, irrf, dependentes, descontos, totalDescontosEmpresaCents, totalDescontosCents,
    liquidoCents: brutoCents - totalDescontosCents, fgtsCents: pct(brutoCents, t.fgtsBp),
  };
}
