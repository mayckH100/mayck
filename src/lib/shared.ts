import Dexie from 'dexie';
import { db, getSetting, markRemote, onLocalChange, setSetting, SYNC_TABLES, type Installment, type Receipt, type SyncMeta, type SyncTable } from './db';
import { ApiError, get, post } from './api';
import { base64ToBlob, blobToBase64 } from './backup';

/**
 * 2.4.0 — Compartilhamento com parceiro/família.
 *
 * Só funciona para quem está em um grupo (dono ou convidado). Cada linha compartilhável tem um `uuid` igual em
 * todos os aparelhos; as referências entre tabelas (parcela → conta, pagamento → parcela/comprovante, renda → tipo…)
 * viajam como uuid e são traduzidas para o id local de cada aparelho.
 *
 * Envio: linhas com `dirty = 1` + lápides (uuids que já foram sincronizados e sumiram daqui = excluídos).
 * Busca: tudo o que mudou no servidor desde o último cursor (com 5 s de folga). Última gravação vence (updatedAt).
 * Comprovantes até 1,5 MB vão junto (base64); maiores ficam só no aparelho de quem lançou (`localOnly`).
 */
export const MAX_SHARED_RECEIPT_BYTES = 1.5 * 1024 * 1024;
const KEY_GROUP = 'compartilhado:grupo';
const KEY_CURSOR = 'compartilhado:cursor';
const KEY_KNOWN = 'compartilhado:conhecidos';
const KEY_PENDING = 'compartilhado:pendentes';
const OVERLAP_MS = 5000;
const BATCH_CHARS = 3_500_000;
const BATCH_MAX = 300;

/** Campos que apontam para outra tabela: [campo local, tabela de destino]. */
export const REFS: Record<SyncTable, [string, SyncTable][]> = {
  incomeTypes: [],
  incomes: [['typeId', 'incomeTypes']],
  incomeReceipts: [['incomeId', 'incomes']],
  receipts: [],
  bills: [],
  installments: [['billId', 'bills'], ['receiptId', 'receipts']],
  payments: [['installmentId', 'installments'], ['billId', 'bills'], ['receiptId', 'receipts']],
};
/** Referências que podem faltar sem impedir a gravação (comprovantes são opcionais). */
const OPTIONAL_REFS = new Set(['installments.receiptId', 'payments.receiptId']);
/** Nome do campo de referência no registro compartilhado: billId → billUuid. */
export const refKey = (field: string) => field.replace(/Id$/, 'Uuid');

export interface SharedRecord { table: SyncTable; uuid: string; updatedAt: number; deleted: boolean; data: Record<string, unknown> | null; updatedBy?: string | null }

const table = (t: SyncTable) => db.table(t) as Dexie.Table<SyncMeta & Record<string, unknown>, number>;

// ---------- Conversão local ⇄ compartilhado ----------
export async function toShared(t: SyncTable, row: SyncMeta & Record<string, unknown>, uuidOf: (t: SyncTable, id: number) => Promise<string | undefined>): Promise<Record<string, unknown>> {
  const { id: _id, uuid: _u, dirty: _d, updatedAt: _a, ...data } = row as Record<string, unknown>;
  for (const [field, target] of REFS[t]) {
    const v = data[field];
    delete data[field];
    if (typeof v === 'number') {
      const u = await uuidOf(target, v);
      if (u) data[refKey(field)] = u;
    }
  }
  if (t === 'receipts') {
    const r = row as unknown as Receipt;
    delete data.blob;
    if (!r.localOnly && r.blob && r.blob.size <= MAX_SHARED_RECEIPT_BYTES) data.data = await blobToBase64(r.blob);
    else data.localOnly = true;
  }
  return data;
}

/**
 * Converte o registro do servidor para a linha local. Retorna null se alguma referência ainda não chegou
 * (fica pendente) e undefined se o registro é inválido (falta uma referência obrigatória).
 */
export function fromShared(t: SyncTable, data: Record<string, unknown>, idOf: (t: SyncTable, uuid: string) => number | undefined): Record<string, unknown> | null | undefined {
  const row: Record<string, unknown> = { ...data };
  for (const [field, target] of REFS[t]) {
    const u = row[refKey(field)];
    delete row[refKey(field)];
    if (typeof u !== 'string') { delete row[field]; if (OPTIONAL_REFS.has(`${t}.${field}`)) continue; return undefined; }
    const id = idOf(target, u);
    if (id == null) { if (OPTIONAL_REFS.has(`${t}.${field}`)) { delete row[field]; continue; } return null; }
    row[field] = id;
  }
  if (t === 'receipts') {
    const mime = String(row.mime || 'application/octet-stream');
    if (typeof row.data === 'string' && !row.localOnly) row.blob = base64ToBlob(row.data, mime);
    else { row.blob = new Blob([], { type: mime }); row.localOnly = true; }
    delete row.data;
  }
  return row;
}

