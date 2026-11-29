/** Celular brasileiro: guarda em E.164 sem "+" (ex.: 5511912345678). Aceita (11) 91234-5678, +55 11 91234-5678 etc. */
export const onlyDigits = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '');

export function normalizeCelular(raw: string | null | undefined): string | null {
  let d = onlyDigits(raw);
  if (d.startsWith('55') && (d.length === 13 || d.length === 12)) d = d.slice(2);
  if (d.length === 10) d = d.slice(0, 2) + '9' + d.slice(2); // número antigo sem o 9
  if (d.length !== 11) return null;
  const ddd = Number(d.slice(0, 2));
  if (ddd < 11 || ddd > 99 || d[2] !== '9') return null;
  return '55' + d;
}

/** (11) 9****-5678 — celular sempre mascarado nas respostas e no painel. */
export function maskCelular(c: string | null | undefined): string | null {
  if (!c) return null;
  const d = c.startsWith('55') ? c.slice(2) : c;
  return `(${d.slice(0, 2)}) ${d[2]}****-${d.slice(-4)}`;
}
