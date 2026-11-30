import { describe, it, expect } from 'vitest';
import { calcularDesconto, calcularInss, calcularIrrf, calcularSalario } from '../folha/salario';
import { TABELAS_2026 } from '../folha/tabelas';

describe('INSS 2026 (Portaria Interministerial MPS/MF nº 13/2026)', () => {
  it('faixas progressivas e teto', () => {
    expect(calcularInss(100000)).toBe(7500); // R$ 1.000 × 7,5%
    expect(calcularInss(162100)).toBe(12158); // salário mínimo: R$ 121,58
    expect(calcularInss(250000)).toBe(20069); // 121,575 + 879,00 × 9% = 200,685
    expect(calcularInss(300000)).toBe(24860); // R$ 3.000 → R$ 248,60 (= 12% − R$ 111,40)
    expect(calcularInss(847555)).toBe(98809); // teto: R$ 988,09
    expect(calcularInss(1000000)).toBe(98809); // acima do teto não aumenta
    expect(calcularInss(0)).toBe(0);
  });
});

describe('IRRF 2026 com a redução da Lei 15.270/2025 (exemplos oficiais da Receita Federal)', () => {
  // https://www.gov.br/receitafederal/pt-br/assuntos/meu-imposto-de-renda/tabelas/2026/exemplos-de-aplicacao-da-lei-15-270-2025
  it('Exemplo 1: R$ 3.036,00 − R$ 607,20 → base R$ 2.428,80 (a página oficial escreve 2.428,00), isento', () => {
    const r = calcularIrrf(303600, { inssCents: 25773 });
    expect(r).toMatchObject({ deducao: 'simplificado', baseCents: 242880, impostoTabelaCents: 0, irrfCents: 0 });
  });
  it('Exemplo 2: R$ 4.000,00 → R$ 114,76 pela tabela, zerado pela redução', () => {
    const r = calcularIrrf(400000, { inssCents: 37341 });
    expect(r).toMatchObject({ baseCents: 339280, impostoTabelaCents: 11476, reducaoCents: 11476, irrfCents: 0 });
  });
  it('Exemplo 3: R$ 5.000,00 → R$ 312,89 pela tabela, zerado', () => {
    const r = calcularIrrf(500000, { inssCents: 50960 });
    expect(r).toMatchObject({ baseCents: 439280, impostoTabelaCents: 31289, reducaoCents: 31289, irrfCents: 0 });
  });
  it('Exemplo 4: R$ 6.000,00 com deduções legais → R$ 562,63 − R$ 179,75 = R$ 382,88', () => {
    const r = calcularIrrf(600000, { inssCents: 64960 });
    expect(r).toMatchObject({ deducao: 'legal', baseCents: 535040, impostoTabelaCents: 56263, reducaoCents: 17975, irrfCents: 38288 });
  });
  it('Exemplo 5: R$ 7.607,20 sem deduções → R$ 1.016,27, sem redução (olha o rendimento, não a base)', () => {
    const r = calcularIrrf(760720, { inssCents: 0 });
    expect(r).toMatchObject({ baseCents: 700000, impostoTabelaCents: 101627, reducaoCents: 0, irrfCents: 101627 });
  });
  it('dependentes entram nas deduções legais (R$ 189,59 cada)', () => {
    const r = calcularIrrf(600000, { inssCents: 64960, dependentes: 2 });
    expect(r.deducoesLegaisCents).toBe(64960 + 2 * 18959);
    expect(r).toMatchObject({ baseCents: 497122, impostoTabelaCents: 45836, irrfCents: 45836 - 17975 });
  });
  it('acima de R$ 7.350,00 não há redução; na fronteira a redução é zero', () => {
    expect(calcularIrrf(735000, { inssCents: 0 }).reducaoCents).toBe(Math.max(0, 97862 - Math.round(735000 * 0.133145)));
    expect(calcularIrrf(735001, { inssCents: 0 }).reducaoCents).toBe(0);
  });
});

