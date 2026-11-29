/**
 * v1.60.0 — Documentos da empresa: regras puras (sem banco) usadas pelo servidor, pela tela e pelos testes.
 * Tipos sugeridos, status do vencimento e as faixas de aviso (avisoDias, 15, 7, 1, 0 e vencido).
 */
export const TIPOS_DOCUMENTO = [
  { id: 'CNPJ', nome: 'Cartão CNPJ', vence: false },
  { id: 'IE', nome: 'Inscrição estadual', vence: false },
  { id: 'IM', nome: 'Inscrição municipal', vence: false },
  { id: 'CONTRATO', nome: 'Contrato social / CCMEI', vence: false },
  { id: 'ALVARA', nome: 'Alvará de funcionamento', vence: true },
  { id: 'AVCB', nome: 'AVCB / Certificado dos Bombeiros', vence: true },
  { id: 'SANITARIA', nome: 'Licença sanitária (Vigilância)', vence: true },
  { id: 'AMBIENTAL', nome: 'Licença ambiental', vence: true },
  { id: 'CERT_DIGITAL', nome: 'Certificado digital (A1/A3)', vence: true },
  { id: 'CND', nome: 'Certidão negativa de débitos', vence: true },
  { id: 'OUTRO', nome: 'Outro', vence: false },
] as const;
export type TipoDocumento = (typeof TIPOS_DOCUMENTO)[number]['id'];
export const TIPO_IDS = TIPOS_DOCUMENTO.map((t) => t.id) as [TipoDocumento, ...TipoDocumento[]];
export const nomeDoTipo = (id: string) => TIPOS_DOCUMENTO.find((t) => t.id === id)?.nome ?? 'Documento';

export const ARQUIVO_MAX_BYTES = 5 * 1024 * 1024;
export const TIPOS_ARQUIVO = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'] as const;

/** Tipo real do arquivo pelos primeiros bytes (não confia no nome nem no tipo enviado). */
export function tipoPelosBytes(b: Uint8Array): (typeof TIPOS_ARQUIVO)[number] | null {
  if (b.length < 12) return null;
  const s = (i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
  if (s(0, 5) === '%PDF-') return 'application/pdf';
  if (b[0] === 0x89 && s(1, 3) === 'PNG') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (s(0, 4) === 'RIFF' && s(8, 4) === 'WEBP') return 'image/webp';
  return null;
}

const DIA = 86_400_000;
const utc = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
/** Dias do dia `hoje` até o vencimento (negativo = vencido há N dias). */
export const diasAte = (vencimento: string, hoje: string) => Math.round((utc(vencimento) - utc(hoje)) / DIA);

export type StatusDocumento = 'SEM_VENCIMENTO' | 'EM_DIA' | 'VENCENDO' | 'VENCE_HOJE' | 'VENCIDO';
export function statusDocumento(vencimento: string | null | undefined, avisoDias: number, hoje: string): { status: StatusDocumento; dias: number | null } {
  if (!vencimento) return { status: 'SEM_VENCIMENTO', dias: null };
  const dias = diasAte(vencimento, hoje);
  if (dias < 0) return { status: 'VENCIDO', dias };
  if (dias === 0) return { status: 'VENCE_HOJE', dias };
  return { status: dias <= avisoDias ? 'VENCENDO' : 'EM_DIA', dias };
}

/** Faixas de aviso, da maior para a menor: avisoDias, 15, 7, 1 e 0 (só as que cabem em avisoDias). */
export const faixasDe = (avisoDias: number) => [...new Set([avisoDias, 15, 7, 1, 0].filter((d) => d <= avisoDias))].sort((a, b) => b - a);

/**
 * Faixa em que o documento está hoje (ou null se ainda está longe do vencimento).
 * "VENCIDO" depois do vencimento; senão a menor faixa d com dias ≤ d (ex.: faltam 6 dias e faixas 30/15/7/1/0 → "7").
 * O aviso sai quando a faixa muda (uma vez por faixa); trocar a data zera o histórico.
 */
export function faixaAtual(vencimento: string | null | undefined, avisoDias: number, hoje: string): string | null {
  if (!vencimento) return null;
  const dias = diasAte(vencimento, hoje);
  if (dias < 0) return 'VENCIDO';
  const cabem = faixasDe(avisoDias).filter((d) => dias <= d);
  return cabem.length ? String(cabem[cabem.length - 1]) : null;
}

const br = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
/** Uma linha do aviso para um documento. */
export function linhaAviso(d: { nome: string; vencimento: string }, hoje: string): string {
  const dias = diasAte(d.vencimento, hoje);
  if (dias < 0) return `🔴 ${d.nome}: VENCIDO desde ${br(d.vencimento)} (há ${-dias} dia${dias === -1 ? '' : 's'})`;
  if (dias === 0) return `🔴 ${d.nome}: vence HOJE (${br(d.vencimento)})`;
  return `🟡 ${d.nome}: vence em ${dias} dia${dias === 1 ? '' : 's'} (${br(d.vencimento)})`;
}
