import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ApiError, get, post } from '../lib/api';
import { clearSession, loadCached, offlineDecision, saveSession, type Me } from '../lib/session';
import { downloadBackup } from '../lib/download';
import { saveAlerts, setSyncEnabled, syncNow, watchLocalChanges, type AlertsView } from '../lib/sync';
import { ofertaRestaurar, scheduleNuvem, setNuvemEnabled, watchNuvemChanges } from '../lib/nuvem';
import { Brand, Forgot, Login, Reset, Signup, type PublicRoute } from './AuthScreens';
import { Paywall } from './Paywall';
import { NovidadesPopup } from '../components/NovidadesPopup';
import { WhatsAppInvite } from '../components/WhatsAppInvite';
import { ComprovantesGate } from '../components/Comprovantes';
import { SessionContext } from './session-context';
import { SharedSyncGate } from '../components/SharedSyncGate';
import { stopSharedSync } from '../lib/shared';

type State =
  | { kind: 'loading' }
  | { kind: 'public'; route: PublicRoute }
  | { kind: 'ready'; me: Me; offline: boolean }
  | { kind: 'offline-expired' };

function initialRoute(): { route: PublicRoute | null; token: string } {
  const path = window.location.pathname.replace(/\/+$/, '');
  const q = new URLSearchParams(window.location.search);
  if (path.endsWith('/redefinir-senha')) {
    const token = q.get('token') ?? '';
    window.history.replaceState(null, '', '/'); // o token não fica no histórico
    return { route: 'redefinir', token };
  }
  if (path.endsWith('/esqueci-senha')) { window.history.replaceState(null, '', '/'); return { route: 'esqueci', token: '' }; }
  if (path.endsWith('/cadastro')) { window.history.replaceState(null, '', '/'); return { route: 'cadastro', token: '' }; }
  return { route: null, token: '' };
}

/** Retorno do Mercado Pago (?billing=…&payment_id=…): lê e limpa a URL. */
function takeBillingReturn() {
  const q = new URLSearchParams(window.location.search);
  const billing = q.get('billing');
  const paymentId = q.get('payment_id') || q.get('collection_id');
  const email = q.get('email'); // retorno do link de confirmação de e-mail
  if (billing || paymentId || email) window.history.replaceState(null, '', window.location.pathname);
  return { billing, paymentId, email };
}

