/**
 * Tabelas da folha de pagamento usadas no cálculo do salário líquido (Fontes de renda → "a partir do salário bruto").
 *
 * ATUALIZAÇÃO ANUAL: copie o bloco do ano, troque os valores pelos da nova portaria do INSS e da nova tabela da Receita,
 * registre o novo ano em TABELAS_FOLHA e ajuste ANO_VIGENTE. Valores em CENTAVOS; alíquotas em pontos-base (1% = 100).
 * Os testes em src/lib/__tests__/salario.test.ts conferem os exemplos oficiais.
 */
export interface FaixaInss { ateCents: number; aliquotaBp: number }
export interface FaixaIrrf { ateCents: number | null; aliquotaBp: number; parcelaDeduzirCents: number }
export interface TabelasFolha {
  ano: number;
  inss: { faixas: FaixaInss[]; fonte: string };
  irrf: {
    faixas: FaixaIrrf[];
    deducaoDependenteCents: number;
    descontoSimplificadoCents: number;
    /** Redução mensal (Lei 15.270/2025): até `isencaoAteCents` zera o imposto (limitado a `reducaoMaxCents`);
     *  até `reducaoAteCents` reduz `reducaoBaseCents − fator × rendimento tributável`; acima, sem redução. */
    reducao: { isencaoAteCents: number; reducaoMaxCents: number; reducaoAteCents: number; reducaoBaseCents: number; fatorPorMilhao: number } | null;
    fontes: string[];
  };
  fgtsBp: number;
  valeTransporteBp: number;
}

export const TABELAS_2026: TabelasFolha = {
  ano: 2026,
  inss: {
    // Empregado, doméstico e avulso — competência janeiro/2026 (Portaria Interministerial MPS/MF nº 13, de 09/01/2026).
    // Progressiva: cada alíquota incide só sobre a parte do salário dentro da faixa; teto R$ 8.475,55 (máx. R$ 988,09).
    faixas: [
      { ateCents: 162100, aliquotaBp: 750 }, // até R$ 1.621,00 — 7,5%
      { ateCents: 290284, aliquotaBp: 900 }, // até R$ 2.902,84 — 9%
      { ateCents: 435427, aliquotaBp: 1200 }, // até R$ 4.354,27 — 12%
      { ateCents: 847555, aliquotaBp: 1400 }, // até R$ 8.475,55 — 14% (teto)
    ],
    fonte: 'https://www.gov.br/inss/pt-br/direitos-e-deveres/inscricao-e-contribuicao/tabela-de-contribuicao-mensal',
  },
  irrf: {
    // Tabela progressiva mensal (inalterada desde maio/2025) + redução da Lei 15.270/2025, a partir de janeiro/2026.
    faixas: [
      { ateCents: 242880, aliquotaBp: 0, parcelaDeduzirCents: 0 }, // até R$ 2.428,80 — isento
      { ateCents: 282665, aliquotaBp: 750, parcelaDeduzirCents: 18216 }, // até R$ 2.826,65 — 7,5% − R$ 182,16
      { ateCents: 375105, aliquotaBp: 1500, parcelaDeduzirCents: 39416 }, // até R$ 3.751,05 — 15% − R$ 394,16
      { ateCents: 466468, aliquotaBp: 2250, parcelaDeduzirCents: 67549 }, // até R$ 4.664,68 — 22,5% − R$ 675,49
      { ateCents: null, aliquotaBp: 2750, parcelaDeduzirCents: 90873 }, // acima — 27,5% − R$ 908,73
    ],
    deducaoDependenteCents: 18959, // R$ 189,59 por dependente
    descontoSimplificadoCents: 60720, // R$ 607,20 (25% de R$ 2.428,80), substitui TODAS as deduções legais
    reducao: { isencaoAteCents: 500000, reducaoMaxCents: 31289, reducaoAteCents: 735000, reducaoBaseCents: 97862, fatorPorMilhao: 133145 },
    fontes: [
      'https://www.gov.br/fazenda/pt-br/assuntos/noticias/2026/janeiro/receita-divulga-nova-tabela-do-irpf-com-as-mudancas-apos-isencao-para-quem-ganha-ate-r-5-mil',
      'https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/tabelas/2026/exemplos-de-aplicacao-da-lei-15-270-2025',
      'https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/lei/l15270.htm',
    ],
  },
  fgtsBp: 800, // 8%, depositado pela empresa (Lei 8.036/1990) — não sai do salário
  valeTransporteBp: 600, // até 6% do salário-base (Lei 7.418/1985, art. 4º, parágrafo único)
};

export const TABELAS_FOLHA: Record<number, TabelasFolha> = { 2026: TABELAS_2026 };
export const ANO_VIGENTE = 2026;
/** Tabela do ano pedido; sem tabela daquele ano, usa a mais recente cadastrada. */
export function tabelasDoAno(ano = ANO_VIGENTE): TabelasFolha {
  return TABELAS_FOLHA[ano] ?? TABELAS_FOLHA[Math.max(...Object.keys(TABELAS_FOLHA).map(Number))];
}
