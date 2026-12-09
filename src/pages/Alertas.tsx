import { useEffect, useState } from 'react';
import { del, get, post, put } from '../lib/api';
import { cachedAlerts, saveAlerts, syncNow, type AlertsView } from '../lib/sync';
import { EXPENSE_CATEGORIES } from '../lib/categories';
import { formatBRL } from '../lib/money';
import { fmtDateTime } from '../lib/session';
import { maskCelular } from '../auth/AuthScreens';
import { Field, MoneyInput, toast } from '../components/ui';
import { useSession } from '../auth/session-context';
import { openWhatsAppPermission } from '../components/WhatsAppInvite';

const TYPE_LABEL: Record<string, string> = { VENCE_EM_BREVE: 'Conta vencendo', VENCE_HOJE: 'Vence hoje', BOLETO_NOVO: 'Boleto novo', LIMITE_80: 'Limite em 80%', LIMITE_100: 'Limite ultrapassado' };

/** Perfil → Alertas (como a tela de Alertas do MCKBOT): WhatsApp com opt-in, canais, avisos, limites e consentimento. */
export function Alertas({ onBack }: { onBack: () => void }) {
  const { offline } = useSession();
  const [v, setV] = useState<AlertsView | null>(cachedAlerts());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [phone, setPhone] = useState('');
  const [optIn, setOptIn] = useState(false);
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [limit, setLimit] = useState<number | null>(null);
  const [catLimits, setCatLimits] = useState<Record<string, number | null>>({});

  const apply = (nv: AlertsView) => {
    setV(nv); saveAlerts(nv);
    setLimit(nv.limits.monthlyCents);
    setCatLimits(Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c, nv.limits.byCategory[c] ?? null])));
  };
  useEffect(() => { get<AlertsView>('/alertas').then(apply).catch((e) => setError(e.message)); }, []);
  // 2.6.0: voltou do WhatsApp (depois de enviar a mensagem da permissão)? Atualiza a tela.
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      get<AlertsView>('/alertas').then((nv) => { apply(nv); if (nv.whatsapp.connected) setWaiting(false); }).catch(() => undefined);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setError('');
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };
  const cfg = (body: object, msg?: string) => run('cfg', async () => { apply(await put<AlertsView>('/alertas/config', body)); if (msg) toast(msg); });

  if (!v) return <section className="page"><header className="page-head"><button className="link" onClick={onBack}>← Voltar</button></header><p className="muted">{error || 'Carregando…'}</p></section>;
  const wa = v.whatsapp;
  const dis = !!busy || offline;

  return (
    <section className="page alertas">
      <header className="page-head"><button className="link" onClick={onBack}>← Voltar</button><h1>Alertas</h1><span /></header>
      {offline && <div className="alert info">Sem internet: as configurações de alertas precisam de conexão.</div>}
      {error && <div className="alert err" role="alert">{error}</div>}

      <div className={`card consent ${v.sync.consent ? 'on' : ''}`}>
        <h3 className="card-title">Autorização dos dados</h3>
        <p className="small">Seus dados financeiros ficam só neste aparelho. Para o Kofre avisar você mesmo com o app fechado, é preciso enviar ao servidor <strong>apenas o mínimo</strong>:</p>
        <ul className="small">
          <li>descrição, valor, vencimento e se está paga, de cada conta e parcela;</li>
          <li>se a conta tem boleto (sim/não) e a categoria;</li>
          <li>o seu limite de gastos e o total gasto no mês.</li>
        </ul>
        <p className="small muted">Não enviamos linha digitável, banco, comprovantes, rendas nem o backup. Você pode retirar a autorização quando quiser: a cópia no servidor é apagada na hora.</p>
        {v.sync.consent ? <>
          <p className="small ok">✅ Autorizado em {fmtDateTime(v.sync.consentAt!)}{v.sync.lastSyncAt && <> · última sincronização {fmtDateTime(v.sync.lastSyncAt)}</>}</p>
          <div className="row gap wrap">
            <button className="btn small" disabled={dis} onClick={() => run('sync', async () => { if (await syncNow()) { apply(await get<AlertsView>('/alertas')); toast('Sincronizado'); } })}>Sincronizar agora</button>
            <button className="btn small danger" disabled={dis} onClick={() => confirm('Retirar a autorização? Os alertas param e a cópia no servidor é apagada.') && run('consent', async () => { apply(await post<AlertsView>('/alertas/consentimento', { aceito: false })); toast('Autorização retirada e dados apagados do servidor'); })}>Retirar autorização</button>
          </div>
        </> : (
          <button className="btn primary block" disabled={dis} onClick={() => run('consent', async () => { const nv = await post<AlertsView>('/alertas/consentimento', { aceito: true }); apply(nv); await syncNow(); apply(await get<AlertsView>('/alertas')); toast('Alertas ligados'); })}>
            Autorizo enviar só esses dados para receber alertas
          </button>
        )}
      </div>

      <div className="card">
        <h3 className="card-title">WhatsApp</h3>
        {wa.connected ? <>
          <p>✅ Conectado: <strong>{wa.phone}</strong></p>
          <p className="small muted">Você aceitou receber avisos do Kofre no WhatsApp em {fmtDateTime(wa.optInAt!)}.</p>
          <button className="btn small danger" disabled={dis} onClick={() => run('wa', async () => { apply(await del<AlertsView>('/alertas/whatsapp')); toast('WhatsApp desconectado'); })}>Desconectar WhatsApp</button>
        </> : !wa.available ? (
          <p className="small muted">O envio pelo WhatsApp ainda não está disponível. Use os avisos por e-mail.</p>
        ) : <>
          {wa.permitAvailable && <>
            <p className="small">Toque no botão: o WhatsApp abre com uma mensagem pronta para o Kofre. É só enviar — o número que mandar a mensagem passa a receber os avisos.</p>
            <button className="btn primary block" disabled={dis} onClick={() => run('permitir', async () => { await openWhatsAppPermission(); setWaiting(true); toast('Toque em Enviar no WhatsApp para confirmar'); })}>{busy === 'permitir' ? 'Abrindo…' : 'Permitir no WhatsApp'}</button>
            {waiting && <p className="small muted">Esperando a sua mensagem no WhatsApp… Depois de enviar, volte para cá: a tela atualiza sozinha.</p>}
          </>}
          <details className="mt" open={!wa.permitAvailable}>
          <summary className="small strong">Prefiro receber um código</summary>
          {sent ? <>
          <p className="small">Enviamos um código para <strong>{sent}</strong> no WhatsApp.</p>
          <Field label="Código de 6 dígitos"><input className="code-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} aria-label="Código do WhatsApp" /></Field>
          <div className="row gap wrap">
            <button className="btn primary" disabled={dis || code.length !== 6} onClick={() => run('wa', async () => { apply(await post<AlertsView>('/alertas/whatsapp/confirmar', { code })); setSent(null); setCode(''); toast('WhatsApp conectado'); })}>Confirmar</button>
            <button className="btn ghost" onClick={() => { setSent(null); setCode(''); }}>Trocar número</button>
          </div>
        </> : <>
          <p className="small muted">Cadastre o número que vai receber os avisos. Enviaremos um código pelo WhatsApp para confirmar.</p>
          <label className="switch-row optin">
            <input type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} />
            <span>Aceito receber avisos do Minha Caixa Kofre no WhatsApp (contas vencendo, boleto novo e limite de gastos). Posso desconectar quando quiser.</span>
          </label>
          {wa.signupPhone && <button className="btn outline block" disabled={dis || !optIn} onClick={() => run('wa', async () => { apply(await post<AlertsView>('/alertas/whatsapp/usar-cadastro', { optIn: true })); toast('WhatsApp conectado'); })}>Usar meu celular do cadastro ({wa.signupPhone})</button>}
          <Field label={wa.signupPhone ? 'Ou outro número' : 'Número do WhatsApp'}><input type="tel" inputMode="tel" placeholder="(11) 91234-5678" value={phone} onChange={(e) => setPhone(maskCelular(e.target.value))} /></Field>
          <button className="btn primary" disabled={dis || !optIn || phone.replace(/\D/g, '').length < 11} onClick={() => run('wa', async () => { const r = await post<{ phone: string }>('/alertas/whatsapp/iniciar', { celular: phone, optIn: true }); setSent(r.phone); })}>Enviar código</button>
          </>}
          </details>
        </>}
      </div>

      <div className="card">
        <h3 className="card-title">Canais</h3>
        <label className="switch-row"><span>📧 E-mail</span><input type="checkbox" checked={v.channels.email} disabled={dis} onChange={(e) => cfg({ channels: { email: e.target.checked } })} /></label>
        <label className="switch-row"><span>💬 WhatsApp{!wa.connected && <small className="muted"> (conecte acima)</small>}</span><input type="checkbox" checked={v.channels.whatsapp} disabled={dis || !wa.connected} onChange={(e) => cfg({ channels: { whatsapp: e.target.checked } })} /></label>
        {!v.channels.email && !v.channels.whatsapp && <p className="small warn">Nenhum canal ligado: você não vai receber avisos.</p>}
      </div>

      <div className="card">
        <h3 className="card-title">Quais avisos</h3>
        <label className="switch-row"><span>Conta ou parcela perto de vencer</span><input type="checkbox" checked={v.alerts.due} disabled={dis} onChange={(e) => cfg({ alerts: { due: e.target.checked } })} /></label>
        {v.alerts.due && <div className="sub-options">
          <Field label="Quantos dias antes">
            <select value={v.alerts.dueDaysBefore} disabled={dis} onChange={(e) => cfg({ alerts: { dueDaysBefore: Number(e.target.value) } })}>
              {[1, 2, 3, 5, 7, 10, 15].map((n) => <option key={n} value={n}>{n} dia{n === 1 ? '' : 's'} antes</option>)}
            </select>
          </Field>
          <label className="switch-row"><span>Avisar também no dia do vencimento</span><input type="checkbox" checked={v.alerts.dueOnDay} disabled={dis} onChange={(e) => cfg({ alerts: { dueOnDay: e.target.checked } })} /></label>
        </div>}
        <label className="switch-row"><span>Boleto novo cadastrado</span><input type="checkbox" checked={v.alerts.newBill} disabled={dis} onChange={(e) => cfg({ alerts: { newBill: e.target.checked } })} /></label>
        <label className="switch-row"><span>Limite de gastos (80% e acima de 100%)</span><input type="checkbox" checked={v.alerts.limit} disabled={dis} onChange={(e) => cfg({ alerts: { limit: e.target.checked } })} /></label>
        <p className="small muted">Os avisos saem entre 8h e 21h (horário de Brasília), no máximo um por conta, por tipo e por dia.</p>
      </div>

      <div className="card">
        <h3 className="card-title">Limite mensal de gastos</h3>
        <p className="small muted">Gasto do mês = soma das contas e parcelas que vencem no mês. O app mostra quanto já foi usado do limite.</p>
        <Field label="Limite geral por mês"><MoneyInput value={limit} onChange={setLimit} placeholder="Sem limite" /></Field>
        <details>
          <summary className="small strong">Limites por categoria (opcional)</summary>
          {EXPENSE_CATEGORIES.map((c) => (
            <Field key={c} label={c}><MoneyInput value={catLimits[c] ?? null} onChange={(x) => setCatLimits({ ...catLimits, [c]: x })} placeholder="Sem limite" /></Field>
          ))}
        </details>
        <button className="btn primary mt" disabled={dis} onClick={() => cfg({ limits: { monthlyCents: limit && limit > 0 ? limit : null, byCategory: Object.fromEntries(Object.entries(catLimits).filter(([, x]) => x && x > 0)) } }, 'Limites salvos')}>Salvar limites</button>
        {v.limits.monthlyCents ? <LimitBar spent={v.spent.cents} limit={v.limits.monthlyCents} label="Geral" /> : null}
        {Object.entries(v.limits.byCategory).map(([c, l]) => <LimitBar key={c} spent={v.spent.byCategory[c] ?? 0} limit={l} label={c} />)}
        {!v.sync.consent && (v.limits.monthlyCents || Object.keys(v.limits.byCategory).length > 0) && <p className="small muted">O gasto aparece aqui depois que você autorizar a sincronização.</p>}
      </div>

      {v.recent.length > 0 && <div className="card">
        <h3 className="card-title">Últimos avisos</h3>
        <ul className="list small">
          {v.recent.map((r, i) => <li key={i} className="row between"><span>{TYPE_LABEL[r.type] ?? r.type}</span><span className="muted">{fmtDateTime(r.at)} · {r.status === 'ENVIADO' ? (r.channels.replace('email', 'e-mail').replace('whatsapp', 'WhatsApp').replace(',', ' + ')) : 'falhou'}</span></li>)}
        </ul>
      </div>}
    </section>
  );
}

export function LimitBar({ spent, limit, label }: { spent: number; limit: number; label: string }) {
  const pct = limit > 0 ? spent / limit : 0;
  const cls = pct > 1 ? 'over' : pct >= 0.8 ? 'warn' : 'ok';
  return (
    <div className={`limit-bar ${cls}`}>
      <div className="row between small"><span>{label}</span><span><strong>{formatBRL(spent)}</strong> de {formatBRL(limit)} ({Math.round(pct * 100)}%)</span></div>
      <div className="bar" role="progressbar" aria-valuenow={Math.round(pct * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`Limite ${label}`}><span style={{ width: `${Math.min(100, pct * 100)}%` }} /></div>
      {pct > 1 && <p className="small neg">Limite ultrapassado em {formatBRL(spent - limit)}.</p>}
      {pct >= 0.8 && pct <= 1 && <p className="small warn">Você já usou {Math.round(pct * 100)}% do limite.</p>}
    </div>
  );
}
