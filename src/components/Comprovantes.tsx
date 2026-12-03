import { useEffect, useState } from 'react';
import { post } from '../lib/api';
import { arrivedMessage, importConfirmed, pendingItems, type InboxItem } from '../lib/comprovantes';
import { CATEGORIES } from '../lib/categories';
import { PAYMENT_METHOD_LABEL, type PaymentMethod } from '../lib/db';
import { formatBRL } from '../lib/money';
import { Field, MoneyInput, toast } from './ui';

/** 2.7.0 — busca as despesas que chegaram pelo WhatsApp ao abrir o app e ao voltar para ele. */
export function ComprovantesGate({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    if (!enabled) return;
    const run = () => {
      if (!navigator.onLine || document.visibilityState !== 'visible') return;
      importConfirmed().then((n) => { if (n > 0) toast(arrivedMessage(n)); }).catch(() => undefined);
    };
    run();
    document.addEventListener('visibilitychange', run);
    return () => document.removeEventListener('visibilitychange', run);
  }, [enabled]);
  return null;
}

const CAMPO_LABEL: Record<string, string> = { valor: 'valor', data: 'data', estabelecimento: 'estabelecimento', categoria: 'categoria', pagamento: 'forma de pagamento' };

/** 2.7.0 — "Aguardando confirmação": comprovantes do WhatsApp com algum campo em dúvida. Confirmar, corrigir ou cancelar. */
export function ComprovantesPendentes() {
  const [items, setItems] = useState<InboxItem[]>(pendingItems());
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const on = (e: Event) => setItems(((e as CustomEvent).detail as InboxItem[]) ?? []);
    window.addEventListener('kofre:comprovantes', on);
    return () => window.removeEventListener('kofre:comprovantes', on);
  }, []);
  if (!items.length) return null;
  return (
    <div className="card comprovantes-pendentes">
      <h3 className="card-title">📷 Aguardando confirmação</h3>
      <p className="small muted">Comprovantes que você mandou pelo WhatsApp com algum dado em dúvida. Confira e confirme (ou responda SIM no WhatsApp).</p>
      <ul className="list">
        {items.map((it) => open === it.id
          ? <li key={it.id}><EditItem it={it} onDone={() => { setOpen(null); }} /></li>
          : <li key={it.id} className="row between gap">
              <span>
                <strong>{it.descricao}</strong> · {it.valorCents != null ? formatBRL(it.valorCents) : 'valor ?'}
                <br /><small className="muted">{it.data ? it.data.split('-').reverse().join('/') : 'data ?'} · {it.categoria ?? 'categoria ?'} · {it.pagamentoLabel ?? 'pagamento ?'}{it.duvidas.length ? ` · conferir: ${it.duvidas.map((d) => CAMPO_LABEL[d] ?? d).join(', ')}` : ''}</small>
              </span>
              <button className="btn small" onClick={() => setOpen(it.id)}>Conferir</button>
            </li>)}
      </ul>
    </div>
  );
}

function EditItem({ it, onDone }: { it: InboxItem; onDone: () => void }) {
  const [valor, setValor] = useState<number | null>(it.valorCents);
  const [data, setData] = useState(it.data ?? '');
  const [descricao, setDescricao] = useState(it.descricao);
  const [categoria, setCategoria] = useState(it.categoria ?? 'Outros');
  const [pagamento, setPagamento] = useState<PaymentMethod>(it.pagamento ?? 'outro');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const act = async (fn: () => Promise<unknown>, msg: string) => {
    setBusy(true); setError('');
    try { await fn(); toast(msg); onDone(); const n = await importConfirmed(); if (n > 0) toast(arrivedMessage(n)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="comprovante-edit">
      {error && <div className="alert err" role="alert">{error}</div>}
      <Field label="Descrição"><input value={descricao} maxLength={60} onChange={(e) => setDescricao(e.target.value)} /></Field>
      <Field label="Valor"><MoneyInput value={valor} onChange={setValor} /></Field>
      <Field label="Data do pagamento"><input type="date" value={data} onChange={(e) => setData(e.target.value)} /></Field>
      <Field label="Categoria"><select value={categoria} onChange={(e) => setCategoria(e.target.value)}>{CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</select></Field>
      <Field label="Forma de pagamento"><select value={pagamento} onChange={(e) => setPagamento(e.target.value as PaymentMethod)}>
        {(Object.keys(PAYMENT_METHOD_LABEL) as PaymentMethod[]).map((p) => <option key={p} value={p}>{PAYMENT_METHOD_LABEL[p]}</option>)}
      </select></Field>
      <div className="row gap wrap">
        <button className="btn primary" disabled={busy || !valor || !data} onClick={() => act(() => post(`/comprovantes/${it.id}/confirmar`, { valorCents: valor, data, descricao, categoria, pagamento }), 'Despesa confirmada')}>Confirmar</button>
        <button className="btn danger" disabled={busy} onClick={() => confirm('Cancelar este comprovante? A despesa não será lançada.') && act(() => post(`/comprovantes/${it.id}/cancelar`), 'Comprovante cancelado')}>Cancelar</button>
        <button className="btn ghost" disabled={busy} onClick={onDone}>Voltar</button>
      </div>
    </div>
  );
}
