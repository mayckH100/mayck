/**
 * 2.10.1 — Atraso mínimo da resposta da MCK Kofre IA (pedido do Mayck, 2026-12-07).
 * A resposta só aparece depois de ATRASO_RESPOSTA_MS contados do envio da pergunta: se o cálculo terminar antes,
 * espera o restante; se demorar mais, não soma nada. O atraso é só no app (o servidor responde normalmente).
 * Configurável por VITE_KOFRE_IA_ATRASO_MS no build; padrão 10000 ms.
 */
const env = (import.meta as { env?: Record<string, string | undefined> }).env;
const configurado = Number(env?.VITE_KOFRE_IA_ATRASO_MS);
export const ATRASO_RESPOSTA_MS = Number.isFinite(configurado) && configurado >= 0 ? configurado : 10000;

/** Quanto falta esperar (nunca negativo). */
export const restanteAtraso = (inicio: number, agora: number, atrasoMs = ATRASO_RESPOSTA_MS) => Math.max(0, atrasoMs - (agora - inicio));

/** Resolve com o valor da tarefa, nunca antes de `atrasoMs` contados de `inicio` (tarefa e espera correm em paralelo). */
export async function comAtrasoMinimo<T>(tarefa: Promise<T>, atrasoMs = ATRASO_RESPOSTA_MS, inicio = Date.now()): Promise<T> {
  const valor = await tarefa;
  const falta = restanteAtraso(inicio, Date.now(), atrasoMs);
  if (falta > 0) await new Promise<void>((ok) => setTimeout(ok, falta));
  return valor;
}
