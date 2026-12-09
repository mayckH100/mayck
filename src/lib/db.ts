import Dexie, { type Table } from 'dexie';
import { todayISO } from './dates';

export type Recurrence = 'unica' | 'mensal';

/**
 * 2.4.0 — campos de sincronização (compartilhamento com parceiro/família). Preenchidos sozinhos pelos ganchos do
 * banco: `uuid` estável (o mesmo em todos os aparelhos), `updatedAt` (última mudança, ms) e `dirty` (1 = mudou aqui
 * e ainda não foi enviado). Quem não compartilha também ganha os campos, mas nada sai do aparelho.
 */
export interface SyncMeta {
  uuid?: string;
  updatedAt?: number;
  dirty?: 0 | 1;
}

export interface IncomeType extends SyncMeta {
  id?: number;
  name: string;
  builtin?: boolean;
}

/** Salário calculado a partir do bruto (só no aparelho): entrada, resultado e quando foi calculado. */
export interface IncomeSalario {
  input: import('./folha/salario').SalarioInput;
  resultado: import('./folha/salario').SalarioResultado;
  calculadoEm: number;
}

export interface Income extends SyncMeta {
  id?: number;
  description: string;
  typeId: number;
  amountCents: number;
  recurrence: Recurrence;
  /** única: data do recebimento; mensal: data do 1º recebimento (o dia define a recorrência) */
  startDate: string;
  /** mensal: último mês (opcional) */
  endDate?: string;
  /** Presente quando a renda foi cadastrada pelo salário bruto: amountCents é o LÍQUIDO. */
  salario?: IncomeSalario;
  /** 2.11.0: receita vinda do extrato do banco (OFX ou PDF). Campos sem índice: não muda o esquema do banco. */
  origin?: 'ofx' | 'pdf';
  /** 2.11.0: id da linha do extrato ("ofx:…" ou "pdf:…") — impede importar a mesma entrada duas vezes. */
  importId?: string;
  /** 2.11.0: quem pagou (nome do Pix, empresa, "Salário"…). */
  payer?: string;
  /** 2.11.0: categoria da entrada (ex.: "Estorno/devolução"). */
  category?: string;
  /** 2.11.0: estorno/devolução de uma saída importada (importId da saída original). */
  refundOf?: string;
  createdAt: number;
}

/** Marca uma ocorrência de recebimento como recebida. */
export interface IncomeReceipt extends SyncMeta {
  id?: number;
  incomeId: number;
  occurrenceDate: string;
  receivedAt: number;
}

export interface Bill extends SyncMeta {
  id?: number;
  description: string;
  totalCents: number;
  installmentsCount: number;
  boletoLine?: string;
  bankName?: string;
  /** Categoria opcional (limite de gastos por categoria). */
  category?: string;
  /** 2.3.0: conta que se repete todo mês (ex.: aluguel), sem nº de parcelas. Ausente = conta parcelada/avulsa. */
  recurrence?: 'mensal';
  /** 1 = gerando os meses; 0 = recorrência desativada (meses já gerados ficam). */
  recurringActive?: 0 | 1;
  /** Dia do vencimento (1 a 31; nos meses curtos cai no último dia). */
  recurringDay?: number;
  /** 1º vencimento (AAAA-MM-DD): define o "mês 1". */
  recurringStart?: string;
  /** Valor mensal usado nos meses gerados daqui para a frente. */
  recurringAmountCents?: number;
  /** Ao reativar: 1º vencimento a gerar de novo (os meses do período desativado não são criados). */
  recurringFrom?: string;
  /** Quando a recorrência foi desativada (AAAA-MM-DD). */
  recurringEndedAt?: string;
  /** 2.7.0: forma de pagamento (despesas lançadas por comprovante). */
  paymentMethod?: PaymentMethod;
  /** 2.7.0: de onde veio a despesa (ausente = cadastrada no app). */
  origin?: 'whatsapp' | 'ofx' | 'pdf';
  /** 2.7.0: estabelecimento lido do comprovante. */
  merchant?: string;
  /** 2.7.0: id do item no servidor (comprovante pelo WhatsApp) — impede importar duas vezes. */
  importId?: string;
  createdAt: number;
}

