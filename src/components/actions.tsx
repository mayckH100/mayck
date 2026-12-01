import { createContext, useContext } from 'react';
import type { Installment } from '../lib/db';

export interface Actions {
  /** "Pagar": quita o restante da parcela. */
  pay: (i: Installment) => void;
  /** "Pago parcial": lança um pagamento de parte do valor. */
  payPartial: (i: Installment) => void;
  /** "Comprovantes": lista os pagamentos da parcela. */
  viewPayments: (i: Installment) => void;
  viewReceipt: (receiptId: number) => void;
  newBill: (withBoleto?: boolean) => void;
}

export const ActionsContext = createContext<Actions>({ pay: () => {}, payPartial: () => {}, viewPayments: () => {}, viewReceipt: () => {}, newBill: () => {} });
export const useActions = () => useContext(ActionsContext);
