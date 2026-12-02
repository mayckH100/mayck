import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { get, post } from '../lib/api';
import type { Me } from '../lib/session';
import { formatBRL } from '../lib/money';

/**
 * Telas públicas (fluxo e visual do MCKBOT, com as cores do Kofre): login com a vitrine de planos,
 * cadastro em 3 passos (dados → código no e-mail → código no celular), "Esqueci minha senha" e "Definir nova senha".
 */
export type PublicRoute = 'login' | 'cadastro' | 'esqueci' | 'redefinir';
type Go = (r: PublicRoute) => void;

export function Brand() {
  return <div className="auth-brand"><img src="./icons/icon.svg" alt="" width={40} height={40} /> <span>Minha Caixa <b>Kofre</b></span></div>;
}

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="field"><span className="field-label">{label}</span>{children}{hint && <span className="field-hint">{hint}</span>}</label>;
}

const onlyDigits = (s: string) => s.replace(/\D/g, '');
export function maskCelular(v: string) {
  const d = onlyDigits(v).slice(0, 11);
  if (d.length <= 2) return d.length ? `(${d}` : '';
  if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}
const validCelular = (v: string) => /^\d{2}9\d{8}$/.test(onlyDigits(v));

interface PublicPlans { trialDays: number; plans: { id: string; label: string; desc: string; priceCents: number; features: string[] }[]; phoneVerification: string | null }

export function PlansShowcase({ go }: { go: Go }) {
  const [data, setData] = useState<PublicPlans | null>(null);
  useEffect(() => { get<PublicPlans>('/public/plans').then(setData).catch(() => setData(null)); }, []);
  if (!data) return null;
  return (
    <section className="public-plans" aria-label="Planos">
      <h2>Planos e preços</h2>
      {data.trialDays > 0 && <p className="muted small">Comece com {data.trialDays} dia{data.trialDays === 1 ? '' : 's'} de teste grátis. Sem cartão no cadastro.</p>}
      {data.plans.map((p) => (
        <div key={p.id} className="card plan-card">
          <div className="row between"><h3>{p.label}</h3><span className="badge gold">Teste grátis</span></div>
          <p className="muted small">{p.desc}</p>
          <p><span className="plan-price">{formatBRL(p.priceCents)}</span><span className="muted small"> /mês</span></p>
          <ul className="small plan-features">{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
          <button className="btn primary block" onClick={() => go('cadastro')}>Começar grátis</button>
        </div>
      ))}
    </section>
  );
}

export function Login({ go, onLogged }: { go: Go; onLogged: (me: Me) => void }) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { onLogged(await post<Me>('/auth/login', { identifier, password })); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="auth auth-wide">
      <div className="auth-col">
        <form className="card auth-card" onSubmit={submit}>
          <Brand />
          <p className="muted center">Suas contas e rendas sob controle, direto no celular</p>
          {error && <div className="alert err" role="alert">{error}{/inválid|tentativas/i.test(error) && <> <button type="button" className="link" onClick={() => go('esqueci')}>Redefinir minha senha</button></>}</div>}
          <Field label="E-mail, celular ou login" hint="Recebeu um convite? Use o login enviado (ex.: maria.silva.427)"><input autoComplete="username" autoCapitalize="none" required value={identifier} onChange={(e) => setIdentifier(e.target.value)} /></Field>
          <Field label="Senha"><input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <div className="right"><button type="button" className="link strong" onClick={() => go('esqueci')}>Esqueci minha senha</button></div>
          <button className="btn primary block" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
          <p className="small muted center">Ainda não tem conta? <button type="button" className="link" onClick={() => go('cadastro')}>Criar conta grátis</button></p>
        </form>
        <PlansShowcase go={go} />
      </div>
    </div>
  );
}

interface Pending { signupToken: string; email: string; message: string; resendInSec: number }
interface PhoneStep { celular: string; channel: string; message: string; resendInSec: number }

