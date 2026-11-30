import { useState } from 'react';
import { post } from '../lib/api';
import { formatBRL } from '../lib/money';

/** Abre o Checkout Pro do Mercado Pago (Pix ou cartão), com cupom opcional (o desconto é calculado no servidor). */
export async function startCheckout(coupon?: string | null) {
  const r = await post<{ init_point: string }>('/billing/checkout', coupon ? { coupon } : {});
  window.location.href = r.init_point;
}

interface Quote { code: string; originalCents: number; discountCents: number; finalCents: number }

/** Botão de pagar com o campo "Tenho um cupom". */
export function CheckoutButton({ priceCents, label, disabled }: { priceCents: number; label?: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState<'' | 'cupom' | 'pagar'>('');
  const [error, setError] = useState('');

  const apply = async () => {
    if (!code.trim()) return;
    setBusy('cupom'); setError('');
    try { setQuote(await post<Quote>('/billing/coupon', { code: code.trim() })); } catch (e) { setQuote(null); setError((e as Error).message); } finally { setBusy(''); }
  };
  const pay = async () => {
    setBusy('pagar'); setError('');
    try { await startCheckout(quote?.code); } catch (e) { setError((e as Error).message); setBusy(''); }
  };
  const total = quote ? quote.finalCents : priceCents;

  return (
    <div className="checkout-box">
      {quote && (
        <div className="alert info small" role="status">
          Cupom <strong>{quote.code}</strong>: de {formatBRL(quote.originalCents)} por <strong>{formatBRL(quote.finalCents)}</strong> (−{formatBRL(quote.discountCents)}).
          <button className="link small" onClick={() => { setQuote(null); setCode(''); }}>remover</button>
        </div>
      )}
      {error && <div className="alert err" role="alert">{error}</div>}
      <button className="btn primary block" disabled={disabled || !!busy} onClick={pay}>
        {busy === 'pagar' ? 'Abrindo o Mercado Pago…' : quote ? `Pagar ${formatBRL(total)}` : (label ?? `Pagar ${formatBRL(total)}`)}
      </button>
      {!quote && (open ? (
        <form className="row gap mt" onSubmit={(e) => { e.preventDefault(); void apply(); }}>
          <input className="grow" placeholder="Código do cupom" value={code} maxLength={40} autoCapitalize="characters" onChange={(e) => setCode(e.target.value.toUpperCase())} aria-label="Código do cupom" />
          <button className="btn small" disabled={disabled || !!busy || !code.trim()}>{busy === 'cupom' ? 'Conferindo…' : 'Aplicar'}</button>
        </form>
      ) : <button className="link small center-block" disabled={disabled} onClick={() => setOpen(true)}>Tenho um cupom de desconto</button>)}
    </div>
  );
}
