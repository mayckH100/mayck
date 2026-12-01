/**
 * v1.62.0 — Salário bruto → descontos do empregado CLT (tabelas de 2026). Pedido do dono (30/11).
 * Fontes: INSS — Portaria Interministerial MPS/MF nº 13/2026 (faixas progressivas, teto R$ 8.475,55).
 *         IRRF — tabela progressiva mensal (Lei 15.191/2025) + redução da Lei 15.270/2025 (isenção até R$ 5.000,
 *         redução decrescente até R$ 7.350); dependente R$ 189,59; desconto simplificado R$ 607,20.
 *         FGTS — 8% depositado pelo empregador (não é desconto do salário; entra no custo da empresa).
 * Cálculo estimado: não considera horas extras, faltas, adicionais, pensão alimentícia, vale-transporte etc.
 * Valores em centavos. Para outro ano, acrescente uma entrada em TABELAS.
 */
export const TABELAS = {
  2026: {
    inss: [{ ate: 162100, aliq: 0.075 }, { ate: 290284, aliq: 0.09 }, { ate: 435427, aliq: 0.12 }, { ate: 847555, aliq: 0.14 }],
    irrf: [{ ate: 242880, aliq: 0, ded: 0 }, { ate: 282665, aliq: 0.075, ded: 18216 }, { ate: 375105, aliq: 0.15, ded: 39416 }, { ate: 466468, aliq: 0.225, ded: 67549 }, { ate: Infinity, aliq: 0.275, ded: 90873 }],
    dependente: 18959, simplificado: 60720,
    reducao: { isentoAte: 500000, ate: 735000, a: 97862, b: 0.133145 },
    fgts: 0.08,
  },
} as const;
export type AnoTabela = keyof typeof TABELAS;
export const ANO_PADRAO: AnoTabela = 2026;

export type Folha = {
  brutoCents: number; inssCents: number; irrfCents: number; outrosCents: number; liquidoCents: number;
  fgtsCents: number; custoEmpresaCents: number; baseIrrfCents: number; usouSimplificado: boolean; reducaoIrrfCents: number; ano: AnoTabela;
};

export function inss(brutoCents: number, ano: AnoTabela = ANO_PADRAO): number {
  let total = 0, de = 0;
  for (const f of TABELAS[ano].inss) {
    if (brutoCents <= de) break;
    total += (Math.min(brutoCents, f.ate) - de) * f.aliq;
    de = f.ate;
  }
  return Math.round(total);
}

export function calcularFolha(i: { brutoCents: number; dependentes?: number; outrosDescontosCents?: number; ano?: AnoTabela }): Folha {
  const ano = i.ano ?? ANO_PADRAO; const t = TABELAS[ano];
  const bruto = Math.max(0, Math.round(i.brutoCents)); const deps = Math.max(0, Math.floor(i.dependentes ?? 0));
  const outros = Math.max(0, Math.round(i.outrosDescontosCents ?? 0));
  const vInss = inss(bruto, ano);
  const legais = vInss + deps * t.dependente;
  const usouSimplificado = t.simplificado > legais;
  const base = Math.max(0, bruto - Math.max(legais, t.simplificado));
  const faixa = t.irrf.find((f) => base <= f.ate)!;
  const bruto_ir = Math.max(0, Math.round(base * faixa.aliq - faixa.ded));
  const r = t.reducao;
  const reducao = bruto <= r.isentoAte ? bruto_ir : bruto <= r.ate ? Math.max(0, Math.round(r.a - r.b * bruto)) : 0;
  const vIrrf = Math.max(0, bruto_ir - Math.min(reducao, bruto_ir));
  const fgts = Math.round(bruto * t.fgts);
  return {
    brutoCents: bruto, inssCents: vInss, irrfCents: vIrrf, outrosCents: outros, liquidoCents: bruto - vInss - vIrrf - outros,
    fgtsCents: fgts, custoEmpresaCents: bruto + fgts, baseIrrfCents: base, usouSimplificado, reducaoIrrfCents: Math.min(reducao, bruto_ir), ano,
  };
}

/**
 * Pagamento em duas datas (pedido do dono, 30/11): adiantamento = % do bruto (sem descontos, como é praxe no "vale"),
 * saldo = líquido − adiantamento, pago no outro dia. pct = 0 → tudo numa data só.
 */
export function dividirPagamento(f: Pick<Folha, 'brutoCents' | 'liquidoCents'>, pct: number, dia1: number | null, dia2: number | null) {
  const p = Math.min(100, Math.max(0, Math.round(pct)));
  if (!p || !dia1) return [{ dia: dia2 ?? dia1 ?? 5, valorCents: f.liquidoCents, tipo: 'SALARIO' as const }];
  const adiantamento = Math.min(Math.round((f.brutoCents * p) / 100), Math.max(0, f.liquidoCents));
  return [
    { dia: dia1, valorCents: adiantamento, tipo: 'ADIANTAMENTO' as const },
    { dia: dia2 ?? 5, valorCents: f.liquidoCents - adiantamento, tipo: 'SALDO' as const },
  ];
}