export function Signup({ go, onDone }: { go: Go; onDone: (me: Me) => void }) {
  const [f, setF] = useState({ name: '', email: '', celular: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [phone, setPhone] = useState<PhoneStep | null>(null);
  const set = (k: keyof typeof f, mask?: (v: string) => string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: mask ? mask(e.target.value) : e.target.value });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!validCelular(f.celular)) return setError('Celular inválido. Informe DDD + número, ex.: (11) 91234-5678.');
    setBusy(true);
    try { setPending(await post<Pending>('/auth/register', f)); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  if (pending && phone) {
    return <div className="auth"><CodeStep key="phone" title="Confirme seu celular" sub={<>Código enviado por {phone.channel} para <strong>{phone.celular}</strong>. Ele vale por 15 minutos.</>}
      info={phone.message} resendInSec={phone.resendInSec} submitLabel="Confirmar e criar conta"
      onSubmit={async (code) => onDone(await post<Me>('/auth/register/phone/confirm', { signupToken: pending.signupToken, code }))}
      onResend={() => post('/auth/register/resend', { signupToken: pending.signupToken, channel: 'phone' })}
      onBack={() => { setPending(null); setPhone(null); }} footnote={`Não chegou? Confira se o número tem ${phone.channel} e está certo.`} /></div>;
  }
  if (pending) {
    return <div className="auth"><CodeStep key="email" title="Confirme seu e-mail" sub={<>Código enviado para <strong>{pending.email}</strong>. Ele vale por 15 minutos.</>}
      info={pending.message} resendInSec={pending.resendInSec} submitLabel="Confirmar e-mail"
      onSubmit={async (code) => {
        const r = await post<any>('/auth/register/confirm', { signupToken: pending.signupToken, code });
        if (r.step === 'phone') setPhone(r); else onDone(r as Me);
      }}
      onResend={() => post('/auth/register/resend', { signupToken: pending.signupToken, channel: 'email' })}
      onBack={() => setPending(null)} footnote="Não chegou? Confira o spam e se o e-mail está certo." /></div>;
  }
  return (
    <div className="auth">
      <form className="card auth-card" onSubmit={submit}>
        <Brand />
        <h2 className="center">Criar conta</h2>
        <div className="alert info">Teste grátis, sem cartão. Seus dados financeiros continuam guardados só no seu aparelho.</div>
        {error && <div className="alert err" role="alert">{error}</div>}
        <Field label="Seu nome"><input required minLength={2} value={f.name} onChange={set('name')} autoComplete="name" /></Field>
        <Field label="E-mail" hint="Enviaremos um código para confirmar que o e-mail é seu"><input type="email" required value={f.email} onChange={set('email')} autoComplete="email" /></Field>
        <Field label="Celular (WhatsApp)" hint="Com DDD. Enviaremos um código para confirmar. Também serve para entrar na conta">
          <input required type="tel" inputMode="tel" value={f.celular} onChange={set('celular', maskCelular)} placeholder="(11) 91234-5678" autoComplete="tel-national" aria-label="Celular" />
        </Field>
        <Field label="Senha" hint="Mínimo de 8 caracteres"><input type="password" required minLength={8} value={f.password} onChange={set('password')} autoComplete="new-password" /></Field>
        <button className="btn primary block" disabled={busy}>{busy ? 'Enviando código…' : 'Continuar'}</button>
        <p className="small muted center">Já tem conta? <button type="button" className="link" onClick={() => go('login')}>Entrar</button></p>
      </form>
    </div>
  );
}

function CodeStep({ title, sub, info: info0, resendInSec, submitLabel, onSubmit, onResend, onBack, footnote }: {
  title: string; sub: ReactNode; info: string; resendInSec: number; submitLabel: string; footnote: string;
  onSubmit: (code: string) => Promise<void>; onResend: () => Promise<any>; onBack: () => void;
}) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState(info0);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(resendInSec);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  const confirm = async (e?: FormEvent) => {
    e?.preventDefault();
    if (code.length !== 6) return setError('Digite os 6 números do código.');
    setBusy(true); setError('');
    try { await onSubmit(code); } catch (err) { setError((err as Error).message); setCode(''); } finally { setBusy(false); }
  };
  const resend = async () => {
    setError('');
    try { const r = await onResend(); setInfo('Enviamos um novo código. ' + (r?.message ?? '')); setWait(r?.resendInSec ?? 60); } catch (err) { setError((err as Error).message); }
  };
  return (
    <form className="card auth-card" onSubmit={confirm}>
      <Brand />
      <h2 className="center">{title}</h2>
      <p className="muted small center">{sub}</p>
      {info && !error && <div className="alert info" role="status">{info}</div>}
      {error && <div className="alert err" role="alert">{error}</div>}
      <Field label="Código de 6 dígitos">
        <input ref={input} className="code-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} aria-label="Código de confirmação" onChange={(e) => setCode(onlyDigits(e.target.value).slice(0, 6))} />
      </Field>
      <button className="btn primary block" disabled={busy || code.length !== 6}>{busy ? 'Confirmando…' : submitLabel}</button>
      <div className="row between wrap gap">
        <button type="button" className="btn small" onClick={resend} disabled={wait > 0}>{wait > 0 ? `Reenviar código em ${wait}s` : 'Reenviar código'}</button>
        <button type="button" className="btn small" onClick={onBack}>Corrigir dados</button>
      </div>
      <p className="small muted center">{footnote}</p>
    </form>
  );
}

