import Dexie, { type Table } from 'dexie';
import { todayISO } from './dates';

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
  createdAt: number;
}

export interface Installment {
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
export interface Payment {
  id?: number;
  installmentId: number;
  billId: number;
  amountCents: number;
  /** Data do pagamento, AAAA-MM-DD (America/Sao_Paulo). */
  date: string;
  receiptId?: number;
  createdAt: number;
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
    this.on('populate', (tx) => {
      tx.table('incomeTypes').bulkAdd(
        ['Salário', 'Renda extra', 'Benefício', 'Outro'].map((name) => ({ name, builtin: true })),
      );
    });
  }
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
