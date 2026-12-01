import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { post } from '../api';
import { useAuth } from '../auth';
import { Field, useApi, Loading, ErrorBox } from '../ui';
import { InstallButton } from '../pwa';
import { PlansShowcase, ForgotPassword, ResetPassword, VerifyEmail, usePlanNames } from './PublicAuth';
import { normalizeCoupon, storedCoupon } from '../billing';
import { MfaLoginStep } from './Security';
import { SignupFlow, CompleteCadastro } from './Cadastro';
import { VersaoRodape } from '../Versao';

export function Brand() {
  return <div className="brand"><img src="/logo.svg" alt="" /> MCKBOT</div>;
}
/** v1.62.0: marca do MCK ROTAS (produto próprio; mesmo login e mesma conta do MCKBOT). */
export function BrandRotas() {
  return <div className="brand"><img src="/logo.svg" alt="" /> MCK ROTAS</div>;
}

const AuthWrap = ({ children }: { children: React.ReactNode }) => <div className="auth">{children}</div>;
export const Forgot = () => <ForgotPassword app="mckbot" Wrap={AuthWrap} Brand={Brand} />;
export const Reset = () => <ResetPassword app="mckbot" Wrap={AuthWrap} Brand={Brand} />;
export const Verify = () => <VerifyEmail Wrap={AuthWrap} Brand={Brand} />;
export const Completar = () => <CompleteCadastro Wrap={AuthWrap} Brand={Brand} />;


export function Login({ rotas = false }: { rotas?: boolean }) {
  const { setMe } = useAuth();
  // v1.62.0: entrada pelo MCK ROTAS (/rotas/login) cai em /rotas depois de entrar.
  const destino = rotas ? '/rotas' : '/';
  const Marca = rotas ? BrandRotas : Brand;
  const nav = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const r = await post('/auth/login', { identifier, password, app: rotas ? 'rotas' : 'mckbot' });
      if (r?.mfaRequired) { setMfaToken(r.mfaToken); setPassword(''); } else { setMe(r); nav(destino); }
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="auth auth-wide">
      <div className="auth-col">
        {mfaToken ? (
          <div className="card stack"><Marca /><MfaLoginStep mfaToken={mfaToken} app="mckbot" onDone={(m) => { setMe(m); nav(destino); }} onCancel={() => setMfaToken(null)} /></div>
        ) : (
        <form className="card stack" onSubmit={submit}>
          <Marca />
          <p className="muted" style={{ textAlign: 'center' }}>{rotas ? 'Frota, rotas, coletas e entregas' : 'Atendimento no WhatsApp com fluxos e IA'}</p>
          {error && <div className="alert err" role="alert">{error}{/incorret|inválid|bloquead/i.test(error) && <> <Link to="/esqueci-senha" style={{ fontWeight: 600 }}>Redefinir minha senha</Link></>}</div>}
          <Field label="E-mail, CPF/CNPJ ou celular"><input autoComplete="username" required value={identifier} onChange={(e) => setIdentifier(e.target.value)} /></Field>
          <Field label="Senha"><input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <div style={{ textAlign: 'right', marginTop: -6 }}><Link to="/esqueci-senha" style={{ fontWeight: 600 }}>Esqueci minha senha</Link></div>
          <button className="btn primary" disabled={busy}>{busy ? 'Entrando…' : 'Entrar'}</button>
          <p className="small muted" style={{ textAlign: 'center' }}>Ainda não tem conta? <Link to={rotas ? '/rotas/cadastro' : '/cadastro'}>Criar conta grátis</Link></p>
          <div className="row" style={{ justifyContent: 'center', gap: 12, flexWrap: 'wrap' }}>
            <InstallButton appName="MCKBOT" />
            <a href="/mensagem/login" className="small">Ir para MCK Mensagens</a>
            {rotas ? <Link to="/login" className="small">Ir para o MCKBOT</Link> : <Link to="/rotas/login" className="small">Ir para o MCK ROTAS</Link>}
          </div>
          <VersaoRodape />
        </form>
        )}
        {!rotas && <PlansShowcase />}
      </div>
    </div>
  );
}

