import { useCallback, useEffect, useState } from 'react';
import { db, getSetting, setSetting, type Installment } from './lib/db';
import { todayISO } from './lib/dates';
import { formatBRL } from './lib/money';
import { pendingInstallments } from './lib/pending';
import { ActionsContext, type Actions } from './components/actions';
import { PayDialog, PaymentsDialog, ReceiptViewer } from './components/Receipt';
import { remainingCents } from './lib/payments';
import { Modal } from './components/ui';
import { statusText } from './components/InstallmentRow';
import { Dashboard } from './pages/Dashboard';
import { Bills } from './pages/Bills';
import { Incomes } from './pages/Incomes';
import { NewBill } from './pages/NewBill';
import { ComingSoon, More } from './pages/More';
import { Perfil, Avatar } from './pages/Perfil';
import { Alertas } from './pages/Alertas';
import { Master } from './pages/Master';
import { Compartilhar } from './pages/Compartilhar';
import { useSession } from './auth/session-context';
import { APP_VERSION, unseenEntries, type ChangelogEntry } from './lib/changelog';
import { ensureRecurringInstallments, installmentNumberLabel } from './lib/recurring';
import { KofreIA } from './components/KofreIA';

const svg = (d: string) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const ICONS = {
  home: svg('M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10'),
  bill: svg('M6 2h12v20l-3-2-3 2-3-2-3 2zM9 7h6M9 11h6M9 15h4'),
  plus: svg('M12 5v14M5 12h14'),
  coin: svg('M12 2a10 10 0 100 20 10 10 0 000-20zM15 8.5c-.6-.9-1.7-1.5-3-1.5-1.7 0-3 .9-3 2.2 0 3 6 1.6 6 4.6 0 1.3-1.3 2.2-3 2.2-1.4 0-2.6-.6-3.2-1.6M12 5v2M12 17v2'),
  menu: svg('M4 6h16M4 12h16M4 18h16'),
};

type Tab = 'inicio' | 'contas' | 'rendas' | 'mais' | 'embreve' | 'perfil' | 'alertas' | 'master' | 'compartilhar';
const SNOOZE_MS = 2 * 60 * 60 * 1000; // "Lembrar depois" = 2 horas