// ---------- Estado do aparelho ----------
type Known = Partial<Record<SyncTable, string[]>>;
export async function currentGroup(): Promise<string | null> { return getSetting<string | null>(KEY_GROUP, null); }

/** Há dados financeiros neste aparelho? (tipos de renda padrão não contam) */
export async function hasLocalData(): Promise<boolean> {
  const counts = await Promise.all([db.bills.count(), db.incomes.count(), db.installments.count(), db.payments.count()]);
  return counts.some((n) => n > 0) || (await db.incomeTypes.filter((t) => !t.builtin).count()) > 0;
}

/**
 * Liga este aparelho a um grupo. `juntar`: os dados daqui sobem para o grupo. `substituir`: apaga os dados
 * financeiros deste aparelho e fica só com os do grupo.
 */
export async function joinGroup(groupId: string, mode: 'juntar' | 'substituir'): Promise<void> {
  if (mode === 'substituir') {
    const tabs = SYNC_TABLES.map(table);
    await db.transaction('rw', tabs, async () => {
      markRemote();
      for (const t of SYNC_TABLES) {
        if (t === 'incomeTypes') await db.incomeTypes.filter((x) => !x.builtin).delete();
        else await table(t).clear();
      }
    });
  } else {
    // Tudo o que existe aqui vai para o grupo.
    await db.transaction('rw', SYNC_TABLES.map(table), async () => {
      markRemote();
      for (const t of SYNC_TABLES) await table(t).toCollection().modify((r) => { r.dirty = 1; r.updatedAt = r.updatedAt ?? Date.now(); });
    });
  }
  await setSetting(KEY_KNOWN, {});
  await setSetting(KEY_CURSOR, null);
  await setSetting(KEY_PENDING, []);
  await setSetting(KEY_GROUP, groupId);
}

/** Sai do grupo neste aparelho (os dados continuam aqui). */
export async function leaveGroup(): Promise<void> {
  stopSharedSync();
  await Promise.all([setSetting(KEY_GROUP, null), setSetting(KEY_CURSOR, null), setSetting(KEY_KNOWN, {}), setSetting(KEY_PENDING, [])]);
}

// ---------- Envio ----------
interface Change { table: SyncTable; uuid: string; updatedAt: number; deleted: boolean; data?: Record<string, unknown> }

export async function collectChanges(): Promise<Change[]> {
  const known = await getSetting<Known>(KEY_KNOWN, {});
  const uuidCache = new Map<string, string | undefined>();
  const uuidOf = async (t: SyncTable, id: number) => {
    const k = `${t}:${id}`;
    if (!uuidCache.has(k)) uuidCache.set(k, (await table(t).get(id))?.uuid);
    return uuidCache.get(k);
  };
  const out: Change[] = [];
  for (const t of SYNC_TABLES) {
    const rows = await table(t).where('dirty').equals(1).toArray();
    // Tipos de renda padrão são iguais em todo aparelho (uuid fixo): não precisam subir.
    for (const r of rows) if (r.uuid && !(t === 'incomeTypes' && r.builtin)) out.push({ table: t, uuid: r.uuid, updatedAt: r.updatedAt ?? Date.now(), deleted: false, data: await toShared(t, r, uuidOf) });
    const present = new Set((await table(t).orderBy('uuid').keys()) as string[]);
    for (const u of known[t] ?? []) if (!present.has(u)) out.push({ table: t, uuid: u, updatedAt: Date.now(), deleted: true });
  }
  return out;
}

