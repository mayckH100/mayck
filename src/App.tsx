import { useCallback, useEffect, useState } from 'react';
import { db, getSetting, setSetting, type Installment } from './lib/db';
import { todayISO } from './lib/dates';
import { formatBRL } from './lib/money';
import { pendingInstallments } from './lib/pending';
import { ActionsContext, type Actions } from './components/actions';
import { PayDialog, ReceiptViewer } from './components/Receipt';
import { Modal } from './components/ui';
import { statusText } from './components/InstallmentRow';
import { Dashboard } from './pages/Dashboard';
import { Bills } from './pages/Bills';
import { Incomes } from './pages/Incomes';
import { NewBill } from './pages/NewBill';
import { ComingSoon, More } from './pages/More';

type Tab = 'inicio' | 'contas' | 'rendas' | 'mais' | 'embreve';
const SNOOZE_MS = 2 * 60 * 60 * 1000; // "Lembrar depois" = 2 horas

export default function App() {
  const [tab, setTab] = useState<Tab>('inicio');
  const [paying, setPaying] = useState<Installment | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  const [creating, setCreating] = useState<{ boleto: boolean } | null>(null);
  const [pending, setPending] = useState<Installment[] | null>(null);

  const checkPending = useCallback(async (force = false) => {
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
    pay: (i) => setPaying(i),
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
        </div>
        <main>
          {tab === 'inicio' && <Dashboard goTo={setTab} />}
          {tab === 'contas' && <Bills />}
          {tab === 'rendas' && <Incomes />}
          {tab === 'mais' && <More onComingSoon={() => setTab('embreve')} />}
          {tab === 'embreve' && <ComingSoon onBack={() => setTab('mais')} />}
        </main>
        <nav className="tabbar" aria-label="Navegação">
          {([
            ['inicio', '🏠', 'Início'],
            ['contas', '🧾', 'Contas'],
            ['add', '＋', 'Nova'],
            ['rendas', '💰', 'Rendas'],
            ['mais', '☰', 'Mais'],
          ] as const).map(([key, icon, label]) =>
            key === 'add' ? (
              <button key={key} className="tab add" onClick={() => setCreating({ boleto: false })} aria-label="Nova conta">
                <span className="tab-icon">{icon}</span>
              </button>
            ) : (
              <button key={key} className={`tab ${tab === key || (key === 'mais' && tab === 'embreve') ? 'on' : ''}`} onClick={() => setTab(key)}>
                <span className="tab-icon">{icon}</span>
                <span className="tab-label">{label}</span>
              </button>
            ),
          )}
        </nav>
      </div>

      {pending && !paying && !creating && (
        <Modal title="Contas pedindo atenção" onClose={remindLater}
          footer={<button className="btn ghost block" onClick={remindLater}>Lembrar depois</button>}>
          <p className="muted">Vencidas e que vencem até 3 dias:</p>
          <ul className="list pending-list">
            {pending.map((it) => (
              <li key={it.id} className={`item st-${it.dueDate < today ? 'vencida' : it.dueDate === today ? 'hoje' : 'breve'}`}>
                <div className="item-main">
                  <span className="item-title">{it.description}{it.total > 1 && <small> · {it.number}/{it.total}</small>}</span>
                  <span className="item-sub">{formatBRL(it.amountCents)} · {statusText(it.dueDate, today)}</span>
                </div>
                <button className="btn tiny primary" onClick={() => setPaying(it)}>Pagar agora<br /><small>(anexar comprovante)</small></button>
              </li>
            ))}
          </ul>
        </Modal>
      )}

      {paying && <PayDialog installment={paying} onClose={() => { setPaying(null); if (pending) checkPending(true); }} />}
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