export default function App() {
  const { me, offline } = useSession();
  const [tab, setTab] = useState<Tab>('inicio');
  const [paying, setPaying] = useState<{ it: Installment; mode: 'total' | 'parcial' } | null>(null);
  const [listing, setListing] = useState<Installment | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  const [creating, setCreating] = useState<{ boleto: boolean } | null>(null);
  const [pending, setPending] = useState<Installment[] | null>(null);
  const [whatsNew, setWhatsNew] = useState<ChangelogEntry[] | null>(null);

  // "O que há de novo": uma vez por versão (guardado no aparelho).
  useEffect(() => {
    getSetting<string | null>('versaoVista', null).then((v) => {
      const list = unseenEntries(v);
      if (list.length) setWhatsNew(list);
      else if (v !== APP_VERSION) void setSetting('versaoVista', APP_VERSION);
    }).catch(() => undefined);
  }, []);
  const closeWhatsNew = () => { setWhatsNew(null); void setSetting('versaoVista', APP_VERSION); };

  const checkPending = useCallback(async (force = false) => {
    // Contas mensais: gera os meses que faltam (até o mês seguinte) antes de olhar as pendências.
    await ensureRecurringInstallments().catch(() => 0);
    const snoozeUntil = await getSetting<number>('snoozeUntil', 0);
    if (!force && snoozeUntil > Date.now()) return;
    const all = await db.installments.where('paid').equals(0).toArray();
    const list = pendingInstallments(all, todayISO());
    setPending(list.length ? list : null);
    if (list.length) maybeNotify(list);
  }, []);

  useEffect(() => {
    checkPending();
    const onVis = () => document.visibilityState === 'visible' && checkPending();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [checkPending]);

  const actions: Actions = {
    pay: (i) => setPaying({ it: i, mode: 'total' }),
    payPartial: (i) => setPaying({ it: i, mode: 'parcial' }),
    viewPayments: (i) => setListing(i),
    viewReceipt: (id) => setViewing(id),
    newBill: (withBoleto = false) => setCreating({ boleto: withBoleto }),
  };

  const remindLater = async () => {
    await setSetting('snoozeUntil', Date.now() + SNOOZE_MS);
    setPending(null);
  };

  const today = todayISO();

  return (
    <ActionsContext.Provider value={actions}>
      <div className="app">
        <div className="topbar">
          <img src="./icons/icon.svg" alt="" width={28} height={28} />
          <span className="brand">Minha Caixa <b>Kofre</b></span>
          {offline && <span className="offline-pill" title="Usando o status salvo da assinatura">offline</span>}
          <button className="avatar-btn" onClick={() => setTab('perfil')} aria-label="Abrir perfil"><Avatar me={me} size={32} /></button>
        </div>
        {me.subscription.status === 'TRIAL' && !me.subscription.sharedBy && me.subscription.validUntil && tab !== 'perfil' && (
          <button className="trial-bar" onClick={() => setTab('perfil')}>Teste grátis até {new Date(me.subscription.validUntil).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · Assinar</button>
        )}
        {me.user.mustChangePassword && tab !== 'perfil' && (
          <button className="trial-bar" onClick={() => setTab('perfil')}>Você entrou com a senha do convite · Criar minha senha</button>
        )}
        <main>
          {tab === 'inicio' && <Dashboard goTo={setTab} />}
          {tab === 'contas' && <Bills />}
          {tab === 'rendas' && <Incomes />}
          {tab === 'mais' && <More onComingSoon={() => setTab('embreve')} onProfile={() => setTab('perfil')} onAlerts={() => setTab('alertas')} onShare={() => setTab('compartilhar')} />}
          {tab === 'compartilhar' && <Compartilhar onBack={() => setTab('mais')} />}
          {tab === 'perfil' && <Perfil onBack={() => setTab('mais')} onAlerts={() => setTab('alertas')} onMaster={() => setTab('master')} />}
          {tab === 'alertas' && <Alertas onBack={() => setTab('perfil')} />}
          {tab === 'master' && me.user.isSuperAdmin && <Master onBack={() => setTab('perfil')} />}
          {tab === 'embreve' && <ComingSoon onBack={() => setTab('mais')} />}
        </main>
        <nav className="tabbar" aria-label="Navegação">
          {([
            ['inicio', ICONS.home, 'Início'],
            ['contas', ICONS.bill, 'Contas'],
            ['add', ICONS.plus, 'Nova'],
            ['rendas', ICONS.coin, 'Rendas'],
            ['mais', ICONS.menu, 'Mais'],
          ] as const).map(([key, icon, label]) =>
            key === 'add' ? (
              <button key={key} className="tab add" onClick={() => setCreating({ boleto: false })} aria-label="Nova conta">
                <span className="tab-icon">{icon}</span>
              </button>
            ) : (
              <button key={key} className={`tab ${tab === key || (key === 'mais' && ['embreve', 'perfil', 'alertas', 'master', 'compartilhar'].includes(tab)) ? 'on' : ''}`} onClick={() => setTab(key)}>
                <span className="tab-icon">{icon}</span>
                <span className="tab-label">{label}</span>
              </button>
            ),
          )}
        </nav>
        <KofreIA userId={me.user.id} />
      </div>

      {pending && !paying && !creating && !listing && (
        <Modal title="Contas pedindo atenção" onClose={remindLater}
          footer={<button className="btn ghost block" onClick={remindLater}>Lembrar depois</button>}>
          <p className="muted">Vencidas e que vencem até 3 dias:</p>
          <ul className="list pending-list">
            {pending.map((it) => (
              <li key={it.id} className={`item st-${it.dueDate < today ? 'vencida' : it.dueDate === today ? 'hoje' : 'breve'}`}>
                <div className="item-main">
                  <span className="item-title">{it.description}{(it.total > 1 || it.total === 0) && <small> · {installmentNumberLabel(it)}</small>}</span>
                  <span className="item-sub">{remainingCents(it) < it.amountCents ? `falta ${formatBRL(remainingCents(it))} de ${formatBRL(it.amountCents)}` : formatBRL(it.amountCents)} · {statusText(it.dueDate, today)}</span>
                </div>
                <button className="btn tiny primary" onClick={() => setPaying({ it, mode: 'total' })}>Pagar agora <small>(anexar comprovante)</small></button>
              </li>
            ))}
          </ul>
        </Modal>
      )}

      {whatsNew && !pending && !paying && !creating && (
        <Modal title={`O que há de novo na versão ${APP_VERSION}`} onClose={closeWhatsNew}
          footer={<button className="btn primary block" onClick={closeWhatsNew}>Entendi</button>}>
          {whatsNew.map((e) => (
            <div key={e.versao} className="whats-new">
              <h3 className="card-title">{e.titulo}</h3>
              <ul>{e.itens.map((t, i) => <li key={i}>{t}</li>)}</ul>
            </div>
          ))}
          <button className="link small" onClick={() => { closeWhatsNew(); setTab('rendas'); }}>Ver minhas rendas →</button>
        </Modal>
      )}

      {paying && <PayDialog key={`${paying.it.id}-${paying.mode}`} installment={paying.it} mode={paying.mode} onClose={() => { setPaying(null); if (pending) checkPending(true); }} />}
      {listing && <PaymentsDialog installment={listing} onClose={() => setListing(null)} onViewReceipt={(id) => setViewing(id)} />}
      {viewing != null && <ReceiptViewer receiptId={viewing} onClose={() => setViewing(null)} />}
      {creating && <NewBill startWithBoleto={creating.boleto} onClose={() => setCreating(null)} />}
    </ActionsContext.Provider>
  );
}

/** Notificação do navegador (se o usuário ativou), no máximo uma vez por dia. */
async function maybeNotify(list: Installment[]) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (!(await getSetting('notifications', false))) return;
    const today = todayISO();
    if ((await getSetting('lastNotified', '')) === today) return;
    await setSetting('lastNotified', today);
    const overdue = list.filter((i) => i.dueDate < today).length;
    const body = overdue
      ? `${overdue} conta(s) vencida(s) e ${list.length - overdue} vencendo em breve.`
      : `${list.length} conta(s) vencendo nos próximos dias.`;
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) reg.showNotification('Minha Caixa Kofre', { body, icon: './icons/icon-192.png', badge: './icons/icon-192.png', tag: 'pendencias' });
    else new Notification('Minha Caixa Kofre', { body, icon: './icons/icon-192.png' });
  } catch {
    /* notificações são opcionais */
  }
}