function batches(changes: Change[]): Change[][] {
  const out: Change[][] = [];
  let cur: Change[] = [];
  let size = 0;
  for (const c of changes) {
    const len = JSON.stringify(c).length;
    if (cur.length && (size + len > BATCH_CHARS || cur.length >= BATCH_MAX)) { out.push(cur); cur = []; size = 0; }
    cur.push(c); size += len;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Envia o que mudou neste aparelho. Retorna quantos registros foram enviados. */
export async function pushChanges(send: (changes: Change[]) => Promise<unknown> = (changes) => post('/compartilhado/sync', { changes })): Promise<number> {
  const changes = await collectChanges();
  let n = 0;
  for (const batch of batches(changes)) {
    await send(batch.map(({ data, ...c }) => (c.deleted ? c : { ...c, data })));
    await db.transaction('rw', [...SYNC_TABLES.map(table), db.settings], async () => {
      markRemote();
      const known = await getSetting<Known>(KEY_KNOWN, {});
      for (const c of batch) {
        const set = new Set(known[c.table] ?? []);
        if (c.deleted) set.delete(c.uuid);
        else {
          set.add(c.uuid);
          // Só limpa se não mudou de novo durante o envio.
          await table(c.table).where('uuid').equals(c.uuid).modify((r) => { if (r.updatedAt === c.updatedAt) r.dirty = 0; });
        }
        known[c.table] = [...set];
      }
      await setSetting(KEY_KNOWN, known);
    });
    n += batch.length;
  }
  return n;
}

// ---------- Recebimento ----------
/** Aplica registros vindos do servidor. Os que dependem de algo que ainda não chegou ficam pendentes. Retorna quantos mudaram aqui. */
export async function applyRemote(records: SharedRecord[]): Promise<number> {
  const order = (t: SyncTable) => SYNC_TABLES.indexOf(t);
  const pendingBefore = await getSetting<SharedRecord[]>(KEY_PENDING, []);
  // O mais novo de cada uuid vence (pendentes antigos + novos).
  const byKey = new Map<string, SharedRecord>();
  for (const r of [...pendingBefore, ...records]) {
    const k = `${r.table}:${r.uuid}`;
    const cur = byKey.get(k);
    if (!cur || r.updatedAt >= cur.updatedAt) byKey.set(k, r);
  }
  const list = [...byKey.values()].filter((r) => (SYNC_TABLES as readonly string[]).includes(r.table)).sort((a, b) => order(a.table) - order(b.table));
  let changed = 0;
  const pending: SharedRecord[] = [];
  const touchedInstallments = new Set<number>();
  await db.transaction('rw', [...SYNC_TABLES.map(table), db.settings], async () => {
    markRemote();
    const known = await getSetting<Known>(KEY_KNOWN, {});
    const idCache = new Map<string, number | undefined>();
    // Mapa uuid → id local (pelo índice, sem carregar os comprovantes).
    const loadIds = (t: SyncTable) => table(t).orderBy('uuid').eachKey((key, cursor) => { idCache.set(`${t}:${String(key)}`, cursor.primaryKey as number); });
    for (const t of SYNC_TABLES) await loadIds(t);
    const idOf = (t: SyncTable, u: string) => idCache.get(`${t}:${u}`);
    for (const rec of list) {
      const tb = table(rec.table);
      const local = await tb.where('uuid').equals(rec.uuid).first();
      if (local && local.dirty === 1 && (local.updatedAt ?? 0) >= rec.updatedAt) continue; // a versão daqui é mais nova
      const set = new Set(known[rec.table] ?? []);
      if (rec.deleted) {
        if (local) {
          if (rec.table === 'payments') touchedInstallments.add(local.installmentId as number);
          await tb.delete(local.id as number);
          idCache.delete(`${rec.table}:${rec.uuid}`);
          changed++;
        }
        set.delete(rec.uuid);
        known[rec.table] = [...set];
        continue;
      }
      if (local && local.dirty !== 1 && local.updatedAt === rec.updatedAt) { set.add(rec.uuid); known[rec.table] = [...set]; continue; } // já está igual
      const row = fromShared(rec.table, rec.data ?? {}, idOf);
      if (row === undefined) continue; // inválido: ignora
      if (row === null) { pending.push(rec); continue; }
      // Tipo de renda padrão: casa pelo uuid fixo; nome/flag vêm do próprio aparelho.
      const full: Record<string, unknown> = { ...row, uuid: rec.uuid, updatedAt: rec.updatedAt, dirty: 0 };
      if (local) {
        if (rec.table === 'payments' && local.installmentId !== full.installmentId) touchedInstallments.add(local.installmentId as number);
        await tb.put({ ...full, id: local.id });
      } else {
        const id = await tb.add(full as never);
        idCache.set(`${rec.table}:${rec.uuid}`, id as number);
      }
      if (rec.table === 'payments') touchedInstallments.add(full.installmentId as number);
      set.add(rec.uuid);
      known[rec.table] = [...set];
      changed++;
    }
    // Soma dos pagamentos e status das parcelas mexidas (derivados: cada aparelho recalcula).
    for (const instId of touchedInstallments) {
      const it = await db.installments.get(instId);
      if (!it) continue;
      const pays = await db.payments.where('installmentId').equals(instId).toArray();
      const sum = pays.reduce((s, p) => s + p.amountCents, 0);
      const paid = sum >= it.amountCents && sum > 0 ? 1 : 0;
      const last = pays.reduce((m, p) => Math.max(m, p.createdAt), 0);
      if (it.paidCents !== sum || it.paid !== paid) await db.installments.update(instId, { paidCents: sum, paid, paidAt: paid ? last || Date.now() : undefined } as Partial<Installment>);
    }
    await setSetting(KEY_KNOWN, known);
    await setSetting(KEY_PENDING, pending);
  });
  return changed;
}

/** Busca no servidor o que mudou desde o último cursor (todas as páginas) e aplica. */
export async function pullChanges(fetchPage: (since: string | null, after: string | null) => Promise<{ records: SharedRecord[]; next: string | null; cursor: string | null }> =
  (since, after) => get(`/compartilhado/sync?${new URLSearchParams({ ...(since ? { since } : {}), ...(after ? { after } : {}) })}`)): Promise<number> {
  const cursor = await getSetting<string | null>(KEY_CURSOR, null);
  const since = cursor ? new Date(Date.parse(cursor) - OVERLAP_MS).toISOString() : null;
  const all: SharedRecord[] = [];
  let after: string | null = null;
  let last = cursor;
  for (let i = 0; i < 200; i++) {
    const page = await fetchPage(since, after);
    all.push(...page.records);
    if (page.cursor && (!last || page.cursor > last)) last = page.cursor;
    if (!page.next) break;
    after = page.next;
  }
  const hasPending = (await getSetting<SharedRecord[]>(KEY_PENDING, [])).length > 0;
  const n = all.length || hasPending ? await applyRemote(all) : 0;
  if (last) await setSetting(KEY_CURSOR, last);
  return n;
}

// ---------- Agendamento (ao abrir, ao voltar para o app, a cada 30 s e depois de cada mudança) ----------
let active: string | null = null;
let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let interval: ReturnType<typeof setInterval> | null = null;
let unlisten: (() => void) | null = null;
let onGone: (() => void) | null = null;
const onVisible = () => { if (document.visibilityState === 'visible') void syncShared(); };
const onOnline = () => void syncShared();

export type SharedStatus = { state: 'parado' | 'sincronizando' | 'ok' | 'offline' | 'erro'; at?: number; message?: string };
let status: SharedStatus = { state: 'parado' };
const statusListeners = new Set<(s: SharedStatus) => void>();
export const sharedStatus = () => status;
export function onSharedStatus(fn: (s: SharedStatus) => void): () => void { statusListeners.add(fn); return () => statusListeners.delete(fn); }
function setStatus(s: SharedStatus) { status = s; for (const fn of statusListeners) fn(s); }

/** Envia e busca agora (uma execução por vez; pedidos durante a execução viram mais uma rodada). */
export function syncShared(): Promise<void> {
  if (!active) return Promise.resolve();
  if (running) { again = true; return running; }
  running = (async () => {
    do {
      again = false;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) { setStatus({ state: 'offline', at: status.at }); break; }
      setStatus({ state: 'sincronizando', at: status.at });
      try {
        await pushChanges();
        await pullChanges();
        setStatus({ state: 'ok', at: Date.now() });
      } catch (e) {
        if (e instanceof ApiError && (e.status === 403 || e.status === 401)) { onGone?.(); stopSharedSync(); return; }
        setStatus({ state: e instanceof ApiError && e.offline ? 'offline' : 'erro', at: status.at, message: (e as Error).message });
        break;
      }
    } while (again && active);
  })().finally(() => { running = null; });
  return running;
}

export function scheduleSharedSync(delayMs = 1500) {
  if (!active) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void syncShared(); }, delayMs);
}

/** Liga a sincronização deste aparelho com o grupo. `gone` é chamado se o acesso ao grupo acabar. */
export function startSharedSync(groupId: string, gone?: () => void) {
  if (active === groupId) return;
  stopSharedSync();
  active = groupId;
  onGone = gone ?? null;
  unlisten = onLocalChange(() => scheduleSharedSync());
  interval = setInterval(() => void syncShared(), 30_000);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onOnline);
  void syncShared();
}

export function stopSharedSync() {
  active = null;
  if (timer) clearTimeout(timer);
  if (interval) clearInterval(interval);
  timer = null; interval = null;
  unlisten?.(); unlisten = null;
  if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
  if (typeof window !== 'undefined') window.removeEventListener('online', onOnline);
  setStatus({ state: 'parado' });
}
