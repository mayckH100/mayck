/**
 * v1.63.0 — MCK ROTAS: foto da NF (DANFE) e do canhoto lida por IA.
 * Usa a MCK IA que a plataforma já tem (chave gratuita do Gemini em MCK_IA_GEMINI_KEY, modelo MCK_IA_GEMINI_MODEL),
 * que aceita imagem. Nenhum serviço pago novo. Sem a chave, a tela avisa e o motorista preenche à mão.
 * A IA só sugere: os campos voltam editáveis e nada é gravado até o motorista salvar.
 * Parser e validações (chave de 44 dígitos com dígito verificador, CNPJ) são puros e testados com respostas simuladas.
 */
import { httpFetch } from '../lib/fetcher.js';
import { chaveNfeValida, cnpjValido, partesDaChave, valorEmCentavos } from './nfRegras.js';
export { chaveNfeValida, cnpjValido, partesDaChave, valorEmCentavos, dvChaveNfe } from './nfRegras.js';

export type TipoFoto = 'NF' | 'CANHOTO';

export interface CamposNf {
  nfNumero?: string; nfSerie?: string; nfChave?: string; nfEmitenteCnpj?: string; nfEmitenteNome?: string;
  nfDestinatarioCnpj?: string; nfDestinatarioNome?: string; nfValorCents?: number | null; nfVolumes?: number | null; nfPesoKg?: number | null;
}
export interface CamposCanhoto { canhotoRecebedor?: string; canhotoDocumento?: string; canhotoDataHora?: string; canhotoAssinado?: boolean | null; nfNumero?: string }
export type CamposLidos = CamposNf & CamposCanhoto;

const dig = (s: unknown) => String(s ?? '').replace(/\D/g, '');

