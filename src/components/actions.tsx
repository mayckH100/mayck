import { createContext, useContext } from 'react';
import type { Installment } from '../lib/db';

export interface Actions {
  pay: (i: Installment) => void;
  viewReceipt: (receiptId: number) => void;
  newBill: (withBoleto?: boolean) => void;
}

export const ActionsContext = createContext<Actions>({ pay: () => {}, viewReceipt: () => {}, newBill: () => {} });
export const useActions = () => useContext(ActionsContext);
