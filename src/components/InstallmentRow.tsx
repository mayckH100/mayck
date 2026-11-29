import type { ReactNode } from 'react';
import type { Installment } from '../lib/db';
import { formatBRL } from '../lib/money';
import { formatBR, todayISO, diffDays } from '../lib/dates';
import { dueStatus } from '../lib/pending';
import { useActions } from './actions';

export function statusText(dueDate: string, today: string) {
  const s = dueStatus(dueDate, today);
  if (s === 'vencida') { const d = diffDays(today, dueDate); return `vencida há ${d} dia${d > 1 ? 's' : ''}`; }
  if (s === 'hoje') return 'vence hoje';
  const d = diffDays(dueDate, today);
  return d === 1 ? 'vence amanhã' : `vence em ${d} dias`;
}

export function InstallmentRow({ it, showDescription = true, extra }: { it: Installment; showDescription?: boolean; extra?: ReactNode }) {
  const { pay, viewReceipt } = useActions();
  const today = todayISO();
  const st = it.paid ? 'paga' : dueStatus(it.dueDate, today);
  return (
    <li className={`item st-${st}`}>
      <div className="item-main">
        <span className="item-title">
          {showDescription ? it.description : `Parcela ${it.number}/${it.total}`}
          {showDescription && it.total > 1 && <small> · {it.number}/{it.total}</small>}
        </span>
        <span className="item-sub">
          {formatBR(it.dueDate)} · {it.paid ? `paga em ${new Date(it.paidAt!).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}` : statusText(it.dueDate, today)}
        </span>
      </div>
      <div className="item-side">
        <span className="item-amount">{formatBRL(it.amountCents)}</span>
        {it.paid
          ? <button className="btn tiny ghost" onClick={() => it.receiptId && viewReceipt(it.receiptId)}>🧾 Comprovante</button>
          : <button className="btn tiny primary" onClick={() => pay(it)}>Pagar</button>}
        {extra}
      </div>
    </li>
  );
}
