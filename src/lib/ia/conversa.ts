import { ApiError, post } from '../api';
import { db } from '../db';
import { calcular, montarLancamentos, montarResposta, RESPOSTA_AJUDA, RESPOSTA_SO_LEITURA, type IntencaoIA } from './calculo';

/**
 * 2.10.0 — Conversa da MCK Kofre IA. O histórico fica só nesta aba (sessionStorage, por usuário): as últimas 10
 * trocas e as 2 últimas intenções resolvidas, para entender "e em outubro?", "nesse cartão", "qual a diferença?".
 * Para o servidor vão só as perguntas e as intenções (nunca valores nem respostas).
 */
export interface MensagemIA { de: 'voce' | 'ia'; texto: string; erro?: boolean }
export interface EstadoIA { mensagens: MensagemIA[]; historico: string[]; anteriores: unknown[] }

export const MAX_TROCAS = 10;
export const MSG_INDISPONIVEL = 'MCK IA indisponível no momento';
const chave = (userId: string) => `kofre-ia:${userId}`;

export const estadoVazio = (): EstadoIA => ({ mensagens: [], historico: [], anteriores: [] });

export function carregarEstado(userId: string): EstadoIA {
  try {
    const raw = sessionStorage.getItem(chave(userId));
    if (!raw) return estadoVazio();
    const e = JSON.parse(raw) as EstadoIA;
    return { mensagens: Array.isArray(e.mensagens) ? e.mensagens.slice(-2 * MAX_TROCAS) : [], historico: Array.isArray(e.historico) ? e.historico.slice(-MAX_TROCAS) : [], anteriores: Array.isArray(e.anteriores) ? e.anteriores.slice(0, 2) : [] };
  } catch { return estadoVazio(); }
}
export function salvarEstado(userId: string, e: EstadoIA) {
  try { sessionStorage.setItem(chave(userId), JSON.stringify(e)); } catch { /* sem espaço: segue só na memória */ }
}

/** Acrescenta a troca e corta para as últimas 10 (pura, testada). */
export function registrarTroca(e: EstadoIA, pergunta: string, resposta: MensagemIA, bruta?: unknown): EstadoIA {
  return {
    mensagens: [...e.mensagens, { de: 'voce' as const, texto: pergunta }, resposta].slice(-2 * MAX_TROCAS),
    historico: [...e.historico, pergunta].slice(-MAX_TROCAS),
    anteriores: bruta ? [bruta, ...e.anteriores].slice(0, 2) : e.anteriores,
  };
}

/** Pergunta ao servidor (que só interpreta) e calcula a resposta com os dados do aparelho. */
export async function perguntar(e: EstadoIA, pergunta: string): Promise<{ resposta: MensagemIA; bruta?: unknown }> {
  let data: { intencao: IntencaoIA; bruta: { tipo?: string } };
  try {
    data = await post('/ia/chat', { pergunta, historico: e.historico.slice(-MAX_TROCAS), anteriores: e.anteriores.slice(0, 2) });
  } catch (err) {
    const msg = err instanceof ApiError && (err.status === 429 || err.status === 400) ? err.message : MSG_INDISPONIVEL;
    return { resposta: { de: 'ia', texto: msg, erro: true } };
  }
  const it = data?.intencao;
  if (!it || !it.periodo || !it.filtros) return { resposta: { de: 'ia', texto: MSG_INDISPONIVEL, erro: true } };
  if (it.tipo === 'ajuda') return { resposta: { de: 'ia', texto: RESPOSTA_AJUDA } };
  if (it.tipo === 'fora_do_escopo') return { resposta: { de: 'ia', texto: RESPOSTA_SO_LEITURA } };
  try {
    const [bills, installments] = await Promise.all([db.bills.toArray(), db.installments.toArray()]);
    const texto = montarResposta(it, calcular(it, montarLancamentos(bills, installments)));
    return { resposta: { de: 'ia', texto }, bruta: data.bruta };
  } catch {
    return { resposta: { de: 'ia', texto: MSG_INDISPONIVEL, erro: true } };
  }
}
