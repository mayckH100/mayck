/**
 * Novidades de cada versão, mostradas uma vez no app depois da atualização ("O que há de novo").
 * Ao lançar uma versão: suba "version" no package.json, ajuste APP_VERSION e adicione a entrada no topo (e no CHANGELOG.md).
 */
export const APP_VERSION = '2.1.0';

export interface ChangelogEntry { versao: string; data: string; titulo: string; itens: string[] }
export const CHANGELOG: ChangelogEntry[] = [
  {
    versao: '2.1.0',
    data: '2026-11-30',
    titulo: 'Salário pelo bruto e contas pelo valor da parcela',
    itens: [
      'Rendas: cadastre o salário pelo valor BRUTO. O app calcula o INSS (tabela 2026), o imposto de renda (com a isenção até R$ 5.000 e a redução até R$ 7.350), os descontos da empresa e mostra o líquido e o FGTS.',
      'Descontos da empresa: vale-transporte (6%, limitado ao vale recebido), combustível, refeição/alimentação, planos de saúde e odontológico, pensão alimentícia, consignado, contribuição sindical e outros, em R$ ou %.',
      'Nova conta: informe o valor da parcela e o número de parcelas; o app calcula o total sozinho (ex.: 12x de R$ 1.500,00 = R$ 18.000,00).',
      'Tudo continua guardado só no seu aparelho.',
    ],
  },
];

/** Compara versões "x.y.z". */
export function compareVersions(a: string, b: string) {
  const pa = a.split('.').map(Number); const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}

/** Entradas que a pessoa ainda não viu (mais novas que a última versão vista). Sem versão vista: só a atual. */
export function unseenEntries(lastSeen: string | null | undefined, entries = CHANGELOG): ChangelogEntry[] {
  if (!lastSeen) return entries.filter((e) => e.versao === APP_VERSION);
  return entries.filter((e) => compareVersions(e.versao, lastSeen) > 0);
}