/** 2.7.0 — forma de pagamento. */
export type PaymentMethod = 'credito' | 'debito' | 'pix' | 'dinheiro' | 'boleto' | 'outro';
export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  credito: 'Cartão de crédito', debito: 'Cartão de débito', pix: 'Pix', dinheiro: 'Dinheiro', boleto: 'Boleto', outro: 'Outro',
};
export const ORIGIN_LABEL: Record<'whatsapp' | 'ofx' | 'pdf', string> = { whatsapp: 'Comprovante via WhatsApp', ofx: 'Extrato do banco', pdf: 'Extrato do banco (PDF)' };

export interface Installment extends SyncMeta {
  id?: number;
  billId: number;
  description: string;
  /** Nº da parcela; na conta recorrente, o nº do mês desde o início (mês 1, 2, 3…). */
  number: number;
  /** Nº de parcelas; 0 = conta recorrente mensal (sem fim). */
  total: number;
  amountCents: number;
  dueDate: string;
  /** 0 = em aberto ou parcial, 1 = paga (número para poder indexar). Derivado dos pagamentos (baixa automática). */
  paid: 0 | 1;
  /** Soma dos pagamentos lançados (centavos). Mantida junto com `payments`. */
  paidCents?: number;
  /** Quando foi quitada (instante do último pagamento que completou a parcela). */
  paidAt?: number;
  /** Legado (até a 2.1.1): comprovante da baixa única. Na 2.2.0 vira um pagamento em `payments`. */
  receiptId?: number;
}

/** Um pagamento (total ou parcial) de uma parcela, com comprovante opcional. */
export interface Payment extends SyncMeta {
  id?: number;
  installmentId: number;
  billId: number;
  amountCents: number;
  /** Data do pagamento, AAAA-MM-DD (America/Sao_Paulo). */
  date: string;
  receiptId?: number;
  createdAt: number;
}

export interface Receipt extends SyncMeta {
  id?: number;
  blob: Blob;
  mime: string;
  name: string;
  size: number;
  createdAt: number;
  /** 2.4.0: comprovante lançado em outro aparelho e grande demais para compartilhar: o arquivo ficou lá. */
  localOnly?: boolean;
}

export interface Setting {
  key: string;
  value: unknown;
}

export class KofreDB extends Dexie {
  incomeTypes!: Table<IncomeType, number>;
  incomes!: Table<Income, number>;
  incomeReceipts!: Table<IncomeReceipt, number>;
  bills!: Table<Bill, number>;
  installments!: Table<Installment, number>;
  receipts!: Table<Receipt, number>;
  payments!: Table<Payment, number>;
  settings!: Table<Setting, string>;

  constructor(name = 'minha-caixa-kofre') {
    super(name);
    this.version(1).stores({
      incomeTypes: '++id, name',
      incomes: '++id, typeId, recurrence, startDate',
      incomeReceipts: '++id, incomeId, occurrenceDate, [incomeId+occurrenceDate]',
      bills: '++id, createdAt',
      installments: '++id, billId, dueDate, paid',
      receipts: '++id',
      settings: 'key',
    });
    // 2.2.0: pagamentos por parcela (total/parcial). Parcelas já pagas viram um pagamento único equivalente.
    this.version(2).stores({ payments: '++id, installmentId, billId, date' }).upgrade(async (tx) => {
      const its = (await tx.table('installments').toArray()) as Installment[];
      for (const it of its) {
        const pay = legacyPaymentFor(it);
        if (pay) await tx.table('payments').add(pay);
        await tx.table('installments').update(it.id!, { paidCents: pay ? pay.amountCents : 0, receiptId: undefined });
      }
    });
    // 2.3.0: conta recorrente mensal (campos novos opcionais em bills; contas existentes não mudam).
    this.version(3).stores({ bills: '++id, createdAt, recurrence' });
    // 2.4.0: uuid/updatedAt/dirty em tudo o que pode ser compartilhado. Linhas existentes ganham uuid e ficam
    // "a enviar" (dirty = 1), mas só sobem se a pessoa ligar o compartilhamento.
    this.version(4).stores({
      incomeTypes: '++id, name, uuid, dirty',
      incomes: '++id, typeId, recurrence, startDate, uuid, dirty',
      incomeReceipts: '++id, incomeId, occurrenceDate, [incomeId+occurrenceDate], uuid, dirty',
      bills: '++id, createdAt, recurrence, uuid, dirty',
      installments: '++id, billId, dueDate, paid, uuid, dirty',
      receipts: '++id, uuid, dirty',
      payments: '++id, installmentId, billId, date, uuid, dirty',
    }).upgrade(async (tx) => {
      const now = Date.now();
      for (const t of SYNC_TABLES) {
        await tx.table(t).toCollection().modify((row: SyncMeta & { builtin?: boolean; name?: string }) => {
          if (!row.uuid) row.uuid = t === 'incomeTypes' && row.builtin && row.name ? builtinTypeUuid(row.name) : newUuid();
          row.updatedAt = row.updatedAt ?? now;
          row.dirty = 1;
        });
      }
    });
    // 2.7.0: despesas vindas de comprovante pelo WhatsApp (forma de pagamento, origem, estabelecimento, importId).
    this.version(5).stores({ bills: '++id, createdAt, recurrence, uuid, dirty, importId' });
    this.on('populate', (tx) => {
      tx.table('incomeTypes').bulkAdd(
        ['Salário', 'Renda extra', 'Benefício', 'Outro'].map((name) => ({ name, builtin: true, uuid: builtinTypeUuid(name) })),
      );
    });
    for (const t of SYNC_TABLES) installSyncHooks(this.table(t));
  }
}

