import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Installment } from '../lib/db';
import { formatBRL } from '../lib/money';
import { formatBR, todayISO, diffDays } from '../lib/dates';
import { dueStatus } from '../lib/pending';
import { installmentStatus, paidCentsOf, remainingCents } from '../lib/payments';
import { useActions } from './actions';
import { useState } from 'react';
import { ReopenDialog } from './Receipt';
import { installmentNumberLabel, isRecurringInstallment } from '../lib/recurring';

export function statusText(dueDate: string, today: string) {
  const s = dueStatus(dueDate, today);
  if (s === 'vencida') { const d = diffDays(today, dueDate); return `vencida há ${d} dia${d > 1 ? 's' : ''}`; }
  if (s === 'hoje') return 'vence hoje';
  const d = diffDays(dueDate, today);
  return d === 1 ? 'vence amanhã' : `vence em ${d} dias`;
}

const STATUS_LABEL = { aberta: 'Em aberto', parcial: 'Parcial', paga: 'Paga' } as const;

/** Parcela com status (Em aberto / Parcial / Paga) e sempre os 3 botões: Pagar, Pago parcial e Comprovantes (N). */
export function InstallmentRow({ it, showDescription = true, count = 0 }: { it: Installment; showDescription?: boolean; count?: number }) {
  const { pay, payPartial, viewPayments } = useActions();
  const [reopening, setReopening] = useState(false);
  const today = todayISO();
  const status = installmentStatus(it);
  const st = status === 'paga' ? 'paga' : dueStatus(it.dueDate, today);
  const pago = Math.min(it.amountCents, paidCentsOf(it));
  const resto = remainingCents(it);
  const pct = it.amountCents ? Math.round((pago / it.amountCents) * 100) : 0;
  return (
    <li className={`item inst st-${st}`}>
      <div className="inst-top">
        <div className="item-main">
          <span className="item-title">
            {showDescription ? it.description : isRecurringInstallment(it) ? `Mês ${it.number} · ${formatBR(it.dueDate).slice(3)}` : `Parcela ${it.number}/${it.total}`}
            {showDescription && (it.total > 1 || isRecurringInstallment(it)) && <small> · {isRecurringInstallment(it) ? `🔁 ${installmentNumberLabel(it)}` : installmentNumberLabel(it)}</small>}
          </span>
          <span className="item-sub">
            {formatBR(it.dueDate)} · {status === 'paga'
              ? `paga em ${new Date(it.paidAt ?? Date.now()).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`
              : statusText(it.dueDate, today)}
          </span>
        </div>
        <div className="item-side">
          <span className="item-amount">{formatBRL(it.amountCents)}</span>
          <span className={`pill pill-${status}`}>{STATUS_LABEL[status]}</span>
        </div>
      </div>
      {status === 'parcial' && (
        <div className="inst-progress" aria-label={`${formatBRL(pago)} de ${formatBRL(it.amountCents)} pagos`}>
          <div className="bar"><div style={{ width: `${pct}%` }} /></div>
          <span className="small"><strong>{formatBRL(pago)}</strong> de {formatBRL(it.amountCents)} · falta <strong>{formatBRL(resto)}</strong></span>
        </div>
      )}
      {status === 'paga' ? (
        <div className="inst-actions two">
          <button className="btn primary" onClick={() => viewPayments(it)}>👁 Ver comprovante{count > 1 ? `s (${count})` : ''}</button>
          <button className="btn outline" onClick={() => setReopening(true)}>↩ Voltar para em aberto</button>
        </div>
      ) : (
        <div className="inst-actions">
          <button className="btn primary" onClick={() => pay(it)}>Pagar</button>
          <button className="btn outline" onClick={() => payPartial(it)}>Pago parcial</button>
          <button className="btn" onClick={() => viewPayments(it)}>Comprovantes ({count})</button>
        </div>
      )}
      {reopening && <ReopenDialog installment={it} onClose={() => setReopening(false)} />}
    </li>
  );
}

/** Uma única consulta com a quantidade de pagamentos por parcela (em vez de uma consulta por linha, que travava listas grandes). */
export function usePaymentCounts(): Map<number, number> {
  const keys = useLiveQuery(() => db.payments.orderBy('installmentId').keys(), []) as number[] | undefined;
  const m = new Map<number, number>();
  for (const k of keys ?? []) m.set(k, (m.get(k) ?? 0) + 1);
  return m;
}
