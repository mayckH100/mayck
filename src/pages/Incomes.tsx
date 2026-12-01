import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Income, type Recurrence } from '../lib/db';
import { formatBRL } from '../lib/money';
import { formatBR, isValidISO, parseISO, todayISO } from '../lib/dates';
import { incomeTimeline } from '../lib/incomeSchedule';
import { addIncomeType } from '../lib/incomeTypes';
import { ConfirmDialog, DateInput, Empty, Field, Modal, MoneyInput, toast } from '../components/ui';
import { Chevron } from '../components/ListRow';
import { calcularSalario, type SalarioInput } from '../lib/folha/salario';
import { Demonstrativo, SalarioBrutoFields, descontosPadrao } from '../components/SalarioBruto';

export function Incomes() {
  const [editing, setEditing] = useState<Income | 'new' | null>(null);
  const incomes = useLiveQuery(() => db.incomes.toArray(), []);
  const types = useLiveQuery(() => db.incomeTypes.toArray(), []);
  const receipts = useLiveQuery(() => db.incomeReceipts.toArray(), []);
  if (!incomes || !types || !receipts) return null;

  const today = todayISO();
  const occ = incomeTimeline(incomes, receipts, today);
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
            <li key={`${o.income.id}-${o.date}`} className={`item tappable ${o.received ? 'st-paga' : o.date < today ? 'st-atrasada' : ''}`}>
              <button className="row-tap" onClick={() => setEditing(o.income)} aria-label={`Editar ${o.income.description}`}>
                <span className="item-main">
                  <span className="item-title">{o.income.description}</span>
                  <span className="item-sub">
                    {o.future && <span className="item-future">1º recebimento · </span>}
                    {formatBR(o.date)} · {typeName(o.income.typeId)}{o.received ? ' · recebido' : o.date < today ? ' · ainda não marcado' : ''}
                  </span>
                </span>
                <span className="item-amount pos">{formatBRL(o.income.amountCents)}</span>
                <Chevron />
              </button>
              {!o.future && (
                <button className={`btn tiny ${o.received ? 'ghost' : 'primary'}`} onClick={() => toggleReceived(o.income.id!, o.date, o.received)}>
                  {o.received ? '✔ Recebido' : 'Recebi'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <h3 className="section-title">Cadastradas</h3>
      {incomes.length === 0 ? <Empty>Cadastre seu salário, renda extra ou benefício.</Empty> : (
        <ul className="list card">
          {incomes.map((i) => (
            <li key={i.id} className="item tappable">
              <button className="row-tap" onClick={() => setEditing(i)} aria-label={`Editar ${i.description}`}>
                <span className="item-main">
                  <span className="item-title">{i.description}</span>
                  <span className="item-sub">
                    {typeName(i.typeId)} · {i.recurrence === 'mensal' ? `todo dia ${parseISO(i.startDate).d}` : `em ${formatBR(i.startDate)}`}
                    {i.recurrence === 'mensal' && i.startDate > today && ` · a partir de ${formatBR(i.startDate)}`}
                    {i.recurrence === 'mensal' && i.endDate && (i.endDate < today ? ` · encerrada em ${formatBR(i.endDate)}` : ` · até ${formatBR(i.endDate)}`)}
                    {i.salario && <> · líquido de {formatBRL(i.salario.resultado.brutoCents)} bruto</>}
                  </span>
                </span>
                <span className="item-amount pos">{formatBRL(i.amountCents)}</span>
                <Chevron />
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && <IncomeForm income={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </section>
  );
}

export function IncomeForm({ income, onClose }: { income: Income | null; onClose: () => void }) {
  const types = useLiveQuery(() => db.incomeTypes.toArray(), []) ?? [];
  const [description, setDescription] = useState(income?.description ?? '');
  const [typeId, setTypeId] = useState<number | ''>(income?.typeId ?? '');
  const [amount, setAmount] = useState<number | null>(income?.amountCents ?? null);
  const [recurrence, setRecurrence] = useState<Recurrence>(income?.recurrence ?? 'mensal');
  const [startDate, setStartDate] = useState(income?.startDate ?? todayISO());
  const [endDate, setEndDate] = useState(income?.endDate ?? '');
  const [newType, setNewType] = useState('');
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [porBruto, setPorBruto] = useState(!!income?.salario);
  const [salario, setSalario] = useState<SalarioInput>(income?.salario?.input ?? { brutoCents: 0, dependentes: 0, descontos: descontosPadrao() });
  const resultado = useMemo(() => (porBruto && salario.brutoCents > 0 ? calcularSalario(salario) : null), [porBruto, salario]);

  const effectiveType = typeId === '' ? types[0]?.id : typeId;

  const addType = async () => {
    const name = newType.trim();
    if (!name) return;
    setTypeId(await addIncomeType(name));
    setNewType('');
  };

  const save = async () => {
    setError('');
    if (!description.trim()) return setError('Informe a descrição.');
    if (porBruto) {
      if (!resultado) return setError('Informe o salário bruto.');
      if (resultado.liquidoCents <= 0) return setError('Os descontos passaram do salário. Confira os valores.');
    } else if (!amount || amount <= 0) return setError('Informe o valor.');
    if (!isValidISO(startDate)) return setError('Informe a data.');
    if (!effectiveType) return setError('Escolha o tipo.');
    const data: Income = {
      description: description.trim(), typeId: effectiveType, amountCents: porBruto ? resultado!.liquidoCents : amount!, recurrence, startDate,
      endDate: recurrence === 'mensal' && endDate ? endDate : undefined, createdAt: income?.createdAt ?? Date.now(),
      // Bruto e detalhamento ficam só neste aparelho (IndexedDB), junto com a renda.
      salario: porBruto && resultado ? { input: { ...salario, descontos: (salario.descontos ?? []).filter((d) => d.ativo) }, resultado, calculadoEm: Date.now() } : undefined,
    };
    if (income?.id) await db.incomes.update(income.id, data as any);
    else await db.incomes.add(data);
    toast(income?.id ? 'Alterações salvas' : 'Renda salva');
    onClose();
  };

  const remove = async () => {
    if (!income?.id) return;
    await db.transaction('rw', db.incomes, db.incomeReceipts, async () => {
      await db.incomeReceipts.where('incomeId').equals(income.id!).delete();
      await db.incomes.delete(income.id!);
    });
    toast('Renda excluída');
    onClose();
  };

  return (
    <Modal title={income ? 'Editar renda' : 'Nova fonte de renda'} onClose={onClose} center={false}
      footer={<>
        {income
          ? <button className="btn danger-outline" onClick={() => setConfirmDelete(true)}>🗑 Excluir</button>
          : <button className="btn ghost" onClick={onClose}>Cancelar</button>}
        <button className="btn primary" onClick={save}>{income ? 'Salvar alterações' : 'Salvar'}</button>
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
      <div className="segmented" role="group" aria-label="Como informar o valor">
        <button type="button" className={!porBruto ? 'on' : ''} onClick={() => setPorBruto(false)}>Valor recebido</button>
        <button type="button" className={porBruto ? 'on' : ''} onClick={() => setPorBruto(true)}>Salário bruto (CLT)</button>
      </div>
      {porBruto ? (
        <>
          <SalarioBrutoFields value={salario} onChange={setSalario} />
          {resultado && <Demonstrativo r={resultado} />}
          <p className="small muted">A renda é salva pelo valor líquido. Cálculo estimado com as tabelas oficiais de {resultado?.ano ?? 2026} (INSS e IRRF); o holerite da empresa pode ter outros itens. Tudo fica só neste aparelho.</p>
        </>
      ) : <Field label="Valor"><MoneyInput value={amount} onChange={setAmount} /></Field>}
      <div className="segmented">
        <button className={recurrence === 'mensal' ? 'on' : ''} onClick={() => setRecurrence('mensal')}>Mensal</button>
        <button className={recurrence === 'unica' ? 'on' : ''} onClick={() => setRecurrence('unica')}>Única</button>
      </div>
      <Field label={recurrence === 'mensal' ? 'Data do 1º recebimento' : 'Data do recebimento'}
        hint={recurrence === 'mensal' && isValidISO(startDate) ? `Repete todo dia ${parseISO(startDate).d} (ou no último dia do mês, se não existir).` : undefined}>
        <DateInput value={startDate} onChange={setStartDate} />
      </Field>
      {recurrence === 'mensal' && (
        <Field label="Até (opcional)"><DateInput value={endDate} onChange={setEndDate} /></Field>
      )}
      {error && <p className="error">{error}</p>}
      {confirmDelete && income && (
        <ConfirmDialog title="Excluir esta renda?" confirmLabel="Excluir renda" onCancel={() => setConfirmDelete(false)} onConfirm={remove}>
          <p><strong>{income.description}</strong> e as marcações de “recebido” dela serão apagadas deste aparelho. Isso não pode ser desfeito.</p>
        </ConfirmDialog>
      )}
    </Modal>
  );
}