/** Tabelas compartilháveis, na ordem em que dependem umas das outras. */
export const SYNC_TABLES = ['incomeTypes', 'incomes', 'incomeReceipts', 'receipts', 'bills', 'installments', 'payments'] as const;
export type SyncTable = typeof SYNC_TABLES[number];

export function newUuid(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Tipos de renda padrão têm o mesmo uuid em todos os aparelhos (ex.: "builtin-renda-extra"). */
export function builtinTypeUuid(name: string): string {
  return 'builtin-' + name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** Transação que aplica dados vindos de outro aparelho: não marca nada como "a enviar". */
export const REMOTE_FLAG = '__kofreRemote';
export function markRemote(): void {
  const t = Dexie.currentTransaction as unknown as Record<string, unknown> | null;
  if (t) t[REMOTE_FLAG] = true;
}
const isRemote = (t: unknown): boolean => {
  let cur = t as { parent?: unknown; [REMOTE_FLAG]?: boolean } | null | undefined;
  while (cur) { if (cur[REMOTE_FLAG]) return true; cur = cur.parent as typeof cur; }
  return false;
};

type ChangeListener = (table: SyncTable) => void;
const listeners = new Set<ChangeListener>();
/** Avisa a cada mudança feita NESTE aparelho (para agendar o envio). Retorna a função para parar de ouvir. */
export function onLocalChange(fn: ChangeListener): () => void { listeners.add(fn); return () => listeners.delete(fn); }
const notify = (t: SyncTable) => { for (const fn of listeners) { try { fn(t); } catch { /* ok */ } } };

function installSyncHooks(table: Table<SyncMeta, number>) {
  const name = table.name as SyncTable;
  table.hook('creating', (_pk, obj, trans) => {
    if (!obj.uuid) obj.uuid = newUuid();
    if (isRemote(trans)) return;
    obj.updatedAt = Date.now();
    obj.dirty = 1;
    notify(name);
  });
  table.hook('updating', (mods, _pk, obj, trans) => {
    const extra: Partial<SyncMeta> = {};
    if (!obj.uuid && !('uuid' in (mods as object))) extra.uuid = newUuid();
    if (isRemote(trans)) return extra;
    notify(name);
    return { ...extra, updatedAt: Date.now(), dirty: 1 };
  });
  table.hook('deleting', (_pk, _obj, trans) => { if (!isRemote(trans)) notify(name); });
}

/**
 * Converte a baixa antiga (paid=1 + receiptId) em um pagamento único do valor da parcela, na data da baixa.
 * Retorna null se a parcela não estava paga.
 */
export function legacyPaymentFor(it: Installment): Payment | null {
  if (it.paid !== 1) return null;
  const at = it.paidAt ?? Date.now();
  const date = todayISO(new Date(at));
  const p: Payment = { installmentId: it.id!, billId: it.billId, amountCents: it.amountCents, date, createdAt: at };
  if (it.receiptId != null) p.receiptId = it.receiptId;
  return p;
}

export const db = new KofreDB();

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const s = await db.settings.get(key);
  return (s?.value as T) ?? fallback;
}

export async function setSetting(key: string, value: unknown) {
  await db.settings.put({ key, value });
}