const numero = (v: unknown): number | null => { if (v == null || v === '') return null; const n = typeof v === 'number' ? v : Number(String(v).replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')); return Number.isFinite(n) && n >= 0 ? n : null; };
const texto = (v: unknown, max: number) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const booleano = (v: unknown): boolean | null => (v === true || /^(sim|true|s|yes)$/i.test(String(v ?? '').trim()) ? true : v === false || /^(n[aã]o|false|n|no)$/i.test(String(v ?? '').trim()) ? false : null);

export const PROMPT_NF = `Você lê a foto de uma DANFE (nota fiscal eletrônica brasileira). Responda SOMENTE um JSON, sem texto fora dele, com:
{"nfNumero":"","nfSerie":"","nfChave":"44 dígitos sem espaços","nfEmitenteCnpj":"","nfEmitenteNome":"","nfDestinatarioCnpj":"","nfDestinatarioNome":"","nfValorTotal":"valor total da nota","nfVolumes":0,"nfPesoKg":0}
Use "" ou null para o que não conseguir ler com certeza. Não invente.`;
export const PROMPT_CANHOTO = `Você lê a foto do canhoto de uma nota fiscal (parte destacável com o recebimento). Responda SOMENTE um JSON, sem texto fora dele, com:
{"canhotoRecebedor":"nome de quem recebeu","canhotoDocumento":"RG/CPF escrito, se houver","canhotoDataHora":"data e hora do recebimento como escrito","canhotoAssinado":true,"nfNumero":"número da NF do canhoto"}
canhotoAssinado = true só se há assinatura visível. Use "" ou null para o que não conseguir ler. Não invente.`;

/**
 * Lê a resposta da IA (JSON, às vezes dentro de ```json```) e devolve só campos limpos e conferidos, mais avisos.
 * Chave com dígito verificador errado é descartada (com aviso); com chave válida, número/série/CNPJ do emitente
 * vazios são completados pela própria chave.
 */
export function interpretarLeitura(resposta: string, tipo: TipoFoto): { campos: CamposLidos; avisos: string[] } {
  const avisos: string[] = [];
  const bruto = resposta.replace(/```(?:json)?/gi, '').trim();
  const ini = bruto.indexOf('{'), fim = bruto.lastIndexOf('}');
  let j: any;
  try { j = ini >= 0 && fim > ini ? JSON.parse(bruto.slice(ini, fim + 1)) : null; } catch { j = null; }
  if (!j || typeof j !== 'object') return { campos: {}, avisos: ['A IA não conseguiu ler a foto. Preencha os campos à mão.'] };
  if (tipo === 'CANHOTO') {
    const campos: CamposLidos = {
      canhotoRecebedor: texto(j.canhotoRecebedor, 120), canhotoDocumento: texto(j.canhotoDocumento, 40),
      canhotoDataHora: texto(j.canhotoDataHora, 40), canhotoAssinado: booleano(j.canhotoAssinado),
    };
    const n = dig(j.nfNumero); if (n) campos.nfNumero = String(Number(n.slice(-9)));
    if (campos.canhotoAssinado === false) avisos.push('Canhoto sem assinatura visível: confira antes de salvar.');
    return { campos, avisos };
  }
  const campos: CamposLidos = {
    nfNumero: dig(j.nfNumero) ? String(Number(dig(j.nfNumero).slice(-9))) : '', nfSerie: dig(j.nfSerie) ? String(Number(dig(j.nfSerie).slice(-3))) : '',
    nfChave: '', nfEmitenteCnpj: '', nfEmitenteNome: texto(j.nfEmitenteNome, 120), nfDestinatarioCnpj: '', nfDestinatarioNome: texto(j.nfDestinatarioNome, 120),
    nfValorCents: valorEmCentavos(j.nfValorTotal ?? j.nfValor), nfVolumes: numero(j.nfVolumes) != null ? Math.round(numero(j.nfVolumes)!) : null, nfPesoKg: numero(j.nfPesoKg),
  };
  const chave = dig(j.nfChave);
  if (chave) {
    if (chaveNfeValida(chave)) campos.nfChave = chave;
    else avisos.push('A chave de acesso lida não confere (dígito verificador). Digite os 44 números da nota.');
  }
  for (const k of ['nfEmitenteCnpj', 'nfDestinatarioCnpj'] as const) {
    const c = dig(j[k]);
    if (!c) continue;
    if (cnpjValido(c) || c.length === 11) campos[k] = c;
    else avisos.push(`${k === 'nfEmitenteCnpj' ? 'CNPJ do emitente' : 'CNPJ do destinatário'} lido não confere: confira.`);
  }
  const partes = campos.nfChave ? partesDaChave(campos.nfChave) : null;
  if (partes) {
    if (!campos.nfNumero) campos.nfNumero = partes.numero;
    if (!campos.nfSerie) campos.nfSerie = partes.serie;
    if (!campos.nfEmitenteCnpj) campos.nfEmitenteCnpj = partes.cnpjEmitente;
    if (campos.nfNumero !== partes.numero) avisos.push(`O número da NF (${campos.nfNumero}) não bate com a chave (${partes.numero}): confira.`);
  }
  return { campos, avisos };
}

/** Confere a foto (data URL) e devolve o tipo e o base64. */
export function separarDataUrl(dataUrl: string): { mime: string; base64: string } | null {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(dataUrl.trim());
  return m ? { mime: m[1].toLowerCase(), base64: m[2] } : null;
}

type Env = Record<string, string | undefined>;
/** A plataforma tem chave de IA que lê imagem? (Gemini da MCK IA) */
export const leituraIaPronta = (env: Env = process.env) => !!(env.MCK_IA_GEMINI_KEY ?? '').trim();

/** Nos testes: simula a resposta da IA (texto) sem sair para a internet. */
export const leituraTeste: { responder: ((tipo: TipoFoto) => string | Promise<string>) | null } = { responder: null };

/**
 * Manda a foto para o Gemini (MCK IA) e devolve os campos lidos. Nunca lança erro: falha vira { ok: false }.
 */
export async function lerFotoIa(dataUrl: string, tipo: TipoFoto, env: Env = process.env): Promise<
  { ok: true; campos: CamposLidos; avisos: string[]; modelo: string } | { ok: false; motivo: 'sem_chave' | 'imagem' | 'falhou'; mensagem: string }
> {
  const img = separarDataUrl(dataUrl);
  if (!img) return { ok: false, motivo: 'imagem', mensagem: 'Envie a foto em JPG, PNG ou WEBP.' };
  const prompt = tipo === 'NF' ? PROMPT_NF : PROMPT_CANHOTO;
  if (leituraTeste.responder) {
    try { return { ok: true, ...interpretarLeitura(await leituraTeste.responder(tipo), tipo), modelo: 'teste' }; } catch { return { ok: false, motivo: 'falhou', mensagem: 'A IA não respondeu agora. Preencha à mão ou tente de novo.' }; }
  }
  if (!leituraIaPronta(env) || env.NODE_ENV === 'test') return { ok: false, motivo: 'sem_chave', mensagem: 'Leitura por IA não configurada. Preencha os campos à mão.' };
  const key = env.MCK_IA_GEMINI_KEY!.trim();
  const modelo = (env.MCK_IA_GEMINI_MODEL ?? '').trim() || 'gemini-3.5-flash-lite';
  try {
    const res = await httpFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }, { inline_data: { mime_type: img.mime, data: img.base64 } }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 800, responseMimeType: 'application/json' },
      }),
      signal: AbortSignal.timeout(25_000),
    });
    const json: any = await res.json().catch(() => null);
    if (!res.ok) { console.warn('[rotas-nf] Gemini recusou a leitura', { status: res.status, erro: json?.error?.message }); return { ok: false, motivo: 'falhou', mensagem: 'A IA não conseguiu ler agora. Preencha à mão ou tente de novo.' }; }
    const textoResp = (json?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text ?? '').join('');
    return { ok: true, ...interpretarLeitura(textoResp, tipo), modelo: `gemini:${modelo}` };
  } catch (e) {
    console.warn('[rotas-nf] falha na leitura', { erro: (e as Error).message });
    return { ok: false, motivo: 'falhou', mensagem: 'A IA não respondeu agora. Preencha à mão ou tente de novo.' };
  }
}
