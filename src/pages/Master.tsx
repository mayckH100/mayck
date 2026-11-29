import { useEffect, useState } from 'react';
import { get, post, put } from '../lib/api';
import { formatBRL } from '../lib/money';
import { fmtDateTime } from '../lib/session';
import { Field, MoneyInput, toast } from '../components/ui';

interface Row { id: string; name: string; email: string; celular: string | null; master: boolean; createdAt: string; status: string; validUntil: string | null; lastPayment: { at: string; amountCents: number | null } | null }
interface Resumo { totals: { assinantesAtivos: number; emTeste: number; vencidas: number; bloqueadas: number; total: number; receitaMesCents: number }; settings: { priceCents: number; trialDays: number } }
const LABEL: Record<string, string> = { TRIAL: 'Teste', ATIVA: 'Ativa', VENCIDA: 'Vencida', BLOQUEADA: 'Bloqueada', MASTER: 'Master' };

/** Painel Master: assinantes, busca, renovar +1 mês, bloquear/desbloquear, preço, dias de teste e totais. */
export function Master({ onBack }: { onBack: () => void }) {
  const [resumo, setResumo] = useState<Resumo | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [price, setPrice] = useState<number | null>(null);
  const [trial, setTrial] = useState(2);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = async () => {
    try {
      const [r, l] = await Promise.all([get<Resumo>('/master/resumo'), get<{ items: Row[]; total: number }>(`/master/assinantes?${new URLSearchParams({ ...(q ? { q } : {}), ...(status ? { status } : {}) })}`)]);
      setResumo(r); setRows(l.items); setTotal(l.total);
      setPrice((p) => p ?? r.settings.priceCents); setTrial(r.settings.trialDays);
    } catch (e) { setError((e as Error).message); }
  };
  useEffect(() => { void load(); }, [status]);

  const act = async (key: string, fn: () => Promise<unknown>, msg: string) => {
    setBusy(key); setError('');
    try { await fn(); toast(msg); await load(); } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };

  return (
    <section className="page master">
      <header className="page-head"><button className="link" onClick={onBack}>← Voltar</button><h1>Painel Master</h1><span /></header>
      {error && <div className="alert err" role="alert">{error}</div>}
      {resumo && <div className="stats">
        <div className="stat"><span>Assinantes ativos</span><strong>{resumo.totals.assinantesAtivos}</strong></div>
        <div className="stat"><span>Receita do mês</span><strong>{formatBRL(resumo.totals.receitaMesCents)}</strong></div>
        <div className="stat"><span>Em teste</span><strong>{resumo.totals.emTeste}</strong></div>
        <div className="stat"><span>Vencidas / bloqueadas</span><strong>{resumo.totals.vencidas} / {resumo.totals.bloqueadas}</strong></div>
      </div>}

      <div className="card">
        <h3 className="card-title">Preço e teste grátis</h3>
        <div className="grid2">
          <Field label="Mensalidade"><MoneyInput value={price} onChange={setPrice} /></Field>
          <Field label="Dias de teste"><input type="number" min={0} max={365} value={trial} onChange={(e) => setTrial(Math.max(0, Number(e.target.value)))} /></Field>
        </div>
        <button className="btn primary" disabled={!!busy || !price} onClick={() => act('cfg', () => put('/master/config', { priceCents: price, trialDays: trial }), 'Configurações salvas')}>Salvar</button>
        <p className="small muted">Novo preço vale para os próximos pagamentos; dias de teste valem para novos cadastros.</p>
      </div>

      <div className="card">
        <h3 className="card-title">Assinantes ({total})</h3>
        <form className="row gap" onSubmit={(e) => { e.preventDefault(); void load(); }}>
          <input className="grow" placeholder="Buscar por nome ou e-mail" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar assinante" />
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filtrar status" style={{ width: 'auto' }}>
            <option value="">Todos</option>{Object.entries(LABEL).filter(([k]) => k !== 'MASTER').map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <button className="btn small">Buscar</button>
        </form>
        <ul className="list master-list">
          {rows.map((r) => (
            <li key={r.id} className="master-row">
              <div className="row between"><strong>{r.name}</strong><span className={`badge st-${r.status.toLowerCase()}`}>{LABEL[r.status] ?? r.status}</span></div>
              <div className="small muted">{r.email}{r.celular ? ` · ${r.celular}` : ''}</div>
              <div className="small">Vencimento: {r.validUntil ? fmtDateTime(r.validUntil) : '—'} · Último pagamento: {r.lastPayment ? `${fmtDateTime(r.lastPayment.at)}${r.lastPayment.amountCents != null ? ` (${formatBRL(r.lastPayment.amountCents)})` : ' (manual)'}` : '—'}</div>
              {!r.master && <div className="row gap wrap mt">
                <button className="btn tiny" disabled={!!busy} onClick={() => act(r.id, () => post(`/master/assinantes/${r.id}/renovar`), 'Renovado por +1 mês')}>Renovar +1 mês</button>
                {r.status === 'BLOQUEADA'
                  ? <button className="btn tiny" disabled={!!busy} onClick={() => act(r.id, () => post(`/master/assinantes/${r.id}/bloquear`, { blocked: false }), 'Desbloqueado')}>Desbloquear</button>
                  : <button className="btn tiny danger" disabled={!!busy} onClick={() => confirm(`Bloquear ${r.name}?`) && act(r.id, () => post(`/master/assinantes/${r.id}/bloquear`, { blocked: true }), 'Bloqueado')}>Bloquear</button>}
              </div>}
            </li>
          ))}
          {!rows.length && <li className="empty">Nenhum assinante encontrado.</li>}
        </ul>
      </div>
    </section>
  );
}