/**
 * Porta de entrada: exige login e assinatura ativa (teste, paga ou Master) para usar o app.
 * Offline: usa o status em cache dentro da validade (padrão 72 h, nunca além do vencimento) e revalida
 * ao abrir com internet.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const [boot] = useState(initialRoute);
  const [state, setState] = useState<State>(() => (boot.route ? { kind: 'public', route: boot.route } : { kind: 'loading' }));
  const [billingReturn] = useState(takeBillingReturn);
  const [notice, setNotice] = useState('');

  const accept = useCallback((me: Me, offline = false) => {
    if (!offline) saveSession(me);
    setState({ kind: 'ready', me, offline });
  }, []);

  const load = useCallback(async () => {
    try {
      accept(await get<Me>('/auth/me'));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { clearSession(); setState((s) => (s.kind === 'public' ? s : { kind: 'public', route: 'login' })); return; }
      const cached = loadCached();
      if (!cached) { setState({ kind: 'public', route: 'login' }); return; }
      const d = offlineDecision(cached);
      if (d === 'expired-cache') setState({ kind: 'offline-expired' });
      else accept(d === 'ok' ? cached.me : { ...cached.me, subscription: { ...cached.me.subscription, active: false, status: cached.me.subscription.status === 'BLOQUEADA' ? 'BLOQUEADA' : 'VENCIDA' } }, true);
    }
  }, [accept]);

  useEffect(() => {
    if (boot.route) return; // telas públicas abertas por link
    (async () => {
      if (billingReturn.paymentId) {
        try {
          const me = await get<Me>('/auth/me');
          saveSession(me);
          const r = await post<{ renewed: boolean; subscription: Me['subscription'] }>('/billing/confirm', { paymentId: billingReturn.paymentId });
          setNotice(r.subscription.active ? 'Pagamento confirmado! Sua assinatura está ativa.' : 'Pagamento recebido pelo Mercado Pago, aguardando aprovação. Assim que for aprovado, o acesso é liberado.');
        } catch { setNotice(billingReturn.billing === 'failure' ? 'O pagamento não foi concluído. Tente de novo.' : 'Estamos confirmando o seu pagamento. Toque em "atualizar status" em instantes.'); }
      } else if (billingReturn.billing === 'failure') setNotice('O pagamento não foi concluído. Tente de novo.');
      else if (billingReturn.email === 'confirmado') setNotice('E-mail confirmado com sucesso!');
      else if (billingReturn.email === 'link-invalido') setNotice('O link de confirmação é inválido ou expirou. Peça um novo ao suporte.');
      else if (billingReturn.billing === 'pending') setNotice('Pagamento pendente (ex.: Pix ainda não pago). Assim que for aprovado, o acesso é liberado.');
      await load();
    })();
  }, []);

  // Revalida ao voltar para o app, ao reconectar e quando alguma chamada responder 402.
  useEffect(() => {
    const vis = () => { if (document.visibilityState === 'visible' && navigator.onLine) void load(); };
    const online = () => void load();
    const pay = () => void load();
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('online', online);
    window.addEventListener('kofre:payment-required', pay);
    return () => { document.removeEventListener('visibilitychange', vis); window.removeEventListener('online', online); window.removeEventListener('kofre:payment-required', pay); };
  }, [load]);

  // Alertas: com a sessão válida e on-line, carrega a configuração e sincroniza (se houver consentimento).
  const ready = state.kind === 'ready' && !state.offline && state.me.subscription.active;
  useEffect(() => {
    setSyncEnabled(ready);
    setNuvemEnabled(ready);
    if (!ready) return;
    watchLocalChanges();
    // 2.8.0: dados na nuvem — envio automático (se ligado) e oferta de restaurar num aparelho novo.
    watchNuvemChanges();
    void ofertaRestaurar().catch(() => undefined).finally(() => scheduleNuvem(3000));
    get<AlertsView>('/alertas').then((v) => { saveAlerts(v); if (v.sync.consent) void syncNow(); }).catch(() => undefined);
  }, [ready]);

  const logout = useCallback(async () => {
    stopSharedSync();
    try { await post('/auth/logout'); } catch { /* offline: limpa assim mesmo */ }
    clearSession();
    saveAlerts(null);
    setState({ kind: 'public', route: 'login' });
  }, []);

  const go = (route: PublicRoute) => setState({ kind: 'public', route });

  if (state.kind === 'loading') return <div className="auth"><div className="card auth-card"><Brand /><p className="center muted">Carregando…</p></div></div>;
  if (state.kind === 'public') {
    if (state.route === 'cadastro') return <Signup go={go} onDone={(me) => accept(me)} />;
    if (state.route === 'esqueci') return <Forgot go={go} />;
    if (state.route === 'redefinir') return <Reset go={go} token={boot.token} />;
    return <Login go={go} onLogged={(me) => accept(me)} />;
  }
  if (state.kind === 'offline-expired') {
    return (
      <div className="auth">
        <div className="card auth-card">
          <Brand />
          <h2 className="center">Conecte-se à internet</h2>
          <p className="center muted">Faz tempo que o app não confirma a sua assinatura. Conecte-se para continuar. Seus dados continuam neste aparelho.</p>
          <button className="btn primary block" onClick={() => load()}>Tentar de novo</button>
          <button className="btn outline block" onClick={() => downloadBackup()}>⬇ Exportar backup</button>
        </div>
      </div>
    );
  }
  const { me, offline } = state;
  if (!me.subscription.active) return <><Paywall me={me} notice={notice} onRefresh={load} onLogout={logout} /><NovidadesPopup enabled={!offline} /></>;
  return (
    <SessionContext.Provider value={{ me, offline, refresh: load, setMe: (m) => accept(m), logout }}>
      <NovidadesPopup enabled={!offline} />
      <WhatsAppInvite enabled={!offline} />
      <ComprovantesGate enabled={!offline} />
      <SharedSyncGate me={me} offline={offline} onGone={() => void load()} />
      {notice && <div className="notice-bar" role="status" onClick={() => setNotice('')}>{notice} <span aria-hidden>✕</span></div>}
      {children}
    </SessionContext.Provider>
  );
}
