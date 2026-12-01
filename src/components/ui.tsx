import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatBR, parseBR } from '../lib/dates';
import { centsToInput, parseBRL } from '../lib/money';

export function Modal({ title, onClose, children, footer, center = true, full = false }: {
  title: string; onClose?: () => void; children: ReactNode; footer?: ReactNode; center?: boolean;
  /** Tela cheia (ex.: comprovante). */
  full?: boolean;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose?.();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className={`overlay ${center && !full ? 'center' : ''} ${full ? 'full' : ''}`} role="dialog" aria-modal="true" aria-label={title}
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

/**
 * Campo de data sempre em dd/mm/aaaa (independente do idioma do navegador),
 * com botão que abre o calendário nativo. Valor externo em ISO 'AAAA-MM-DD'.
 */
export function DateInput({ value, onChange, ariaLabel }: { value: string; onChange: (iso: string) => void; ariaLabel?: string }) {
  const [text, setText] = useState(formatBR(value));
  const pickerRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (parseBR(text) !== (value || null)) setText(formatBR(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const mask = (raw: string) => {
    const d = raw.replace(/\D/g, '').slice(0, 8);
    return [d.slice(0, 2), d.slice(2, 4), d.slice(4, 8)].filter(Boolean).join('/');
  };
  return (
    <div className="date-input">
      <input inputMode="numeric" placeholder="dd/mm/aaaa" aria-label={ariaLabel} value={text}
        onChange={(e) => {
          const t = mask(e.target.value);
          setText(t);
          const iso = parseBR(t);
          onChange(iso ?? '');
        }} />
      <button type="button" className="icon-btn" aria-label="Abrir calendário"
        onClick={() => { const el = pickerRef.current; if (!el) return; try { el.showPicker(); } catch { el.click(); } }}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth={2}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
      </button>
      <input ref={pickerRef} type="date" tabIndex={-1} aria-hidden="true" className="date-native" value={value || ''}
        onChange={(e) => { onChange(e.target.value); setText(formatBR(e.target.value)); }} />
    </div>
  );
}

/** Confirmação dentro do app (no lugar do confirm() do navegador), com botões grandes. */
export function ConfirmDialog({ title, children, confirmLabel, onConfirm, onCancel, danger = true }: {
  title: string; children: ReactNode; confirmLabel: string; onConfirm: () => void | Promise<void>; onCancel: () => void; danger?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={title} onClose={onCancel}
      footer={<>
        <button className="btn ghost" onClick={onCancel} disabled={busy}>Cancelar</button>
        <button className={`btn ${danger ? 'danger-solid' : 'primary'}`} disabled={busy}
          onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}>{confirmLabel}</button>
      </>}>
      <div className="confirm-body">{children}</div>
    </Modal>
  );
}
