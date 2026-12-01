/**
 * v1.63.0 — MCK ROTAS: janela de recebimento do local (por CNPJ), previsão de chegada e aviso fora da janela.
 * Funções puras, usadas no servidor, na tela e nos testes.
 */
export const DIAS_SEMANA = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SAB'] as const;
export type DiaSemana = (typeof DIAS_SEMANA)[number];
export const NOME_DIA: Record<DiaSemana, string> = { DOM: 'dom', SEG: 'seg', TER: 'ter', QUA: 'qua', QUI: 'qui', SEX: 'sex', SAB: 'sáb' };

const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

/** "seg, ter,QUA , sáb" → "SEG,TER,QUA,SAB" (ordem da semana, sem repetir, ignora o que não é dia). */
export function normalizarDias(s: string): string {
  const achados = new Set(semAcento(s).split(/[^A-Z]+/).map((x) => x.slice(0, 3)).filter((x): x is DiaSemana => (DIAS_SEMANA as readonly string[]).includes(x)));
  return DIAS_SEMANA.filter((d) => achados.has(d)).join(',');
}

export interface Janela { recebeInicio?: string; recebeFim?: string; recebeDias?: string; recebeObs?: string }

/** "08:30" → 510; inválido/vazio → null. */
export const minutos = (h?: string | null) => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((h ?? '').trim()); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
/** 510 → "08:30" (passa da meia-noite: volta ao 00:00, com "+1d"). */
export const hhmm = (min: number) => { const d = Math.floor(min / 1440); const m = ((Math.round(min) % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}${d > 0 ? ' (+1d)' : ''}`; };
/** Dia da semana de "AAAA-MM-DD". */
export const diaDaSemana = (iso: string): DiaSemana => DIAS_SEMANA[new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10))).getUTCDay()];

export const temJanela = (j?: Janela | null) => !!j && (minutos(j.recebeInicio) != null || minutos(j.recebeFim) != null || !!j.recebeDias || !!j.recebeObs?.trim());

/** "Recebe 08:00–17:00 · seg, ter, qua · só pela doca 2". */
export function textoJanela(j?: Janela | null): string {
  if (!temJanela(j)) return '';
  const ini = minutos(j!.recebeInicio), fim = minutos(j!.recebeFim);
  const hora = ini != null && fim != null ? `${hhmm(ini)}–${hhmm(fim)}` : ini != null ? `a partir das ${hhmm(ini)}` : fim != null ? `até ${hhmm(fim)}` : '';
  const dias = j!.recebeDias ? j!.recebeDias.split(',').map((d) => NOME_DIA[d as DiaSemana] ?? d).join(', ') : '';
  return ['Recebe', [hora, dias, j!.recebeObs?.trim()].filter(Boolean).join(' · ')].join(' ');
}

/** Minutos (do dia) em que o local para de receber; null = não informado. Usado no desempate da ordenação. */
export const fechaEm = (j?: Janela | null) => minutos(j?.recebeFim);

/** Aviso quando a chegada prevista cai fora da janela (ou num dia em que o local não recebe). */
export function avisoJanela(chegadaMin: number, j: Janela | null | undefined, dia?: DiaSemana): string | null {
  if (!temJanela(j)) return null;
  if (dia && j!.recebeDias && !j!.recebeDias.split(',').includes(dia)) return `Não recebe ${NOME_DIA[dia]} (recebe ${j!.recebeDias.split(',').map((d) => NOME_DIA[d as DiaSemana] ?? d).join(', ')})`;
  const ini = minutos(j!.recebeInicio), fim = minutos(j!.recebeFim);
  if (fim != null && chegadaMin > fim) return `Chega por volta de ${hhmm(chegadaMin)}, depois que fecha (${hhmm(fim)})`;
  if (ini != null && chegadaMin < ini) return `Chega por volta de ${hhmm(chegadaMin)}, antes de abrir (${hhmm(ini)})`;
  return null;
}

export const VELOCIDADE_KMH = 30;
export const MIN_POR_PARADA = 15;

/**
 * Previsão de chegada em cada parada, na ordem: distância em linha reta ÷ 30 km/h, mais 15 min em cada parada.
 * Parada sem coordenadas soma só os 15 min (a viagem até ela não entra). `inicioMin` = minutos do dia na saída.
 */
export function previsaoChegadas(
  paradas: { lat?: number | null; lng?: number | null }[], inicioMin: number,
  opts: { inicio?: { lat: number; lng: number } | null; kmh?: number; minParada?: number; distancia: (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => number },
): number[] {
  const kmh = opts.kmh ?? VELOCIDADE_KMH, fixo = opts.minParada ?? MIN_POR_PARADA;
  let t = inicioMin;
  let atual = opts.inicio ?? null;
  return paradas.map((p) => {
    const c = p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null;
    if (c && atual) t += (opts.distancia(atual, c) / kmh) * 60;
    if (c) atual = c;
    const chegada = Math.round(t);
    t += fixo;
    return chegada;
  });
}
