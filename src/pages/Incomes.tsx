import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Income, type Recurrence } from '../lib/db';
import { formatBRL } from '../lib/money';
import { addDays, formatBR, isValidISO, parseISO, todayISO } from '../lib/dates';
import { incomeOccurrences } from '../lib/projection';
import { Empty, Field, Modal, MoneyInput, toast } from '../components/ui';

export function Incomes() {
  const [editing, setEditing] = useState<Income | 'new' | null>(null);
  const incomes = useLiveQuery(() => db.incomes.toArray(), []);
  const types = useLiveQuery(() => db.incomeTypes.toArray(), []);
  const receipts = useLiveQuery(() => db.incomeReceipts.toArray(), []);
  if (!incomes || !types || !receipts) return null;

  const today = todayISO();
  const from = addDays(today, -31);
  const to = addDays(today, 45);
  const occ = incomes
    .flatMap((i) => incomeOccurrences(i, from, to, receipts))
    .sort((a, b) => a.date.localeCompare(b.date));
  const typeName = (id: number) => types.find((t) => t.id === id)?.name ?? '—';

  const toggleReceived = async (incomeId: number, date: string, received: boolean) => {
    if (received) {
      const r = await db.incomeReceipts.where({ incomeId, occurrenceDate: date }).first();
      if (r) await db.incomeReceipts.delete(r.id!);
    } else {
      await db.incomeReceipts.add({ incomeId, occurrenceDate: date, receivedAt: Date.now() });
      toast('Marcado como recebido');
    }
  };

  return (
    <section className="page">
      <header className="page-head">
        <h1>Fontes de renda</h1>
        <button className="btn small primary" onClick={() => setEditing('new')}>+ Nova</button>
      </header>

      <h3 className="section-title">Recebimentos próximos e recentes</h3>
      {occ.length === 0 ? <Empty>Sem recebimentos neste período.</Empty> : (
        <ul className="list card">
          {occ.map((o) => (
            <li key={`${o.income.id}-${o.date}`} className={`item ${o.received ? 'st-paga' : o.date < today ? 'st-atrasada' : ''}`}>
              <div className="item-main">
                <span className="item-title">{o.income.description}</span>
                <span className="item-sub">{formatBR(o.date)} · {typeName(o.income.typeId)}{o.received ? ' · recebido' : o.date < today ? ' · ainda não marcado' : ''}</span>
              </div>
              <div className="item-side">
                <span className="item-amount pos">{formatBRL(o.income.amountCents)}</span>
                <button className={`btn tiny ${o.received ? 'ghost' : 'primary'}`} onClick={() => toggleReceived(o.income.id!, o.date, o.received)}>
                  {o.received ? '✔ Recebido' : 'Recebi'}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <h3 className="section-title">Cadastradas</h3>
      {incomes.length === 0 ? <Empty>Cadastre seu salário, renda extra ou benefício.</Empty> : (
        <ul className="list card">
          {incomes.map((i) => (
            <li key={i.id} className="item">
              <button className="item-main as-link" onClick={() => setEditing(i)}>
                <span className="item-title">{i.description}</span>
                <span className="item-sub">
                  {typeName(i.typeId)} · {i.recurrence === 'mensal' ? `todo dia ${parseISO(i.startDate).d}` : `em ${formatBR(i.startDate)}`}
                </span>
              </button>
              <span className="item-amount pos">{formatBRL(i.amountCents)}</span>
            </li>
          ))}
        </ul>
      )}
      {editing && <IncomeForm income={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

function IncomeForm({ income, onClose }: { income: Income | null; onClose: () => void }) {
  const types = useLiveQuery(() => db.incomeTypes.toArray(), []) ?? [];
  const [description, setDescription] = useState(income?.description ?? '');
  const [typeId, setTypeId] = useState<number | ''>(income?.typeId ?? '');
  const [amount, setAmount] = useState<number | null>(income?.amountCents ?? null);
  const [recurrence, setRecurrence] = useState<Recurrence>(income?.recurrence ?? 'mensal');
  const [startDate, setStartDate] = useState(income?.startDate ?? todayISO());
  const [endDate, setEndDate] = useState(income?.endDate ?? '');
  const [newType, setNewType] = useState('');
  const [error, setError] = useState('');

  const effectiveType = typeId === '' ? types[0]?.id : typeId;

  const addType = async () => {
    const name = newType.trim();
    if (!name) return;
    const existing = types.find((t) => t.name.toLowerCase() === name.toLowerCase());
    const id = existing?.id ?? (await db.incomeTypes.add({ name }));
    setTypeId(id);
    setNewType('');
  };

  const save = async () => {
    setError('');
    if (!description.trim()) return setError('Informe a descrição.');
    if (!amount || amount <= 0) return setError('Informe o valor.');
    if (!isValidISO(startDate)) return setError('Informe a data.');
    if (!effectiveType) return setError('Escolha o tipo.');
    const data: Income = {
      description: description.trim(), typeId: effectiveType, amountCents: amount, recurrence, startDate,
      endDate: recurrence === 'mensal' && endDate ? endDate : undefined, createdAt: income?.createdAt ?? Date.now(),
    };
    if (income?.id) await db.incomes.update(income.id, data as any);
    else await db.incomes.add(data);
    toast('Renda salva');
    onClose();
  };

  const remove = async () => {
    if (!income?.id || !confirm('Excluir esta fonte de renda?')) return;
    await db.incomeReceipts.where('incomeId').equals(income.id).delete();
    await db.incomes.delete(income.id);
    onClose();
  };

  return (
    <Modal title={income ? 'Editar renda' : 'Nova fonte de renda'} onClose={onClose} center={false}
      footer={<>
        {income && <button className="btn ghost danger" onClick={remove}>Excluir</button>}
        <button className="btn primary" onClick={save}>Salvar</button>
      </>}>
      <Field label="Descrição"><input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ex.: Salário empresa X" /></Field>
      <Field label="Tipo">
        <select value={effectiveType ?? ''} onChange={(e) => setTypeId(Number(e.target.value))}>
          {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </Field>
      <div className="row gap">
        <input className="grow" placeholder="Criar novo tipo (ex.: Aluguel recebido)" value={newType} onChange={(e) => setNewType(e.target.value)} />
        <button className="btn small" type="button" onClick={addType}>Criar</button>
      </div>
      <Field label="Valor"><MoneyInput value={amount} onChange={setAmount} /></Field>
      <div className="segmented">
        <button className={recurrence === 'mensal' ? 'on' : ''} onClick={() => setRecurrence('mensal')}>Mensal</button>
        <button className={recurrence === 'unica' ? 'on' : ''} onClick={() => setRecurrence('unica')}>Única</button>
      </div>
      <Field label={recurrence === 'mensal' ? 'Data do 1º recebimento' : 'Data do recebimento'}
        hint={recurrence === 'mensal' && isValidISO(startDate) ? `Repete todo dia ${parseISO(startDate).d} (ou no último dia do mês, se não existir).` : undefined}>
        <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
      </Field>
      {recurrence === 'mensal' && (
        <Field label="Até (opcional)"><input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></Field>
      )}
      {error && <p className="error">{error}</p>}
    </Modal>
  );
}