/**
 * v1.62.0 — Cadastro do MCK ROTAS (/rotas/cadastro ou /cadastro?app=rotas): mesmo cadastro e mesma confirmação por
 * e-mail do MCKBOT; a conta já começa com 7 dias grátis do MCK ROTAS (sem cartão) e cai em /rotas.
 */
export function RegisterRotas() {
  const { setMe } = useAuth();
  const nav = useNavigate();
  return (
    <div className="auth">
      <SignupFlow app="rotas" Brand={BrandRotas}
        notices={<div className="alert info" data-testid="aviso-rotas">Frota, rotas, coletas e entregas. <strong>7 dias grátis, sem cartão.</strong> Depois, você paga por veículo ativo no mês.</div>}
        onDone={(m) => { setMe(m); nav('/rotas'); }} />
    </div>
  );
}

export function Register() {
  const { setMe } = useAuth();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  if (sp.get('app') === 'rotas') return <RegisterRotas />;
  const plano = sp.get('plano');
  const PLAN_NAME = usePlanNames(); // nomes do Master; plano fora de venda não aparece
  const cupom = normalizeCoupon(sp.get('cupom')) || storedCoupon();
  return (
    <div className="auth">
      <SignupFlow app="mckbot" Brand={Brand}
        notices={<>
          {plano && PLAN_NAME[plano] && <div className="alert info">Plano escolhido: <strong>{PLAN_NAME[plano]}</strong>. Você começa no teste grátis e assina quando quiser, na tela Plano.</div>}
          {cupom && <div className="alert info">Cupom de desconto <strong>{cupom}</strong> guardado: ele já aparece aplicado na tela Plano quando você for assinar.</div>}
        </>}
        onDone={(m) => { setMe(m); nav(cupom ? `/plano?cupom=${encodeURIComponent(cupom)}` : plano && PLAN_NAME[plano] ? '/plano' : '/'); }} />
    </div>
  );
}

export function AcceptInvite() {
  const { token } = useParams();
  const { me, setMe } = useAuth();
  const nav = useNavigate();
  const info = useApi<{ email: string; role: string; orgName: string; hasAccount: boolean }>(`/auth/invite/${token}`);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const accept = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { setMe(await post('/auth/accept-invite', info.data?.hasAccount ? { token } : { token, name, password })); nav('/'); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="auth">
      <form className="card stack" onSubmit={accept}>
        <Brand />
        {info.loading && <Loading />}
        {info.error && <ErrorBox error={info.error} />}
        {info.data && (
          <>
            <h2 style={{ textAlign: 'center' }}>Convite para {info.data.orgName}</h2>
            <p className="muted" style={{ textAlign: 'center' }}>Convite para <strong>{info.data.email}</strong></p>
            {error && <div className="alert err" role="alert">{error}</div>}
            {info.data.hasAccount ? (
              me?.user.email === info.data.email
                ? <button className="btn primary" disabled={busy}>Aceitar convite</button>
                : <div className="alert info">Você já tem conta com esse e-mail. <Link to={`/login`}>Entre com {info.data.email}</Link> e abra este link de novo.</div>
            ) : (
              <>
                <Field label="Seu nome"><input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} /></Field>
                <Field label="Crie uma senha" hint="Mínimo de 8 caracteres"><input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
                <button className="btn primary" disabled={busy}>{busy ? 'Entrando…' : 'Criar conta e entrar'}</button>
              </>
            )}
          </>
        )}
      </form>
    </div>
  );
}

export function NoOrg() {
  const { setMe, logout } = useAuth();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try { setMe(await post('/auth/orgs', { name })); } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="auth">
      <form className="card stack" onSubmit={submit}>
        <Brand />
        <h2>Você não participa de nenhuma organização</h2>
        <p className="muted">Crie a sua ou peça um novo convite ao administrador.</p>
        {error && <div className="alert err">{error}</div>}
        <Field label="Nome da organização"><input required minLength={2} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <button className="btn primary" disabled={busy}>{busy ? 'Criando…' : 'Criar organização'}</button>
        <button type="button" className="btn" onClick={logout}>Sair</button>
      </form>
    </div>
  );
}
