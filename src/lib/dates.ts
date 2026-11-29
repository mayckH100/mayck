/**
 * Datas "de calendário" são guardadas como string ISO 'AAAA-MM-DD' (sem hora),
 * o que evita problemas de fuso. "Hoje" é calculado no fuso America/Sao_Paulo.
 */
export const TZ = 'America/Sao_Paulo';

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function toISO(y: number, m: number, d: number): string {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

export function parseISO(iso: string): { y: number; m: number; d: number } {
  const [y, m, d] = iso.split('-').map(Number);
  return { y, m, d };
}

export function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/** m de 1 a 12 */
export function daysInMonth(y: number, m: number): number {
  return [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

export function isValidISO(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const { y, m, d } = parseISO(iso);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

/** Hoje em America/Sao_Paulo como 'AAAA-MM-DD'. */
export function todayISO(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** 'AAAA-MM-DD' -> 'dd/mm/aaaa' */
export function formatBR(iso: string | undefined | null): string {
  if (!iso) return '';
  const { y, m, d } = parseISO(iso);
  return `${pad2(d)}/${pad2(m)}/${y}`;
}

/** 'dd/mm/aaaa' -> 'AAAA-MM-DD' (ou null se inválida) */
export function parseBR(br: string): string | null {
  const mt = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(br.trim());
  if (!mt) return null;
  const iso = toISO(+mt[3], +mt[2], +mt[1]);
  return isValidISO(iso) ? iso : null;
}

/** Número de dias desde 1970-01-01 (UTC), útil para diferenças. */
export function dayNumber(iso: string): number {
  const { y, m, d } = parseISO(iso);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

export function fromDayNumber(n: number): string {
  const dt = new Date(n * 86400000);
  return toISO(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(iso: string, days: number): string {
  return fromDayNumber(dayNumber(iso) + days);
}

export function diffDays(a: string, b: string): number {
  return dayNumber(a) - dayNumber(b);
}

/**
 * Soma meses mantendo o "dia âncora". Se o dia não existe no mês de destino,
 * usa o último dia do mês (ex.: 31/01 + 1 mês = 28/02 ou 29/02).
 */
export function addMonthsClamped(iso: string, months: number, anchorDay?: number): string {
  const { y, m, d } = parseISO(iso);
  const day = anchorDay ?? d;
  const total = (y * 12 + (m - 1)) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return toISO(ny, nm, Math.min(day, daysInMonth(ny, nm)));
}

/** 'AAAA-MM' do ISO */
export function monthKey(iso: string): string {
  return iso.slice(0, 7);
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return `${MESES[m - 1]}/${String(y).slice(2)}`;
}
