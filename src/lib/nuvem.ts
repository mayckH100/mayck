import { db, getSetting, setSetting } from './db';
import { exportBackup, importBackup } from './backup';
import { ApiError, del, get, put } from './api';

/**
 * 2.8.0 — Seus dados na nuvem. Guarda no servidor a mesma cópia do backup em arquivo (com comprovantes),
 * cifrada. Com "Salvar automaticamente" ligado, cada mudança agenda um envio (junta mudanças seguidas).
 * Se outro aparelho salvou antes (409), o envio automático para e o app pede para escolher qual cópia vale.
 */
export interface NuvemInfo { exists: boolean; rev: number; sizeBytes: number; updatedAt: string | null; deviceName: string | null }

const K_AUTO = 'nuvemAuto';
const K_REV = 'nuvemRev';
const K_CONFLITO = 'nuvemConflito';
const K_LAST = 'nuvemUltimoEnvio';

export const nuvemInfo = () => get<NuvemInfo>('/nuvem');

function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) return 'Android';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Mac/.test(ua)) return 'Mac';
  return 'Navegador';
}

/** Mantém as chaves da nuvem depois de substituir os dados (o backup traz as do outro aparelho). */
async function keepKeys(rev: number, auto: boolean) {
  await setSetting(K_REV, rev);
  await setSetting(K_AUTO, auto);
  await setSetting(K_CONFLITO, false);
  await setSetting(K_LAST, new Date().toISOString());
}

let saving = false;
/** Envia a cópia deste aparelho. force = sobrescreve a da nuvem mesmo se outro aparelho salvou depois. */
export async function salvarNaNuvem(force = false): Promise<NuvemInfo> {
  if (saving) throw new Error('Já estamos salvando. Aguarde um instante.');
  saving = true;
  try {
    let baseRev = await getSetting<number>(K_REV, 0);
    if (force) baseRev = (await nuvemInfo()).rev;
    const json = await exportBackup();
    const r = await put<NuvemInfo>('/nuvem', { json, baseRev, deviceName: deviceName() });
    await keepKeys(r.rev, await getSetting<boolean>(K_AUTO, false));
    return r;
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) await setSetting(K_CONFLITO, true);
    throw e;
  } finally {
    saving = false;
  }
}

/** Substitui os dados deste aparelho pela cópia da nuvem. */
export async function restaurarDaNuvem() {
  const auto = await getSetting<boolean>(K_AUTO, false);
  const d = await get<{ rev: number; updatedAt: string; json: string }>('/nuvem/dados');
  const r = await importBackup(d.json);
  await keepKeys(d.rev, auto);
  return r;
}

export async function apagarDaNuvem() {
  await del('/nuvem');
  await setSetting(K_REV, 0);
  await setSetting(K_AUTO, false);
  await setSetting(K_CONFLITO, false);
}

export async function setAutoNuvem(on: boolean) { await setSetting(K_AUTO, on); if (on) scheduleNuvem(1000); }

/** Aparelho sem nenhum dado (instalação nova ou outro celular). */
export async function aparelhoVazio(): Promise<boolean> {
  const [b, i] = await Promise.all([db.bills.count(), db.incomes.count()]);
  return b === 0 && i === 0;
}

let enabled = false;
let timer: ReturnType<typeof setTimeout> | null = null;
export function setNuvemEnabled(on: boolean) { enabled = on; }

export function scheduleNuvem(delayMs = 20000) {
  if (!enabled) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(async () => {
    timer = null;
    if (!navigator.onLine || !(await getSetting<boolean>(K_AUTO, false)) || (await getSetting<boolean>(K_CONFLITO, false))) return;
    try { await salvarNaNuvem(); window.dispatchEvent(new CustomEvent('kofre:nuvem')); } catch { window.dispatchEvent(new CustomEvent('kofre:nuvem')); }
  }, delayMs);
}

let hooked = false;
export function watchNuvemChanges() {
  if (hooked) return;
  hooked = true;
  for (const t of [db.bills, db.installments, db.payments, db.incomes, db.incomeReceipts, db.incomeTypes, db.receipts]) {
    t.hook('creating', () => { scheduleNuvem(); });
    t.hook('updating', () => { scheduleNuvem(); });
    t.hook('deleting', () => { scheduleNuvem(); });
  }
}

/** Ao entrar: num aparelho vazio com cópia na nuvem, oferece restaurar (uma vez por aparelho). */
export async function ofertaRestaurar(): Promise<void> {
  if (localStorage.getItem('kofre:nuvem-oferta') || !(await aparelhoVazio())) return;
  const info = await nuvemInfo().catch(() => null);
  if (!info?.exists) return;
  localStorage.setItem('kofre:nuvem-oferta', '1');
  const quando = info.updatedAt ? new Date(info.updatedAt).toLocaleString('pt-BR') : '';
  if (!confirm(`Encontramos seus dados na nuvem (salvos em ${quando}${info.deviceName ? `, no ${info.deviceName}` : ''}). Restaurar neste aparelho?`)) return;
  await restaurarDaNuvem();
  await setAutoNuvem(true);
}
