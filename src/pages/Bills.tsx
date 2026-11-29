import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Bill } from '../lib/db';
import { formatBRL } from '../lib/money';
import { InstallmentRow } from '../components/InstallmentRow';
import { useActions } from '../components/actions';
import { Empty } from '../components/ui';
import { undoPayment } from '../lib/receipts';

type Filter = 'aberto' | 'pagas' | 'todas';

export function Bills() {
  const { newBill } = useActions();
  const [filter, setFilter] = useState<Filter>('aberto');
  const [open, setOpen] = useState<number | null>(null);
  const bills = useLiveQuery(() => db.bills.orderBy('createdAt').reverse().toArray(), []);
  const installments = useLiveQuery(() => db.installments.orderBy('dueDate').toArray(), []);
  if (!bills || !installments) return null;

  const byBill = (b: Bill) => installments.filter((i) => i.billId === b.id);
  const visible = bills.filter((b) => {
    const its = byBill(b);
    const allPaid = its.length > 0 && its.every((i) => i.paid);
    return filter === 'todas' || (filter === 'pagas' ? allPaid : !allPaid);
  });

  const remove = async (b: Bill) => {
    if (!confirm(`Excluir "${b.description}" e todas as parcelas e comprovantes?`)) return;
    const its = byBill(b);
    await db.transaction('rw', db.bills, db.installments, db.receipts, async () => {
      await db.receipts.bulkDelete(its.map((i) => i.receiptId).filter((x): x is number => !!x));
      await db.installments.bulkDelete(its.map((i) => i.id!));
      await db.bills.delete(b.id!);
    });
  };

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
            <button className="bill-head" onClick={() => setOpen(isOpen ? null : b.id!)} aria-expanded={isOpen}>
              <div>
                <strong>{b.description}</strong>
                <span className="item-sub">{its.length > 1 ? `${paid.length}/${its.length} parcelas pagas` : paid.length ? 'Paga' : 'Em aberto'}{b.bankName ? ` · ${b.bankName}` : ''}</span>
              </div>
              <div className="bill-amounts">
                <span>{formatBRL(b.totalCents)}</span>
                {remaining > 0 && <small>falta {formatBRL(remaining)}</small>}
              </div>
            </button>
            <div className="progress"><div style={{ width: `${its.length ? (paid.length / its.length) * 100 : 0}%` }} /></div>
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
                <button className="link danger" onClick={() => remove(b)}>Excluir conta</button>
              </>
            )}
          </article>
        );
      })}
    </section>
  );
}
