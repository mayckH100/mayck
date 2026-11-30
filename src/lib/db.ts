import Dexie, { type Table } from 'dexie';

export type Recurrence = 'unica' | 'mensal';

export interface IncomeType {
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

export interface Income {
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
  createdAt: number;
}

/** Marca uma ocorrência de recebimento como recebida. */
export interface IncomeReceipt {
  id?: number;
  incomeId: number;
  occurrenceDate: string;
  receivedAt: number;
}

export interface Bill {
  id?: number;
  description: string;
  totalCents: number;
  installmentsCount: number;
  boletoLine?: string;
  bankName?: string;
  /** Categoria opcional (limite de gastos por categoria). */
  category?: string;
  createdAt: number;
}

export interface Installment {
  id?: number;
  billId: number;
  description: string;
  number: number;
  total: number;
  amountCents: number;
  dueDate: string;
  /** 0 = em aberto, 1 = paga (número para poder indexar) */
  paid: 0 | 1;
  paidAt?: number;
  receiptId?: number;
}

export interface Receipt {
  id?: number;
  blob: Blob;
  mime: string;
  name: string;
  size: number;
  createdAt: number;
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
    this.on('populate', (tx) => {
      tx.table('incomeTypes').bulkAdd(
        ['Salário', 'Renda extra', 'Benefício', 'Outro'].map((name) => ({ name, builtin: true })),
      );
    });
  }
}

export const db = new KofreDB();

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const s = await db.settings.get(key);
  return (s?.value as T) ?? fallback;
}

export async function setSetting(key: string, value: unknown) {
  await db.settings.put({ key, value });
}
