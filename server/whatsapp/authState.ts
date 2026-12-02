import { BufferJSON, initAuthCreds, proto, type AuthenticationCreds, type AuthenticationState, type SignalDataTypeMap } from '@whiskeysockets/baileys';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db.js';
import { decryptText, deriveKey, encryptText } from '../lib/crypto.js';

/**
 * 2.5.0 — estado de autenticação do Baileys guardado no banco (tabela WaAuthState), cifrado com AES-256-GCM.
 * Mesmo desenho do MCKBOT (server/whatsapp/qr/authState.ts): substitui o useMultiFileAuthState, que grava em
 * disco (o disco do Render Free some a cada reinício/deploy). A chave é derivada do SESSION_SECRET já existente.
 */
const CREDS = 'creds';
const key = () => deriveKey('whatsapp-session');

/** Serializa as gravações por sessão (evita corrida de upsert na mesma chave). */
const chains = new Map<string, Promise<unknown>>();
function serialize<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(sessionId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  chains.set(sessionId, next.catch(() => undefined));
  return next;
}

export const sealValue = (value: unknown) => encryptText(JSON.stringify(value, BufferJSON.replacer), key());
export const openValue = (enc: string) => JSON.parse(decryptText(enc, key()), BufferJSON.reviver);

function upsertOp(sessionId: string, type: string, keyId: string, value: unknown) {
  const dataEnc = sealValue(value);
  return prisma.waAuthState.upsert({
    where: { sessionId_type_keyId: { sessionId, type, keyId } },
    create: { sessionId, type, keyId, dataEnc },
    update: { dataEnc },
  });
}

/** Espera as gravações pendentes (antes de reconectar e no desligamento): chave do Signal perdida = "Aguardando mensagem". */
export async function flushAuthState(sessionId?: string): Promise<void> {
  const pending = sessionId ? [chains.get(sessionId)] : [...chains.values()];
  await Promise.all(pending.map((p) => (p ?? Promise.resolve()).catch(() => undefined)));
}

/** Pareamento por código pedido e não concluído: não é uma sessão válida. */
export const isPendingPairing = (c: Partial<AuthenticationCreds> | null | undefined) => !!c?.pairingCode && !c.registered;

export async function hasSavedSession(sessionId: string): Promise<boolean> {
  const row = await prisma.waAuthState.findUnique({ where: { sessionId_type_keyId: { sessionId, type: CREDS, keyId: '' } } });
  if (!row) return false;
  try {
    const creds = openValue(row.dataEnc) as AuthenticationCreds;
    return !!creds.me?.id && !isPendingPairing(creds);
  } catch { return false; }
}

export async function clearAuthState(sessionId: string) {
  await serialize(sessionId, () => prisma.waAuthState.deleteMany({ where: { sessionId } }));
}

export async function useDbAuthState(sessionId: string): Promise<{ state: AuthenticationState; saveCreds: () => Promise<void> }> {
  await (chains.get(sessionId) ?? Promise.resolve());
  const row = await prisma.waAuthState.findUnique({ where: { sessionId_type_keyId: { sessionId, type: CREDS, keyId: '' } } });
  let creds: AuthenticationCreds;
  try {
    creds = row ? (openValue(row.dataEnc) as AuthenticationCreds) : initAuthCreds();
  } catch {
    // Ilegível (ex.: SESSION_SECRET trocado): recomeça com um novo pareamento.
    await clearAuthState(sessionId);
    creds = initAuthCreds();
  }
  if (isPendingPairing(creds)) { await clearAuthState(sessionId); creds = initAuthCreds(); }

  const state: AuthenticationState = {
    creds,
    keys: {
      get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
        const out: { [id: string]: SignalDataTypeMap[T] } = {};
        if (!ids.length) return out;
        const rows = await prisma.waAuthState.findMany({ where: { sessionId, type, keyId: { in: ids } } });
        for (const r of rows) {
          try {
            let v = openValue(r.dataEnc);
            if (type === 'app-state-sync-key' && v) v = proto.Message.AppStateSyncKeyData.fromObject(v);
            out[r.keyId] = v;
          } catch { /* chave ilegível = ausente */ }
        }
        return out;
      },
      // Lote atômico (transação), com até 3 tentativas: o Baileys espera esta promessa para considerar a chave salva.
      set: async (data) => serialize(sessionId, async () => {
        if (!Object.values(data).some((e) => e && Object.keys(e).length)) return;
        const build = () => {
          const ops: Prisma.PrismaPromise<unknown>[] = [];
          for (const [type, entries] of Object.entries(data)) {
            for (const [keyId, value] of Object.entries(entries ?? {})) {
              ops.push(value ? upsertOp(sessionId, type, keyId, value) : prisma.waAuthState.deleteMany({ where: { sessionId, type, keyId } }));
            }
          }
          return ops;
        };
        let lastErr: unknown;
        for (let t = 0; t < 3; t++) {
          try { await prisma.$transaction(build()); return; } catch (e) { lastErr = e; await new Promise((r) => setTimeout(r, 200 * (t + 1))); }
        }
        throw lastErr;
      }),
      clear: async () => clearAuthState(sessionId),
    },
  };
  return { state, saveCreds: () => serialize(sessionId, async () => { await upsertOp(sessionId, CREDS, '', state.creds); }) };
}