export function Forgot({ go }: { go: Go }) {
  const [identifier, setIdentifier] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { setMsg((await post<{ message: string }>('/auth/forgot', { identifier })).message); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="auth">
      <form className="card auth-card" onSubmit={submit}>
        <Brand />
        <h2 className="center">Esqueci minha senha</h2>
        {msg ? <div className="alert ok" role="status">{msg}</div> : <p className="muted small center">Informe o e-mail ou celular da sua conta. Enviaremos um link para o e-mail cadastrado para criar uma nova senha (válido por 1 hora).</p>}
        {error && <div className="alert err" role="alert">{error}</div>}
        {!msg && <>
          <Field label="E-mail ou celular"><input autoComplete="username" required value={identifier} onChange={(e) => setIdentifier(e.target.value)} /></Field>
          <button className="btn primary block" disabled={busy}>{busy ? 'Enviando…' : 'Enviar link'}</button>
        </>}
        <p className="small muted center"><button type="button" className="link" onClick={() => go('login')}>Voltar para o login</button></p>
      </form>
    </div>
  );
}

export function Reset({ go, token }: { go: Go; token: string }) {
  const [valid, setValid] = useState<boolean | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!token) { setValid(false); return; }
    get<{ valid: boolean }>(`/auth/reset/${encodeURIComponent(token)}`).then((r) => setValid(r.valid)).catch(() => setValid(false));
  }, [token]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setError('As senhas não conferem.');
    setBusy(true); setError('');
    try { await post('/auth/reset', { token, password }); setDone(true); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="auth">
      <form className="card auth-card" onSubmit={submit}>
        <Brand />
        <h2 className="center">Definir nova senha</h2>
        {valid === null && <p className="muted center">Carregando…</p>}
        {valid === false && !done && <>
          <div className="alert err" role="alert">Este link é inválido, já foi usado ou expirou.</div>
          <button type="button" className="btn primary block" onClick={() => go('esqueci')}>Pedir um novo link</button>
        </>}
        {done && <>
          <div className="alert ok" role="status">Senha alterada! Por segurança, encerramos as sessões abertas. Entre com a nova senha.</div>
          <button type="button" className="btn primary block" onClick={() => go('login')}>Ir para o login</button>
        </>}
        {valid && !done && <>
          {error && <div className="alert err" role="alert">{error}</div>}
          <Field label="Nova senha" hint="Mínimo de 8 caracteres"><input type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <Field label="Repita a nova senha"><input type="password" autoComplete="new-password" required minLength={8} value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
          <button className="btn primary block" disabled={busy}>{busy ? 'Salvando…' : 'Salvar nova senha'}</button>
        </>}
        <p className="small muted center"><button type="button" className="link" onClick={() => go('login')}>Voltar para o login</button></p>
      </form>
    </div>
  );
}
