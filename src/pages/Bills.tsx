import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, ORIGIN_LABEL, PAYMENT_METHOD_LABEL, type Bill } from '../lib/db';
import { formatBRL } from '../lib/money';
import { InstallmentRow, usePaymentCounts } from '../components/InstallmentRow';
import { useActions } from '../components/actions';
import { Empty } from '../components/ui';
import { Chevron } from '../components/ListRow';
import { EditBill } from './NewBill';
import { billStatus, billTotals, installmentStatus, planLabel } from '../lib/payments';
import { ensureRecurringInstallments, isRecurring, isRecurringActive, recurringPlanLabel } from '../lib/recurring';
import { todayISO } from '../lib/dates';

type Filter = 'aberto' | 'pagas' | 'todas';
/** Parcelas mostradas por vez (contas com 250+ parcelas ficam leves no celular). */
const PAGE = 24;

export function Bills() {
  const { newBill } = useActions();
  const [filter, setFilter] = useState<Filter>('aberto');
  const [open, setOpen] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const counts = usePaymentCounts();
  useEffect(() => { void ensureRecurringInstallments().catch(() => 0); }, []);
  const bills = useLiveQuery(() => db.bills.orderBy('createdAt').reverse().toArray(), []);
  const installments = useLiveQuery(() => db.installments.orderBy('dueDate').toArray(), []);
  if (!bills || !installments) return null;

  /** Primeiro as parcelas em aberto/parciais (na ordem de vencimento), depois as pagas; só até o limite. */
  const shown = (its: typeof installments) => {
    const pend = its.filter((i) => installmentStatus(i) !== 'paga');
    const pagas = its.filter((i) => installmentStatus(i) === 'paga');
    return [...pend, ...pagas].slice(0, limit);
  };
  const byBill = (b: Bill) => installments.filter((i) => i.billId === b.id);
  const visible = bills.filter((b) => {
    const its = byBill(b);
    // Conta mensal ativa nunca fica "Quitada": sempre vem mais um mês.
    const allPaid = billStatus(its) === 'quitada' && !isRecurringActive(b);
    return filter === 'todas' || (filter === 'pagas' ? allPaid : !allPaid);
  });

  return (
    <section className="page">
      <header className="page-head">
        <h1>Contas a pagar</h1>
        <div className="row gap">
          <button className="btn small outline" onClick={() => newBill(true)}>Boleto</button>
          <button className="btn small primary" onClick={() => newBill(false)}>+ Nova</button>
        </div>
      </header>
      <div className="segmented">
        {(['aberto', 'pagas', 'todas'] as Filter[]).map((f) => (
          <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
            {f === 'aberto' ? 'Em aberto' : f === 'pagas' ? 'Quitadas' : 'Todas'}
          </button>
        ))}
      </div>
      {visible.length === 0 && <Empty>Nenhuma conta aqui. Toque em “+ Nova” para cadastrar.</Empty>}
      {visible.map((b) => {
        const its = byBill(b);
        const paid = its.filter((i) => installmentStatus(i) === 'paga');
        const partial = its.filter((i) => installmentStatus(i) === 'parcial').length;
        const rec = isRecurring(b);
        const recOn = isRecurringActive(b);
        const st = recOn && billStatus(its) === 'quitada' ? 'parcial' : billStatus(its);
        // Na conta mensal, o "total" mostrado é o que já entrou até hoje (meses gerados até agora).
        const today = todayISO();
        const { total, pago, restante: remaining } = billTotals(its);
        const isOpen = open === b.id;
        return (
          <article className="card bill" key={b.id}>
            <button className="bill-head" onClick={() => setEditing(b.id!)} aria-label={`Editar ${b.description}`}>
              <span className="bill-head-main">
                <strong>{b.description} {rec && <span className={`pill pill-mensal ${recOn ? '' : 'off'}`}>🔁 Mensal</span>} {st === 'quitada' && <span className="pill pill-paga">Quitada</span>}</strong>
                <span className="bill-plan">{rec ? recurringPlanLabel(b) : planLabel(its)}</span>
                <span className="item-sub">{rec ? `${paid.length} de ${its.length} mes${its.length === 1 ? '' : 'es'} pago${paid.length === 1 ? '' : 's'}${partial ? ` · ${partial} parcial` : ''}${(() => { const n = its.filter((i) => installmentStatus(i) !== 'paga' && i.dueDate >= today).sort((a, c) => a.dueDate.localeCompare(c.dueDate))[0]; return n ? ` · próximo ${n.dueDate.split('-').reverse().join('/')}` : ''; })()}` : st === 'quitada' ? (its.length > 1 ? `${its.length}/${its.length} parcelas pagas` : 'Paga') : its.length > 1 ? `${paid.length}/${its.length} parcelas pagas${partial ? ` · ${partial} parcial` : ''}` : partial ? 'Parcial' : 'Em aberto'}{b.bankName ? ` · ${b.bankName}` : ''}{b.category ? ` · ${b.category}` : ''}{b.paymentMethod ? ` · ${PAYMENT_METHOD_LABEL[b.paymentMethod]}` : ''}{b.origin ? ` · Origem: ${ORIGIN_LABEL[b.origin]}` : ''}</span>
              </span>
              <span className="bill-amounts">
                <span>{formatBRL(total)}</span>
                {remaining > 0 && <small>falta {formatBRL(remaining)}</small>}
              </span>
              <Chevron />
            </button>
            <div className="progress"><div style={{ width: `${total ? (pago / total) * 100 : 0}%` }} /></div>
            <button className="bill-toggle" onClick={() => { setOpen(isOpen ? null : b.id!); setLimit(PAGE); }} aria-expanded={isOpen}>
              <span>{isOpen ? (rec ? 'Ocultar meses' : 'Ocultar parcelas') : rec ? `Ver ${its.length} mes${its.length === 1 ? '' : 'es'} e pagar` : its.length > 1 ? `Ver ${its.length} parcelas e pagar` : 'Ver parcela e pagar'}</span>
              <span aria-hidden="true">{isOpen ? '▴' : '▾'}</span>
            </button>
            {isOpen && (
              <>
                <div className="bill-detail">
                  <div><span>{rec ? 'Mensal' : 'Total'}</span><strong>{rec ? recurringPlanLabel(b) : planLabel(its)}</strong></div>
                  <div className="row between"><span>Pago <strong className="pos">{formatBRL(pago)}</strong></span><span>Falta <strong className={remaining ? 'neg' : 'pos'}>{formatBRL(remaining)}</strong></span></div>
                </div>
                <ul className="list">
                  {shown(its).map((it) => <InstallmentRow key={it.id} it={it} showDescription={false} count={counts.get(it.id!) ?? 0} />)}
                </ul>
                {its.length > limit && (
                  <button className="btn block outline" onClick={() => setLimit(limit + PAGE)}>
                    {rec ? 'Mostrar mais meses' : 'Mostrar mais parcelas'} ({its.length - limit} restantes)
                  </button>
                )}
                {b.boletoLine && <p className="mono small">Linha: {b.boletoLine}</p>}
              </>
            )}
          </article>
        );
      })}
      {editing != null && (() => {
        const b = bills.find((x) => x.id === editing);
        return b ? <EditBill key={editing} bill={b} installments={byBill(b)} onClose={() => setEditing(null)} /> : null;
      })()}
    </section>
  );
}
