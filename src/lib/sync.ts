import { db, type Bill, type Installment } from './db';
import { put, ApiError } from './api';
import { todayISO } from './dates';
import { remainingCents } from './payments';

/**
 * Sincronização MÍNIMA para os Alertas (só com consentimento na tela Perfil → Alertas):
 * descrição, valor (das parcelas em aberto, só o que falta pagar), vencimento e status das contas e parcelas, se tem boleto (sim/não), categoria,
 * e o total gasto no mês. Nunca vão: linha digitável, banco, comprovantes, rendas ou backup.
 */
export interface AlertsView {
  channels: { email: boolean; whatsapp: boolean };
  alerts: { due: boolean; dueDaysBefore: number; dueOnDay: boolean; newBill: boolean; limit: boolean };
  limits: { monthlyCents: number | null; byCategory: Record<string, number> };
  sync: { consent: boolean; consentAt: string | null; lastSyncAt: string | null };
  spent: { month: string | null; cents: number; byCategory: Record<string, number> };
  whatsapp: { available: boolean; phone: string | null; connected: boolean; optInAt: string | null; pendingPhone: string | null; signupPhone: string | null; permitAvailable?: boolean };
  recent: { type: string; at: string; status: string; channels: string }[];
}

const KEY = 'kofre:alertas';
export function cachedAlerts(): AlertsView | null {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}
export function saveAlerts(v: AlertsView | null) {
  try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* ok */ }
  window.dispatchEvent(new CustomEvent('kofre:alertas', { detail: v }));
}

/** Gasto do mês = soma das parcelas com vencimento no mês (pagas ou não), geral e por categoria da conta. */
export function monthSpending(insts: Installment[], bills: Map<number, Bill>, month: string) {
  let total = 0;
  const byCategory: Record<string, number> = {};
  for (const i of insts) {
    if (!i.dueDate.startsWith(month)) continue;
    total += i.amountCents;
    const cat = bills.get(i.billId)?.category;
    if (cat) byCategory[cat] = (byCategory[cat] ?? 0) + i.amountCents;
  }
  return { total, byCategory };
}

export async function buildSyncPayload(today = todayISO()) {
  const [bills, insts] = await Promise.all([db.bills.toArray(), db.installments.toArray()]);
  const byId = new Map(bills.map((b) => [b.id!, b]));
  const month = today.slice(0, 7);
  const { total, byCategory } = monthSpending(insts, byId, month);
  return {
    month, spentCents: total, spentByCategory: byCategory,
    bills: bills.map((b) => ({ localId: String(b.id), description: b.description.slice(0, 120), totalCents: b.totalCents, hasBoleto: !!b.boletoLine, category: b.category ?? null, createdAt: b.createdAt })),
    installments: insts.map((i) => ({ localId: String(i.id), billLocalId: String(i.billId), description: `${i.description}${i.total > 1 ? ` ${i.number}/${i.total}` : i.total === 0 ? ' (mensal)' : ''}`.slice(0, 140), amountCents: i.paid ? i.amountCents : remainingCents(i), dueDate: i.dueDate, paid: !!i.paid, category: byId.get(i.billId)?.category ?? null })),
  };
}

let timer: ReturnType<typeof setTimeout> | null = null;
let enabled = false;
export function setSyncEnabled(on: boolean) { enabled = on; }

/** Envia agora (se houver consentimento). Falhas silenciosas: tenta de novo na próxima mudança/abertura. */
export async function syncNow(): Promise<boolean> {
  const view = cachedAlerts();
  if (!enabled || !view?.sync.consent || !navigator.onLine) return false;
  try {
    await put('/alertas/sync', await buildSyncPayload());
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) saveAlerts({ ...view, sync: { ...view.sync, consent: false } });
    return false;
  }
}

/** Agenda uma sincronização (junta várias mudanças seguidas). */
export function scheduleSync(delayMs = 4000) {
  if (!enabled) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void syncNow(); }, delayMs);
}

/** Observa contas e parcelas no Dexie: qualquer mudança agenda a sincronização. */
let hooked = false;
export function watchLocalChanges() {
  if (hooked) return;
  hooked = true;
  for (const t of [db.bills, db.installments]) {
    t.hook('creating', () => { scheduleSync(); });
    t.hook('updating', () => { scheduleSync(); });
    t.hook('deleting', () => { scheduleSync(); });
  }
}