describe('salário líquido a partir do bruto', () => {
  it('R$ 6.000,00 sem dependentes: INSS R$ 641,51, IRRF R$ 385,10, FGTS R$ 480,00', () => {
    const r = calcularSalario({ brutoCents: 600000 });
    expect(r.inssCents).toBe(64151);
    expect(r.irrf).toMatchObject({ deducao: 'legal', impostoTabelaCents: 56485, reducaoCents: 17975, irrfCents: 38510 });
    expect(r.fgtsCents).toBe(48000);
    expect(r.liquidoCents).toBe(600000 - 64151 - 38510);
    expect(r.ano).toBe(2026);
  });

  it('até R$ 5.000,00 não tem IRRF', () => {
    const r = calcularSalario({ brutoCents: 500000 });
    expect(r.irrf.irrfCents).toBe(0);
    expect(r.liquidoCents).toBe(500000 - calcularInss(500000));
  });

  it('salário mínimo: só INSS de R$ 121,58', () => {
    const r = calcularSalario({ brutoCents: 162100 });
    expect(r).toMatchObject({ inssCents: 12158, liquidoCents: 162100 - 12158, fgtsCents: 12968 });
    expect(r.irrf.irrfCents).toBe(0);
  });

  it('vale-transporte: menor entre 6% do salário-base e o benefício recebido', () => {
    expect(calcularDesconto({ tipo: 'vt', ativo: true, beneficioCents: 22000 }, 300000)!.valorCents).toBe(18000); // 6% = 180
    const lim = calcularDesconto({ tipo: 'vt', ativo: true, beneficioCents: 15000 }, 300000)!;
    expect(lim.valorCents).toBe(15000);
    expect(lim.detalhe).toContain('limitado');
    expect(calcularDesconto({ tipo: 'vt', ativo: false, beneficioCents: 15000 }, 300000)).toBeNull();
  });

  it('descontos fixos ou percentuais aparecem no demonstrativo e não mexem no IRRF (exceto pensão)', () => {
    const base = calcularSalario({ brutoCents: 600000 });
    const r = calcularSalario({
      brutoCents: 600000,
      descontos: [
        { tipo: 'vt', ativo: true, beneficioCents: 40000 },
        { tipo: 'combustivel', ativo: true, modo: 'percentual', percentualBp: 250 },
        { tipo: 'refeicao', ativo: true, modo: 'fixo', valorCents: 5000 },
        { tipo: 'saude', ativo: true, modo: 'fixo', valorCents: 25000 },
        { tipo: 'odonto', ativo: true, modo: 'fixo', valorCents: 1990 },
        { tipo: 'consignado', ativo: true, modo: 'fixo', valorCents: 45000 },
        { tipo: 'sindical', ativo: true, modo: 'percentual', percentualBp: 100 },
        { tipo: 'outro', ativo: true, modo: 'fixo', valorCents: 1234, nome: 'Seguro de vida' },
        { tipo: 'pensao', ativo: false, modo: 'percentual', percentualBp: 2000 },
      ],
    });
    expect(r.irrf.irrfCents).toBe(base.irrf.irrfCents);
    expect(r.descontos.map((d) => [d.nome, d.valorCents])).toEqual([
      ['Vale-transporte', 36000], ['Vale/auxílio-combustível', 15000], ['Vale-refeição/alimentação', 5000], ['Plano de saúde', 25000],
      ['Plano odontológico', 1990], ['Consignado/empréstimo', 45000], ['Contribuição sindical', 6000], ['Seguro de vida', 1234],
    ]);
    const empresa = 36000 + 15000 + 5000 + 25000 + 1990 + 45000 + 6000 + 1234;
    expect(r.totalDescontosEmpresaCents).toBe(empresa);
    expect(r.liquidoCents).toBe(600000 - r.inssCents - r.irrf.irrfCents - empresa);
    expect(r.totalDescontosCents + r.liquidoCents).toBe(600000);
  });

  it('pensão alimentícia judicial deduz da base do IRRF', () => {
    const r = calcularSalario({ brutoCents: 600000, descontos: [{ tipo: 'pensao', ativo: true, modo: 'percentual', percentualBp: 2000 }] });
    expect(r.descontos[0]).toMatchObject({ valorCents: 120000, deduzIrrf: true });
    expect(r.irrf).toMatchObject({ deducao: 'legal', deducoesLegaisCents: 64151 + 120000, baseCents: 415849, impostoTabelaCents: 26017, irrfCents: 26017 - 17975 });
    expect(r.liquidoCents).toBe(600000 - 64151 - 8042 - 120000);
  });

  it('pensão pequena não vence o desconto simplificado', () => {
    const r = calcularSalario({ brutoCents: 400000, descontos: [{ tipo: 'pensao', ativo: true, modo: 'fixo', valorCents: 10000 }] });
    expect(r.irrf.deducao).toBe('simplificado');
  });

  it('as tabelas trazem as fontes oficiais', () => {
    expect(TABELAS_2026.inss.fonte).toMatch(/^https:\/\/www\.gov\.br\/inss\//);
    expect(TABELAS_2026.irrf.fontes.some((u) => u.includes('gov.br/receitafederal'))).toBe(true);
  });
});
