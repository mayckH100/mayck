import { useEffect, useState, type ReactNode } from 'react';
import { centsToInput, parseBRL } from '../lib/money';

export function Modal({ title, onClose, children, footer, center = true }: {
  title: string; onClose?: () => void; children: ReactNode; footer?: ReactNode; center?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className={`overlay ${center ? 'center' : ''}`} role="dialog" aria-modal="true" aria-label={title}
      onClick={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="modal">
        <div className="modal-head">
          <h2>{title}</h2>
          {onClose && <button className="icon-btn" onClick={onClose} aria-label="Fechar">✕</button>}
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/** Campo de dinheiro em reais; valor externo em centavos. */
export function MoneyInput({ value, onChange, id, placeholder = '0,00', autoFocus }: {
  value: number | null; onChange: (cents: number | null) => void; id?: string; placeholder?: string; autoFocus?: boolean;
}) {
  const [text, setText] = useState(value != null ? centsToInput(value) : '');
  useEffect(() => {
    const p = parseBRL(text);
    const same = value == null ? text === '' || isNaN(p) : p === value;
    if (!same) setText(value != null ? centsToInput(value) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <div className="money">
      <span>R$</span>
      <input id={id} inputMode="decimal" placeholder={placeholder} value={text} autoFocus={autoFocus}
        onChange={(e) => {
          setText(e.target.value);
          const c = parseBRL(e.target.value);
          onChange(isNaN(c) ? null : c);
        }}
        onBlur={() => value != null && setText(centsToInput(value))} />
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

let toastTimer: number | undefined;
export function toast(msg: string) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el!.classList.remove('show'), 3200);
}
