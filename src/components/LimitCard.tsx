import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { todayISO } from '../lib/dates';
import { cachedAlerts, monthSpending, type AlertsView } from '../lib/sync';
import { LimitBar } from '../pages/Alertas';

/** Quanto já foi gasto do limite mensal (calculado no aparelho, funciona offline). */
export function LimitCard() {
  const [view, setView] = useState<AlertsView | null>(cachedAlerts());
  useEffect(() => {
    const h = (e: Event) => setView((e as CustomEvent).detail ?? null);
    window.addEventListener('kofre:alertas', h);
    return () => window.removeEventListener('kofre:alertas', h);
  }, []);
  const data = useLiveQuery(async () => {
    const [bills, insts] = await Promise.all([db.bills.toArray(), db.installments.toArray()]);
    return monthSpending(insts, new Map(bills.map((b) => [b.id!, b])), todayISO().slice(0, 7));
  }, []);
  const limits = view?.limits;
  if (!data || !limits || (!limits.monthlyCents && !Object.keys(limits.byCategory).length)) return null;
  return (
    <div className="card">
      <h3 className="card-title">Limite de gastos do mês</h3>
      {limits.monthlyCents ? <LimitBar spent={data.total} limit={limits.monthlyCents} label="Geral" /> : null}
      {Object.entries(limits.byCategory).map(([c, l]) => <LimitBar key={c} spent={data.byCategory[c] ?? 0} limit={l} label={c} />)}
    </div>
  );
}
