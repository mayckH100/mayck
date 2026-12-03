import { useLiveQuery } from 'dexie-react-hooks';
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { db } from '../lib/db';
import { formatBRL } from '../lib/money';
import { addDays, formatBR, monthLabel, todayISO } from '../lib/dates';
import { monthlySummary, nextMonths } from '../lib/projection';
import { remainingCents } from '../lib/payments';
import { upcomingIncomes } from '../lib/incomeSchedule';
import { IncomeForm } from './Incomes';
import { Chevron } from '../components/ListRow';
import { useEffect, useState } from 'react';
import { ensureRecurringInstallments, projectRecurring } from '../lib/recurring';
import type { Income } from '../lib/db';
import { InstallmentRow, usePaymentCounts } from '../components/InstallmentRow';
import { useActions } from '../components/actions';
import { Empty } from '../components/ui';
import { LimitCard } from '../components/LimitCard';
import { ComprovantesPendentes } from '../components/Comprovantes';
import { InstallButton } from '../components/InstallButton';

const compact = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });

export function Dashboard({ goTo }: { goTo: (tab: 'contas' | 'rendas') => void }) {
  const { newBill } = useActions();
  const [editingIncome, setEditingIncome] = useState<Income | null>(null);
  const incomes = useLiveQuery(() => db.incomes.toArray(), []);
  const receipts = useLiveQuery(() => db.incomeReceipts.toArray(), []);
  const installments = useLiveQuery(() => db.installments.toArray(), []);
  const bills = useLiveQuery(() => db.bills.toArray(), []);
  const counts = usePaymentCounts();
  useEffect(() => { void ensureRecurringInstallments().catch(() => 0); }, []);
  if (!incomes || !receipts || !installments || !bills) return null;

  const today = todayISO();
  const months = nextMonths(today, 6);
  // Contas mensais: os meses além do seguinte entram na previsão sem serem gravados.
  const projected = projectRecurring(bills, installments, months[months.length - 1]);
  const summary = monthlySummary(months, incomes, receipts, [...installments, ...projected]);
  const cur = summary[0];
  // Parcelas parciais contam só o que falta pagar.
  const openThisMonth = cur.emAberto;
  const overdue = installments.filter((i) => i.paid === 0 && i.dueDate < today);
  const overdueTotal = overdue.reduce((s, i) => s + remainingCents(i), 0);
  const upcoming = installments
    .filter((i) => i.paid === 0 && i.dueDate <= addDays(today, 30))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .slice(0, 8);
  const nextIncomes = upcomingIncomes(incomes, receipts, today);
  const chartData = summary.map((s) => ({
    mes: monthLabel(s.month), Receber: s.receber / 100, Pagar: s.pagar / 100, 'Saldo acumulado': s.acumulado / 100,
  }));
  const empty = incomes.length === 0 && installments.length === 0;

  return (
    <section className="page">
      <InstallButton />
      <header className="hero">
        <div>
          <p className="hero-kicker">Saldo previsto em {monthLabel(months[0])}</p>
          <p className={`hero-value ${cur.saldo < 0 ? 'neg' : ''}`}>{formatBRL(cur.saldo)}</p>
        </div>
        <div className="hero-grid">
          <div><span>A receber</span><strong className="pos">{formatBRL(cur.receber)}</strong></div>
          <div><span>A pagar</span><strong className="neg">{formatBRL(cur.pagar)}</strong></div>
          <div><span>Em aberto no mês</span><strong>{formatBRL(openThisMonth)}</strong></div>
          <div><span>Vencidas</span><strong className={overdueTotal ? 'neg' : ''}>{formatBRL(overdueTotal)}</strong></div>
        </div>
      </header>

      <LimitCard />

      <ComprovantesPendentes />

      {empty && (
        <div className="card onboarding">
          <h3>Bem-vindo ao seu Kofre 👋</h3>
          <p>Comece cadastrando quanto você recebe e as contas que tem para pagar. Seus dados financeiros ficam guardados neste celular.</p>
          <div className="row gap wrap">
            <button className="btn primary" onClick={() => goTo('rendas')}>Cadastrar renda</button>
            <button className="btn outline" onClick={() => newBill(false)}>Cadastrar conta</button>
          </div>
        </div>
      )}

      <div className="card">
        <h3 className="card-title">Receber x pagar (6 meses)</h3>
        <div className="chart">
          <ResponsiveContainer width="100%" height={240}>
            <ComposedChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e3e8e4" />
              <XAxis dataKey="mes" tick={{ fontSize: 11 }} interval={0} />
              <YAxis width={54} tick={{ fontSize: 10 }} tickFormatter={(v) => compact(Number(v) * 100)} />
              <Tooltip formatter={(v) => formatBRL(Math.round(Number(v) * 100))} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="Receber" fill="#1f9d55" radius={[4, 4, 0, 0]} />
              <Bar dataKey="Pagar" fill="#d64545" radius={[4, 4, 0, 0]} />
              <Line type="monotone" dataKey="Saldo acumulado" stroke="#c69200" strokeWidth={2} dot={{ r: 3 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <table className="months">
          <thead><tr><th>Mês</th><th>Receber</th><th>Pagar</th><th>Saldo</th></tr></thead>
          <tbody>
            {summary.map((s) => (
              <tr key={s.month}>
                <td>{monthLabel(s.month)}</td>
                <td className="pos">{formatBRL(s.receber)}</td>
                <td className="neg">{formatBRL(s.pagar)}</td>
                <td className={s.saldo < 0 ? 'neg' : ''}>{formatBRL(s.saldo)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card">
        <div className="card-title-row">
          <h3 className="card-title">Próximos vencimentos</h3>
          <button className="link" onClick={() => goTo('contas')}>ver todas</button>
        </div>
        {overdue.length > 0 && <p className="warn">⚠ {overdue.length} conta(s) vencida(s).</p>}
        {upcoming.length === 0 ? <Empty>Nada vencendo nos próximos 30 dias. 🎉</Empty> : (
          <ul className="list">{upcoming.map((it) => <InstallmentRow key={it.id} it={it} count={counts.get(it.id!) ?? 0} />)}</ul>
        )}
      </div>

      {nextIncomes.length > 0 && (
        <div className="card">
          <div className="card-title-row">
            <h3 className="card-title">Próximos recebimentos</h3>
            <button className="link" onClick={() => goTo('rendas')}>ver rendas</button>
          </div>
          <ul className="list">
            {nextIncomes.map((o) => (
              <li className="item tappable" key={`${o.income.id}-${o.date}`}>
                <button className="row-tap" onClick={() => setEditingIncome(o.income)} aria-label={`Abrir ${o.income.description}`}>
                  <span className="item-main">
                    <span className="item-title">{o.income.description}</span>
                    <span className="item-sub">{o.future && <span className="item-future">1º recebimento · </span>}{formatBR(o.date)}</span>
                  </span>
                  <span className="item-amount pos">{formatBRL(o.income.amountCents)}</span>
                  <Chevron />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {editingIncome && <IncomeForm income={editingIncome} onClose={() => setEditingIncome(null)} />}
    </section>
  );
}
