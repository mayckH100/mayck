/**
 * v1.65.0 — Suporte: funções puras do chamado (protocolo, datas em Brasília, SLA e o texto do relatório).
 * Sem banco e sem Node: testadas em tests/unit/suporte-relatorio.test.ts.
 */
export const SUPORTE_TZ = 'America/Sao_Paulo';

export const STATUS_CHAMADO = ['ABERTO', 'EM_ATENDIMENTO', 'CONCLUIDO'] as const;
export type StatusChamado = (typeof STATUS_CHAMADO)[number];
export const STATUS_CHAMADO_LABEL: Record<StatusChamado, string> = { ABERTO: 'Aberto', EM_ATENDIMENTO: 'Em atendimento', CONCLUIDO: 'Concluído' };

/** 1 → "#0001"; 12345 → "#12345". */
export const formatarProtocolo = (n: number) => `#${String(n).padStart(4, '0')}`;

function partes(d: Date) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: SUPORTE_TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return { dia: g('day'), mes: g('month'), ano: g('year'), hora: g('hour'), minuto: g('minute') };
}
/** "01/12/2026" no horário de Brasília. */
export function dataBr(d: Date) { const p = partes(d); return `${p.dia}/${p.mes}/${p.ano}`; }
/** "15:28" no horário de Brasília. */
export function horaBr(d: Date) { const p = partes(d); return `${p.hora}:${p.minuto}`; }

/**
 * Minutos entre abertura e finalização contando os minutos de relógio (HH:MM), para bater com os horários do relatório:
 * 15:28:50 → 16:24:05 = 56 minutos.
 */
export function calcularSlaMinutos(abertoEm: Date, concluidoEm: Date) {
  return Math.max(0, Math.floor(concluidoEm.getTime() / 60_000) - Math.floor(abertoEm.getTime() / 60_000));
}

/** 56 → "56 minutos"; 1 → "1 minuto"; 65 → "1 h 05 min"; 120 → "2 h 00 min". */
export function formatarSla(min: number) {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} ${m === 1 ? 'minuto' : 'minutos'}`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

/** Ações corretivas: tira vazios, espaços e numeração digitada pelo usuário ("1. ", "2) "). */
export function limparAcoes(acoes: string[]) {
  return acoes.map((a) => a.replace(/^\s*\d+\s*[.)-]\s*/, '').trim()).filter(Boolean);
}

export interface DadosRelatorio {
  protocolo: number;
  empresa: string;
  solicitante: string;
  abertoEm: Date;
  concluidoEm: Date;
  descricaoIncidente: string;
  diagnostico: string;
  acoesCorretivas: string[];
}

/** Relatório final em texto puro, exatamente no modelo combinado com o Mayck (07/12/2026). */
export function gerarRelatorio(d: DadosRelatorio): string {
  const sla = calcularSlaMinutos(d.abertoEm, d.concluidoEm);
  const acoes = limparAcoes(d.acoesCorretivas);
  return [
    'RELATÓRIO DE ATENDIMENTO TÉCNICO (CHAMADO)',
    'Dados Gerais',
    `Protocolo: ${formatarProtocolo(d.protocolo)}`,
    `Data: ${dataBr(d.abertoEm)}`,
    `Empresa: ${d.empresa.trim()}`,
    `Solicitante: ${d.solicitante.trim()}`,
    `Abertura: ${horaBr(d.abertoEm)}`,
    `Finalização: ${horaBr(d.concluidoEm)}`,
    `Tempo Total de Atendimento (SLA): ${formatarSla(sla)}`,
    'Status: Concluído / Resolvido',
    'Descrição do Incidente',
    d.descricaoIncidente.trim(),
    'Diagnóstico / Causa Raiz',
    d.diagnostico.trim(),
    'Ações Corretivas Realizadas',
    ...acoes.map((a, i) => `${i + 1}. ${a}`),
  ].join('\n');
}

/** WhatsApp do solicitante só com dígitos e DDI 55 quando vier só DDD + número. Vazio quando não dá para usar. */
export function normalizarWhatsapp(v: string | null | undefined) {
  const d = (v ?? '').replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) return `55${d}`;
  if (d.length >= 12 && d.length <= 15) return d;
  return '';
}

/** Motivo resumido para a lista (uma linha). */
export const resumir = (t: string, max = 90) => { const s = t.replace(/\s+/g, ' ').trim(); return s.length > max ? `${s.slice(0, max - 1)}…` : s; };
