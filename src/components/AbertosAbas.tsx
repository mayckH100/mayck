import { useState } from 'react';
import type { Installment } from '../lib/db';
import { formatBRL } from '../lib/money';
import { monthLabel } from '../lib/dates';
import { abertoDoMes, dividaTotal } from '../lib/abertos';
import { InstallmentRow } from './InstallmentRow';
import { Empty } from './ui';

type Aba = 'mes' | 'total';

/**
 * 2.10.2 — Abas da tela Início. "Este mês" (padrão) mostra só o que vence no mês atual (São Paulo) e, à parte, as
 * vencidas de meses anteriores (valor separado, não somado). "Dívida total" mostra tudo o que falta pagar, por mês.
 * A aba escolhida não é lembrada: o Início sempre abre em "Este mês".
 */
export function AbertosAbas({ installments, today, counts }: { installments: Installment[]; today: string; counts: Map<number, number> }) {
  const [aba, setAba] = useState<Aba>('mes');
  const mes = abertoDoMes(installments, today);
  const total = dividaTotal(installments);
  const row = (it: Installment) => <InstallmentRow key={it.id} it={it} count={counts.get(it.id!) ?? 0} />;

  return (
    <div className="card abertos">
      <div className="segmented abertos-abas" role="tablist">
        <button role="tab" aria-selected={aba === 'mes'} className={aba === 'mes' ? 'on' : ''} onClick={() => setAba('mes')}>Este mês</button>
        <button role="tab" aria-selected={aba === 'total'} className={aba === 'total' ? 'on' : ''} onClick={() => setAba('total')}>Dívida total</button>
      </div>

      {aba === 'mes' ? (
        <div role="tabpanel">
          <p className="abertos-kicker">Em aberto em {monthLabel(mes.month)}</p>
          <p className="abertos-valor">{formatBRL(mes.mesCents)}</p>
          <p className="small muted">{mes.itensMes.length} conta(s) com vencimento neste mês ainda não paga(s).</p>
          {mes.vencidasCents > 0 && (
            <div className="abertos-vencidas">
              <div className="row between"><strong>⚠ Vencidas de meses anteriores</strong><strong className="neg">{formatBRL(mes.vencidasCents)}</strong></div>
              <p className="small">Valor separado, não somado ao do mês. Veja na aba Dívida total.</p>
              <details>
                <summary>Ver {mes.vencidas.length} vencida(s)</summary>
                <ul className="list">{mes.vencidas.map(row)}</ul>
              </details>
            </div>
          )}
          {mes.itensMes.length === 0 ? <Empty>Nada em aberto neste mês. 🎉</Empty> : <ul className="list">{mes.itensMes.map(row)}</ul>}
        </div>
      ) : (
        <div role="tabpanel">
          <p className="abertos-kicker">Dívida total em aberto</p>
          <p className="abertos-valor">{formatBRL(total.totalCents)}</p>
          <p className="small muted">{total.quantidade} parcela(s)/conta(s) não paga(s), de todos os meses, incluindo vencidas.</p>
          {total.porMes.length === 0 ? <Empty>Nenhuma dívida em aberto. 🎉</Empty> : total.porMes.map((g) => (
            <details key={g.month} className="abertos-grupo" open={g.month === mes.month}>
              <summary>
                <span>{monthLabel(g.month)}{g.month < mes.month ? ' · vencidas' : g.month === mes.month ? ' · este mês' : ''}</span>
                <strong className={g.month < mes.month ? 'neg' : ''}>{formatBRL(g.totalCents)}</strong>
              </summary>
              <ul className="list">{g.itens.map(row)}</ul>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}
