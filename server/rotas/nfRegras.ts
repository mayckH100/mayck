/** v1.63.0 — MCK ROTAS: regras puras da NF (chave de acesso, CNPJ, valor). Usadas no servidor, na tela e nos testes. */
const dig = (s: unknown) => String(s ?? '').replace(/\D/g, '');

/** Dígito verificador da chave de acesso (módulo 11, pesos 2 a 9 da direita para a esquerda). */
export function dvChaveNfe(chave43: string): number {
  let soma = 0, peso = 2;
  for (let i = chave43.length - 1; i >= 0; i--) { soma += Number(chave43[i]) * peso; peso = peso === 9 ? 2 : peso + 1; }
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}
export const chaveNfeValida = (s: string) => { const c = dig(s); return c.length === 44 && dvChaveNfe(c.slice(0, 43)) === Number(c[43]); };

/** Partes da chave: UF(2) AAMM(4) CNPJ(14) modelo(2) série(3) número(9) forma(1) código(8) DV(1). */
export function partesDaChave(s: string) {
  const c = dig(s);
  if (!chaveNfeValida(c)) return null;
  return { cnpjEmitente: c.slice(6, 20), modelo: c.slice(20, 22), serie: String(Number(c.slice(22, 25))), numero: String(Number(c.slice(25, 34))) };
}

export function cnpjValido(s: string): boolean {
  const c = dig(s);
  if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
  const dv = (base: string) => { let soma = 0, peso = base.length - 7; for (const n of base) { soma += Number(n) * peso; peso = peso === 2 ? 9 : peso - 1; } const r = soma % 11; return r < 2 ? 0 : 11 - r; };
  return dv(c.slice(0, 12)) === Number(c[12]) && dv(c.slice(0, 13)) === Number(c[13]);
}

/** "R$ 1.234,56" | "1234.56" | 1234.56 → 123456 centavos. */
export function valorEmCentavos(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null;
  let s = String(v ?? '').replace(/[^\d,.-]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}
