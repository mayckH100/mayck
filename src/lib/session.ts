import { setCsrf } from './api';

/** Resposta de /api/auth/me. */
export interface Me {
  /** 2.4.0: grupo de compartilhamento (null = dados só neste aparelho). */
  household?: { id: string; role: 'dono' | 'membro'; ownerName: string | null } | null;
  user: { id: string; email: string; login?: string | null; mustChangePassword?: boolean; name: string; celular: string | null; isSuperAdmin: boolean; emailVerified: boolean; phoneVerified: boolean; renewalReminders: boolean; avatarUrl: string | null };
  subscription: Subscription;
  offlineGraceHours: number;
  csrfToken: string;
}
export interface Subscription {
  status: 'TRIAL' | 'ATIVA' | 'VENCIDA' | 'BLOQUEADA' | 'MASTER';
  active: boolean; validUntil: string | null; source: string; priceCents: number; trialDays: number;
  lastPayment: { at: string; amountCents: number | null } | null; checkedAt: string;
  /** 2.4.0: convidado — acesso pela assinatura de quem convidou (nome). */
  sharedBy?: string;
}

/**
 * Cache do status da assinatura para funcionar offline: guardado ao validar com o servidor e aceito sem internet
 * por até `offlineGraceHours` (padrão 72 h), e nunca além do vencimento. Ao abrir com internet, revalida.
 */
const KEY = 'kofre:sessao';
export interface Cached { me: Me; cachedAt: number }

export function saveSession(me: Me) {
  setCsrf(me.csrfToken);
  try { localStorage.setItem(KEY, JSON.stringify({ me: { ...me, csrfToken: '' }, cachedAt: Date.now() } satisfies Cached)); } catch { /* sem espaço */ }
}
export function loadCached(): Cached | null {
  try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v?.me?.user ? v : null; } catch { return null; }
}
export function clearSession() { setCsrf(''); try { localStorage.removeItem(KEY); } catch { /* ok */ } }

export type OfflineDecision = 'ok' | 'expired-cache' | 'subscription-ended';
/** Decide se o cache ainda libera o uso sem internet. */
export function offlineDecision(c: Cached, now = Date.now()): OfflineDecision {
  const s = c.me.subscription;
  if (!s.active) return 'subscription-ended';
  if (s.validUntil && Date.parse(s.validUntil) <= now) return 'subscription-ended';
  if (now - c.cachedAt > (c.me.offlineGraceHours || 72) * 3600_000) return 'expired-cache';
  return 'ok';
}

export const fmtDateTime = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const STATUS_LABEL: Record<Subscription['status'], string> = { TRIAL: 'Teste grátis', ATIVA: 'Ativa', VENCIDA: 'Vencida', BLOQUEADA: 'Bloqueada', MASTER: 'Master (acesso livre)' };
