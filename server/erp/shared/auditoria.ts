/** Trilha de auditoria do ERP: reaproveita o AuditLog do MCKBOT (só inserção) com antes/depois. */
import type { Request } from 'express';
import { audit } from '../../lib/audit.js';

/**
 * v1.66.1: nunca rejeita. Vários handlers (MCK Rotas, documentos da empresa) chamam sem await; sem servidor com
 * handler de unhandledRejection, uma falha ao gravar o log derrubava o processo inteiro (e os WhatsApp conectados).
 * A ação já foi feita: falha no log só vai para o console.
 */
export function auditar(req: Request, acao: string, entidade: string, id: string, antes?: unknown, depois?: unknown): Promise<void> {
  return audit(req, `erp.${acao}`, { entity: entidade, entityId: id, meta: { antes: antes ?? null, depois: depois ?? null } })
    .catch((e) => { console.error(`[auditoria] falha ao registrar erp.${acao}:`, (e as Error)?.message ?? e); });
}

/**
 * v1.33.0: o que mudou num cadastro (antes → depois), só os campos alterados, para o AuditLog "quem mudou o quê".
 * Campos ignorados: datas internas e ids técnicos.
 */
export function diferencas(antes: Record<string, unknown>, depois: Record<string, unknown>, ignorar: string[] = ['updatedAt', 'createdAt', 'id', 'orgId']) {
  const a: Record<string, unknown> = {}; const d: Record<string, unknown> = {};
  const norm = (v: unknown) => (v instanceof Date ? v.toISOString() : v === undefined || v === '' ? null : v);
  for (const k of Object.keys(depois)) {
    if (ignorar.includes(k) || !(k in antes)) continue;
    if (JSON.stringify(norm(antes[k])) !== JSON.stringify(norm(depois[k]))) { a[k] = norm(antes[k]); d[k] = norm(depois[k]); }
  }
  return { antes: a, depois: d, campos: Object.keys(d) };
}
