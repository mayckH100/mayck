import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Bill } from '../lib/db';
import { formatBRL } from '../lib/money';
import { InstallmentRow } from '../components/InstallmentRow';
import { useActions } from '../components/actions';
import { Empty } from '../components/ui';
import { Chevron } from '../components/ListRow';
import { EditBill } from './NewBill';
import { undoPayment } from '../lib/receipts';

type Filter = 'aberto' | 'pagas' | 'todas';

export function Bills() {
  const { newBill } = useActions();
  const [filter, setFilter] = useState<Filter>('aberto');
  const [open, setOpen] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const bills = useLiveQuery(() => db.bills.orderBy('createdAt').reverse().toArray(), []);
  const installments = useLiveQuery(() => db.installments.orderBy('dueDate').toArray(), []);
  if (!bills || !installments) return null;

  const byBill = (b: Bill) => installments.filter((i) => i.billId === b.id);
  const visible = bills.filter((b) => {
    const its = byBill(b);
    const allPaid = its.length > 0 && its.every((i) => i.paid);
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
        const paid = its.filter((i) => i.paid);
        const remaining = its.filter((i) => !i.paid).reduce((s, i) => s + i.amountCents, 0);
        const isOpen = open === b.id;
        return (
          <article className="card bill" key={b.id}>
            <button className="bill-head" onClick={() => setEditing(b.id!)} aria-label={`Editar ${b.description}`}>
              <span className="bill-head-main">
                <strong>{b.description}</strong>
                <span className="item-sub">{its.length > 1 ? `${paid.length}/${its.length} parcelas pagas` : paid.length ? 'Paga' : 'Em aberto'}{b.bankName ? ` · ${b.bankName}` : ''}{b.category ? ` · ${b.category}` : ''}</span>
              </span>
              <span className="bill-amounts">
                <span>{formatBRL(b.totalCents)}</span>
                {remaining > 0 && <small>falta {formatBRL(remaining)}</small>}
              </span>
              <Chevron />
            </button>
            <div className="progress"><div style={{ width: `${its.length ? (paid.length / its.length) * 100 : 0}%` }} /></div>
            <button className="bill-toggle" onClick={() => setOpen(isOpen ? null : b.id!)} aria-expanded={isOpen}>
              <span>{isOpen ? 'Ocultar parcelas' : its.length > 1 ? `Ver ${its.length} parcelas e pagar` : 'Ver parcela e pagar'}</span>
              <span aria-hidden="true">{isOpen ? '▴' : '▾'}</span>
            </button>
            {isOpen && (
              <>
                <ul className="list">
                  {its.map((it) => (
                    <InstallmentRow key={it.id} it={it} showDescription={false}
                      extra={it.paid === 1 && (
                        <button className="link small" onClick={() => confirm('Desfazer o pagamento? O comprovante será apagado.') && undoPayment(it.id!)}>desfazer baixa</button>
                      )} />
                  ))}
                </ul>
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
