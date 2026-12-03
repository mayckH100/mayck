import { useEffect, useState, type ReactNode } from 'react';
import { del, get, post, put } from '../lib/api';
import { formatBRL } from '../lib/money';
import { fmtDateTime } from '../lib/session';
import { Field, Modal, MoneyInput, toast } from '../components/ui';

/**
 * Painel Master (modelo do Master do MCKBOT, para a assinatura individual do Kofre):
 * Painel, Clientes (busca, filtro, paginação, detalhe e ações), Pagamentos, Renovações, Cupons, Novidades, WhatsApp, Atividade e Config.
 */
type Tab = 'painel' | 'clientes' | 'pagamentos' | 'renovacoes' | 'cupons' | 'novidades' | 'whatsapp' | 'atividade' | 'config';
const TABS: [Tab, string][] = [
  ['painel', 'Painel'], ['clientes', 'Clientes'], ['pagamentos', 'Pagamentos'], ['renovacoes', 'Renovações'],
  ['cupons', 'Cupons'], ['novidades', 'Novidades'], ['whatsapp', 'WhatsApp'], ['atividade', 'Atividade'], ['config', 'Config'],
];
const LABEL: Record<string, string> = { TRIAL: 'Teste', ATIVA: 'Ativa', VENCIDA: 'Vencida', BLOQUEADA: 'Bloqueada', MASTER: 'Master' };
const PAY_LABEL: Record<string, string> = { approved: 'Aprovado', pending: 'Pendente', in_process: 'Em análise', authorized: 'Autorizado', rejected: 'Recusado', cancelled: 'Cancelado', refunded: 'Estornado', charged_back: 'Chargeback', in_mediation: 'Em disputa' };
const PAY_CLASS: Record<string, string> = { approved: 'ativa', pending: 'trial', in_process: 'trial', authorized: 'trial' };
const BILL_LABEL: Record<string, string> = { TRIAL: 'Teste iniciado', MP: 'Pagamento Mercado Pago', MANUAL: 'Renovação manual (+1 mês)', MP_ESTORNO: 'Estorno', BLOCK: 'Bloqueio', UNBLOCK: 'Desbloqueio', EXTEND: 'Vencimento estendido', TRIAL_RESET: 'Teste reativado' };
const AUD_LABEL: Record<string, string> = { TODOS: 'Todos', TRIAL: 'Em teste', ATIVOS: 'Assinantes ativos', VENCIDOS: 'Vencidos e bloqueados' };
const STATE_LABEL: Record<string, string> = { NO_AR: 'No ar', AGENDADA: 'Agendada', ENCERRADA: 'Encerrada', INATIVA: 'Inativa' };
const dt = (iso: string | null | undefined) => (iso ? fmtDateTime(iso) : '—');
const errMsg = (e: unknown) => (e as Error).message;

function useLoad<T>(url: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    setError('');
    get<T>(url).then((d) => { if (alive) setData(d); }).catch((e) => { if (alive) setError(errMsg(e)); });
    return () => { alive = false; };
  }, [url, tick, ...deps]);
  return { data, error, reload: () => setTick((t) => t + 1) };
}

function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="row gap between mt pager">
      <button className="btn tiny" disabled={page <= 1} onClick={() => onPage(page - 1)}>← Anterior</button>
      <span className="small muted">Página {page} de {pages}</span>
      <button className="btn tiny" disabled={page >= pages} onClick={() => onPage(page + 1)}>Próxima →</button>
    </div>
  );
}
const Badge = ({ status }: { status: string }) => <span className={`badge st-${status.toLowerCase()}`}>{LABEL[status] ?? status}</span>;
const Check = ({ ok, label }: { ok: boolean; label: string }) => <span className={`small ${ok ? 'ok-text' : 'neg-text'}`}>{ok ? '✓' : '✗'} {label}</span>;

export function Master({ onBack }: { onBack: () => void }) {
  const [tab, setTab] = useState<Tab>('painel');
  const [detail, setDetail] = useState<string | null>(null);
  return (
    <section className="page master">
      <header className="page-head"><button className="link" onClick={onBack}>← Voltar</button><h1>Painel Master</h1><span /></header>
      <nav className="chips master-tabs" aria-label="Seções do Painel Master">
        {TABS.map(([k, l]) => <button key={k} className={`chip ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{l}</button>)}
      </nav>
      {tab === 'painel' && <Painel open={setDetail} goTo={setTab} />}
      {tab === 'clientes' && <Clientes open={setDetail} />}
      {tab === 'pagamentos' && <Pagamentos open={setDetail} />}
      {tab === 'renovacoes' && <Renovacoes open={setDetail} />}
      {tab === 'cupons' && <Cupons />}
      {tab === 'novidades' && <Novidades />}
      {tab === 'whatsapp' && <WhatsApp />}
      {tab === 'atividade' && <Atividade open={setDetail} />}
      {tab === 'config' && <Config />}
      {detail && <ClienteDetalhe id={detail} onClose={() => setDetail(null)} />}
    </section>
  );
}

// ---------- Painel ----------
interface Dash { totals: { assinantesAtivos: number; emTeste: number; vencidas: number; bloqueadas: number; totalClientes: number; novos7d: number; novos30d: number; vencendo7d: number; receitaMesCents: number; mrrEstimadoCents: number }; settings: { priceCents: number; trialDays: number } }
function Painel({ open, goTo }: { open: (id: string) => void; goTo: (t: Tab) => void }) {
  const { data, error } = useLoad<Dash>('/master/dashboard');
  const act = useLoad<{ items: AuditItem[] }>('/master/atividade');
  const t = data?.totals;
  return (
    <>
      {error && <div className="alert err" role="alert">{error}</div>}
      {t && <div className="stats">
        <div className="stat"><span>Assinantes ativos</span><strong>{t.assinantesAtivos}</strong></div>
        <div className="stat"><span>Em teste</span><strong>{t.emTeste}</strong></div>
        <div className="stat"><span>Vencidos / bloqueados</span><strong>{t.vencidas} / {t.bloqueadas}</strong></div>
        <div className="stat"><span>Clientes (total)</span><strong>{t.totalClientes}</strong></div>
        <div className="stat"><span>Novos em 7 dias</span><strong>{t.novos7d}</strong></div>
        <div className="stat"><span>Novos em 30 dias</span><strong>{t.novos30d}</strong></div>
        <div className="stat"><span>Receita do mês</span><strong>{formatBRL(t.receitaMesCents)}</strong></div>
        <div className="stat"><span>MRR estimado</span><strong>{formatBRL(t.mrrEstimadoCents)}</strong></div>
        <button className="stat as-stat-link" onClick={() => goTo('renovacoes')}><span>Vencem em 7 dias</span><strong>{t.vencendo7d} →</strong></button>
        <div className="stat"><span>Mensalidade · teste</span><strong>{formatBRL(data!.settings.priceCents)} · {data!.settings.trialDays}d</strong></div>
      </div>}
      <p className="small muted">MRR estimado: soma do último valor pago por cada assinante ativo (renovação manual conta pelo preço atual).</p>
      <div className="card">
        <h3 className="card-title">Atividade recente</h3>
        <AuditList items={(act.data?.items ?? []).slice(0, 10)} open={open} />
        <button className="link small" onClick={() => goTo('atividade')}>Ver toda a atividade →</button>
      </div>
    </>
  );
}

// ---------- Clientes ----------
interface Row { id: string; name: string; email: string; celular: string | null; master: boolean; createdAt: string; status: string; validUntil: string | null; emailVerified: boolean; phoneVerified: boolean; lastSeenAt: string | null; lastPayment: { at: string; amountCents: number | null } | null }
function Clientes({ open }: { open: (id: string) => void }) {
  const [q, setQ] = useState('');
  const [applied, setApplied] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ ...(applied ? { q: applied } : {}), ...(status ? { status } : {}) });
  const { data, error, reload } = useLoad<{ items: Row[]; total: number; page: number; pages: number }>(`/master/assinantes?${params}&page=${page}&pageSize=25`);
  const [busy, setBusy] = useState(false);

  const exportCsv = async () => {
    setBusy(true);
    try {
      const res = await fetch(`/api/master/assinantes.csv?${params}`, { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || `Erro ${res.status}`);
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || 'clientes-kofre.csv';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (e) { toast(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <div className="card">
      <div className="row between wrap gap">
        <h3 className="card-title">Clientes ({data?.total ?? '…'})</h3>
        <button className="btn tiny" disabled={busy} onClick={exportCsv}>{busy ? 'Gerando…' : '⬇ Exportar CSV'}</button>
      </div>
      <form className="row gap wrap" onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied(q.trim()); reload(); }}>
        <input className="grow" placeholder="Nome, e-mail ou celular" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar cliente" />
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Filtrar status" style={{ width: 'auto' }}>
          <option value="">Todos</option>{Object.entries(LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <button className="btn small">Buscar</button>
      </form>
      {error && <div className="alert err" role="alert">{error}</div>}
      <ul className="list master-list">
        {data?.items.map((r) => (
          <li key={r.id} className="master-row clickable" onClick={() => open(r.id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && open(r.id)}>
            <div className="row between"><strong>{r.name}</strong><Badge status={r.status} /></div>
            <div className="small muted">{r.email}{r.celular ? ` · ${r.celular}` : ''}</div>
            <div className="small">Vence: {dt(r.validUntil)} · Último acesso: {dt(r.lastSeenAt)}</div>
            <div className="row gap wrap"><Check ok={r.emailVerified} label="e-mail" /><Check ok={r.phoneVerified} label="celular" />
              <span className="small muted">Últ. pagamento: {r.lastPayment ? `${dt(r.lastPayment.at)}${r.lastPayment.amountCents != null ? ` (${formatBRL(r.lastPayment.amountCents)})` : ' (manual)'}` : '—'}</span></div>
          </li>
        ))}
        {data && !data.items.length && <li className="empty">Nenhum cliente encontrado.</li>}
      </ul>
      {data && <Pager page={data.page} pages={data.pages} onPage={setPage} />}
    </div>
  );
}

// ---------- Detalhe do cliente ----------
interface Detail {
  user: { id: string; name: string; email: string; celular: string | null; master: boolean; createdAt: string; emailVerified: boolean; emailVerifiedAt: string | null; phoneVerified: boolean; phoneVerifiedAt: string | null; lastSeenAt: string | null; activeSessions: number; disabled: boolean };
  subscription: { status: string; validUntil: string | null; source: string; blocked: boolean };
  lastPayment: { at: string; amountCents: number | null } | null;
  billing: { id: string; kind: string; amountCents: number | null; mpPaymentId: string | null; byMaster: boolean; newValidUntil: string | null; at: string }[];
  payments: { id: string; status: string; amountCents: number; coupon: string | null; at: string }[];
  coupons: { code: string; discountCents: number; finalCents: number; status: string; at: string }[];
  activity: AuditItem[];
}
function ClienteDetalhe({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, error, reload } = useLoad<Detail>(`/master/assinantes/${id}`);
  const [busy, setBusy] = useState('');
  const [days, setDays] = useState(7);
  const [msg, setMsg] = useState('');
  const act = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key); setMsg('');
    try { await fn(); toast(ok); reload(); } catch (e) { setMsg(errMsg(e)); } finally { setBusy(''); }
  };
  const u = data?.user;
  const s = data?.subscription;
  return (
    <Modal title={u?.name ?? 'Cliente'} onClose={onClose}>
      {error && <div className="alert err" role="alert">{error}</div>}
      {msg && <div className="alert err" role="alert">{msg}</div>}
      {u && s && <>
        <dl className="kv">
          <dt>E-mail</dt><dd>{u.email} <Check ok={u.emailVerified} label={u.emailVerified ? `confirmado ${dt(u.emailVerifiedAt)}` : 'não confirmado'} /></dd>
          <dt>Celular</dt><dd>{u.celular ?? '—'} {u.celular && <Check ok={u.phoneVerified} label={u.phoneVerified ? 'confirmado' : 'não confirmado'} />}</dd>
          <dt>Cadastro</dt><dd>{dt(u.createdAt)}</dd>
          <dt>Último acesso</dt><dd>{dt(u.lastSeenAt)} · {u.activeSessions} sessão(ões) aberta(s)</dd>
          <dt>Assinatura</dt><dd><Badge status={s.status} /> {s.source !== 'MASTER' && <span className="small muted">origem: {s.source === 'TRIAL' ? 'teste' : s.source === 'MP' ? 'Mercado Pago' : 'manual'}</span>}</dd>
          <dt>Vencimento</dt><dd>{dt(s.validUntil)}</dd>
          <dt>Último pagamento</dt><dd>{data!.lastPayment ? `${dt(data!.lastPayment.at)}${data!.lastPayment.amountCents != null ? ` · ${formatBRL(data!.lastPayment.amountCents)}` : ' · manual'}` : '—'}</dd>
        </dl>
        <p className="small muted">Os dados financeiros do cliente (contas, rendas, gastos) ficam só no aparelho dele e não aparecem aqui.</p>

        {!u.master && <div className="card inner">
          <h3 className="card-title">Ações</h3>
          <div className="row gap wrap">
            <input type="number" min={1} max={3650} value={days} onChange={(e) => setDays(Math.max(1, Number(e.target.value) || 1))} aria-label="Dias" style={{ width: '5.5rem' }} />
            <button className="btn tiny" disabled={!!busy} onClick={() => act('ext', () => post(`/master/assinantes/${id}/estender`, { days }), `Vencimento estendido em ${days} dia(s)`)}>Estender {days} dia(s)</button>
            <button className="btn tiny" disabled={!!busy} onClick={() => act('ren', () => post(`/master/assinantes/${id}/renovar`), 'Renovado por +1 mês')}>Renovar +1 mês</button>
            <button className="btn tiny" disabled={!!busy} onClick={() => confirm('Reativar o teste grátis a partir de agora?') && act('trial', () => post(`/master/assinantes/${id}/reativar-teste`, {}), 'Teste reativado')}>Reativar teste</button>
            {s.blocked
              ? <button className="btn tiny" disabled={!!busy} onClick={() => act('unb', () => post(`/master/assinantes/${id}/bloquear`, { blocked: false }), 'Desbloqueado')}>Desbloquear</button>
              : <button className="btn tiny danger" disabled={!!busy} onClick={() => confirm(`Bloquear ${u.name}?`) && act('blk', () => post(`/master/assinantes/${id}/bloquear`, { blocked: true }), 'Bloqueado')}>Bloquear</button>}
            {!u.emailVerified && <button className="btn tiny" disabled={!!busy} onClick={() => act('mail', () => post(`/master/assinantes/${id}/reenviar-confirmacao`), 'E-mail de confirmação reenviado')}>Reenviar confirmação de e-mail</button>}
          </div>
        </div>}

        <h3 className="card-title mt">Pagamentos (Mercado Pago)</h3>
        <ul className="list compact">
          {data!.payments.map((p) => <li key={p.id} className="row between"><span className="small">{dt(p.at)} · nº {p.id}{p.coupon ? ` · cupom ${p.coupon}` : ''}</span><span className="small"><span className={`badge st-${PAY_CLASS[p.status] ?? 'vencida'}`}>{PAY_LABEL[p.status] ?? p.status}</span> {formatBRL(p.amountCents)}</span></li>)}
          {!data!.payments.length && <li className="empty small">Nenhum pagamento.</li>}
        </ul>
        <h3 className="card-title mt">Histórico da assinatura</h3>
        <ul className="list compact">
          {data!.billing.map((e) => <li key={e.id} className="small">{dt(e.at)} · {BILL_LABEL[e.kind] ?? e.kind}{e.amountCents != null ? ` · ${formatBRL(e.amountCents)}` : ''}{e.newValidUntil ? ` → vence ${dt(e.newValidUntil)}` : ''}{e.byMaster ? ' · pelo Master' : ''}</li>)}
        </ul>
        {!!data!.coupons.length && <>
          <h3 className="card-title mt">Cupons usados</h3>
          <ul className="list compact">{data!.coupons.map((c, i) => <li key={i} className="small">{dt(c.at)} · {c.code} · −{formatBRL(c.discountCents)}{c.status === 'ESTORNADO' ? ' (estornado)' : ''}</li>)}</ul>
        </>}
        <h3 className="card-title mt">Atividade</h3>
        <AuditList items={data!.activity} />
      </>}
    </Modal>
  );
}

// ---------- Pagamentos ----------
interface Pay { id: string; status: string; amountCents: number; coupon: string | null; at: string; updatedAt: string; user: { id: string; name: string; email: string } | null }
function Pagamentos({ open }: { open: (id: string) => void }) {
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const { data, error } = useLoad<{ items: Pay[]; total: number; page: number; pages: number; aprovadosMes: { count: number; cents: number } }>(`/master/pagamentos?page=${page}${status ? `&status=${status}` : ''}`);
  return (
    <div className="card">
      <h3 className="card-title">Pagamentos do Mercado Pago ({data?.total ?? '…'})</h3>
      {data && <p className="small muted">Aprovados neste mês: {data.aprovadosMes.count} · {formatBRL(data.aprovadosMes.cents)}</p>}
      <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Filtrar status do pagamento" style={{ width: 'auto' }}>
        <option value="">Todos os status</option>{Object.entries(PAY_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
      </select>
      {error && <div className="alert err" role="alert">{error}</div>}
      <ul className="list master-list">
        {data?.items.map((p) => (
          <li key={p.id} className={`master-row ${p.user ? 'clickable' : ''}`} onClick={() => p.user && open(p.user.id)}>
            <div className="row between"><strong>{formatBRL(p.amountCents)}</strong><span className={`badge st-${PAY_CLASS[p.status] ?? 'vencida'}`}>{PAY_LABEL[p.status] ?? p.status}</span></div>
            <div className="small">{p.user ? `${p.user.name} · ${p.user.email}` : '—'}</div>
            <div className="small muted">{dt(p.at)} · nº {p.id}{p.coupon ? ` · cupom ${p.coupon}` : ''}{p.updatedAt !== p.at ? ` · atualizado ${dt(p.updatedAt)}` : ''}</div>
          </li>
        ))}
        {data && !data.items.length && <li className="empty">Nenhum pagamento registrado.</li>}
      </ul>
      {data && <Pager page={data.page} pages={data.pages} onPage={setPage} />}
    </div>
  );
}

// ---------- Renovações ----------
interface Ren { id: string; name: string; email: string; celular: string | null; status: string; validUntil: string; days: number; lastPayment: { at: string; amountCents: number | null } | null }
function Renovacoes({ open }: { open: (id: string) => void }) {
  const { data, error } = useLoad<{ vencendo: Ren[]; vencidos: Ren[] }>('/master/renovacoes');
  const list = (rows: Ren[], empty: string, soon: boolean) => (
    <ul className="list master-list">
      {rows.map((r) => (
        <li key={r.id} className="master-row clickable" onClick={() => open(r.id)}>
          <div className="row between"><strong>{r.name}</strong><Badge status={r.status} /></div>
          <div className="small muted">{r.email}{r.celular ? ` · ${r.celular}` : ''}</div>
          <div className="small">{soon ? `Vence ${dt(r.validUntil)} (${r.days <= 1 ? 'em até 1 dia' : `em ${r.days} dias`})` : `Venceu em ${dt(r.validUntil)} (há ${Math.abs(r.days)} dia(s))`}</div>
        </li>
      ))}
      {!rows.length && <li className="empty">{empty}</li>}
    </ul>
  );
  return (
    <>
      {error && <div className="alert err" role="alert">{error}</div>}
      <div className="card"><h3 className="card-title">Vencem nos próximos 7 dias ({data?.vencendo.length ?? '…'})</h3>{data && list(data.vencendo, 'Ninguém vence nos próximos 7 dias.', true)}</div>
      <div className="card"><h3 className="card-title">Vencidos ({data?.vencidos.length ?? '…'})</h3>{data && list(data.vencidos, 'Nenhuma assinatura vencida.', false)}</div>
    </>
  );
}

// ---------- Cupons ----------
interface Coupon { id: string; code: string; partner: string | null; type: 'PERCENT' | 'FIXED'; value: number; validUntil: string | null; maxUses: number | null; firstPaymentOnly: boolean; active: boolean; uses: number; discountTotalCents: number; used: boolean; expired: boolean }
const emptyCoupon = { code: '', partner: '', type: 'PERCENT' as 'PERCENT' | 'FIXED', percent: 10, fixed: 500 as number | null, validUntil: '', maxUses: '', firstPaymentOnly: false };
function Cupons() {
  const { data, error, reload } = useLoad<{ items: Coupon[]; settings: { priceCents: number } }>('/master/cupons');
  const [f, setF] = useState(emptyCoupon);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key); setMsg('');
    try { await fn(); toast(ok); reload(); return true; } catch (e) { setMsg(errMsg(e)); return false; } finally { setBusy(''); }
  };
  const create = async () => {
    const body = {
      code: f.code, partner: f.partner || null, type: f.type, value: f.type === 'PERCENT' ? f.percent : f.fixed ?? 0,
      validUntil: f.validUntil || null, maxUses: f.maxUses ? Number(f.maxUses) : null, firstPaymentOnly: f.firstPaymentOnly, active: true,
    };
    if (await run('new', () => post('/master/cupons', body), 'Cupom criado')) setF(emptyCoupon);
  };
  const price = data?.settings.priceCents ?? 0;
  const final = (c: { type: string; value: number }) => Math.max(0, price - (c.type === 'PERCENT' ? Math.round(price * c.value / 100) : c.value));
  return (
    <>
      <form className="card" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <h3 className="card-title">Novo cupom</h3>
        <div className="grid2">
          <Field label="Código"><input required value={f.code} maxLength={30} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/\s+/g, '') })} placeholder="EX.: INFLU10" /></Field>
          <Field label="Parceiro (opcional)"><input value={f.partner} maxLength={120} onChange={(e) => setF({ ...f, partner: e.target.value })} /></Field>
          <Field label="Tipo">
            <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value as 'PERCENT' | 'FIXED' })}><option value="PERCENT">Percentual (%)</option><option value="FIXED">Valor fixo (R$)</option></select>
          </Field>
          {f.type === 'PERCENT'
            ? <Field label="Desconto (%)"><input type="number" min={1} max={99} value={f.percent} onChange={(e) => setF({ ...f, percent: Number(e.target.value) })} /></Field>
            : <Field label="Desconto (R$)"><MoneyInput value={f.fixed} onChange={(v) => setF({ ...f, fixed: v })} /></Field>}
          <Field label="Válido até (opcional)"><input type="date" value={f.validUntil} onChange={(e) => setF({ ...f, validUntil: e.target.value })} /></Field>
          <Field label="Limite de usos (opcional)"><input type="number" min={1} value={f.maxUses} onChange={(e) => setF({ ...f, maxUses: e.target.value })} /></Field>
        </div>
        <label className="row gap switch-row"><input type="checkbox" checked={f.firstPaymentOnly} onChange={(e) => setF({ ...f, firstPaymentOnly: e.target.checked })} /> Só no primeiro pagamento</label>
        {price > 0 && <p className="small muted">Mensalidade de {formatBRL(price)} fica por {formatBRL(final({ type: f.type, value: f.type === 'PERCENT' ? f.percent : f.fixed ?? 0 }))} com este cupom (mínimo cobrável R$ 1,00).</p>}
        {msg && <div className="alert err" role="alert">{msg}</div>}
        <button className="btn primary" disabled={!!busy || !f.code}>{busy === 'new' ? 'Criando…' : 'Criar cupom'}</button>
      </form>
      <div className="card">
        <h3 className="card-title">Cupons ({data?.items.length ?? '…'})</h3>
        {error && <div className="alert err" role="alert">{error}</div>}
        <ul className="list master-list">
          {data?.items.map((c) => (
            <li key={c.id} className="master-row">
              <div className="row between"><strong>{c.code}</strong><span className={`badge st-${c.active && !c.expired ? 'ativa' : 'vencida'}`}>{c.expired ? 'Expirado' : c.active ? 'Ativo' : 'Inativo'}</span></div>
              <div className="small">{c.type === 'PERCENT' ? `${c.value}% de desconto` : `${formatBRL(c.value)} de desconto`} → {formatBRL(final(c))}{c.partner ? ` · ${c.partner}` : ''}</div>
              <div className="small muted">Usos: {c.uses}{c.maxUses ? ` de ${c.maxUses}` : ''} · descontado {formatBRL(c.discountTotalCents)}{c.validUntil ? ` · até ${dt(c.validUntil)}` : ''}{c.firstPaymentOnly ? ' · só 1º pagamento' : ''}</div>
              <div className="row gap wrap mt">
                <button className="btn tiny" disabled={!!busy} onClick={() => run(c.id, () => post(`/master/cupons/${c.id}/active`, { active: !c.active }), c.active ? 'Cupom desativado' : 'Cupom ativado')}>{c.active ? 'Desativar' : 'Ativar'}</button>
                {!c.used && <button className="btn tiny danger" disabled={!!busy} onClick={() => confirm(`Excluir o cupom ${c.code}?`) && run(c.id, () => del(`/master/cupons/${c.id}`), 'Cupom excluído')}>Excluir</button>}
              </div>
            </li>
          ))}
          {data && !data.items.length && <li className="empty">Nenhum cupom criado.</li>}
        </ul>
      </div>
    </>
  );
}

// ---------- Novidades ----------
interface Ann { id: string; title: string; body: string; linkUrl: string | null; linkLabel: string | null; audience: string; startsAtLocal: string; endsAtLocal: string; active: boolean; state: string; stats: { vistos: number; fechados: number } }
const emptyAnn = { id: '', title: '', body: '', linkUrl: '', linkLabel: '', audience: 'TODOS', startsAt: '', endsAt: '', active: true };
function Novidades() {
  const { data, error, reload } = useLoad<{ items: Ann[] }>('/master/novidades');
  const [f, setF] = useState(emptyAnn);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key); setMsg('');
    try { await fn(); toast(ok); reload(); return true; } catch (e) { setMsg(errMsg(e)); return false; } finally { setBusy(''); }
  };
  const save = async () => {
    const body = { title: f.title, body: f.body, linkUrl: f.linkUrl || null, linkLabel: f.linkLabel || null, audience: f.audience, startsAt: f.startsAt || null, endsAt: f.endsAt || null, active: f.active };
    if (await run('save', () => (f.id ? put(`/master/novidades/${f.id}`, body) : post('/master/novidades', body)), f.id ? 'Novidade atualizada' : 'Novidade publicada')) setF(emptyAnn);
  };
  const edit = (a: Ann) => setF({ id: a.id, title: a.title, body: a.body, linkUrl: a.linkUrl ?? '', linkLabel: a.linkLabel ?? '', audience: a.audience, startsAt: a.startsAtLocal, endsAt: a.endsAtLocal, active: a.active });
  return (
    <>
      <form className="card" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <h3 className="card-title">{f.id ? 'Editar novidade' : 'Nova novidade'}</h3>
        <p className="small muted">Aparece como pop-up para quem entrar no app, até a pessoa fechar.</p>
        <Field label="Título"><input required maxLength={120} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Texto"><textarea required maxLength={1500} rows={4} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        <div className="grid2">
          <Field label="Link (opcional)"><input value={f.linkUrl} maxLength={500} placeholder="https://…" onChange={(e) => setF({ ...f, linkUrl: e.target.value })} /></Field>
          <Field label="Texto do botão"><input value={f.linkLabel} maxLength={40} placeholder="Saiba mais" onChange={(e) => setF({ ...f, linkLabel: e.target.value })} /></Field>
          <Field label="Para quem"><select value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })}>{Object.entries(AUD_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <span />
          <Field label="Início (Brasília)" hint="vazio = agora"><input type="datetime-local" value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></Field>
          <Field label="Fim (Brasília)" hint="vazio = 30 dias"><input type="datetime-local" value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} /></Field>
        </div>
        {msg && <div className="alert err" role="alert">{msg}</div>}
        <div className="row gap">
          <button className="btn primary" disabled={!!busy}>{busy === 'save' ? 'Salvando…' : f.id ? 'Salvar' : 'Publicar'}</button>
          {f.id && <button type="button" className="btn ghost" onClick={() => setF(emptyAnn)}>Cancelar edição</button>}
        </div>
      </form>
      <div className="card">
        <h3 className="card-title">Publicadas ({data?.items.length ?? '…'})</h3>
        {error && <div className="alert err" role="alert">{error}</div>}
        <ul className="list master-list">
          {data?.items.map((a) => (
            <li key={a.id} className="master-row">
              <div className="row between"><strong>{a.title}</strong><span className={`badge st-${a.state === 'NO_AR' ? 'ativa' : a.state === 'AGENDADA' ? 'trial' : 'vencida'}`}>{STATE_LABEL[a.state] ?? a.state}</span></div>
              <div className="small clamp">{a.body}</div>
              <div className="small muted">{AUD_LABEL[a.audience]} · {a.startsAtLocal.replace('T', ' ')} até {a.endsAtLocal.replace('T', ' ')} · vistos {a.stats.vistos} · fechados {a.stats.fechados}</div>
              <div className="row gap wrap mt">
                <button className="btn tiny" disabled={!!busy} onClick={() => edit(a)}>Editar</button>
                <button className="btn tiny" disabled={!!busy} onClick={() => run(a.id, () => post(`/master/novidades/${a.id}/active`, { active: !a.active }), a.active ? 'Desativada' : 'Ativada')}>{a.active ? 'Desativar' : 'Ativar'}</button>
                <button className="btn tiny danger" disabled={!!busy} onClick={() => confirm('Excluir esta novidade?') && run(a.id, () => del(`/master/novidades/${a.id}`), 'Excluída')}>Excluir</button>
              </div>
            </li>
          ))}
          {data && !data.items.length && <li className="empty">Nenhuma novidade publicada.</li>}
        </ul>
      </div>
    </>
  );
}

// ---------- WhatsApp (2.5.0: QR Code / código de pareamento) ----------
interface WaView {
  status: 'NOT_CONNECTED' | 'CONNECTING' | 'QR_PENDING' | 'CONNECTED'; phone: string | null; phoneMasked: string | null; qr: string | null;
  pairing: { expiresAt: string; phone: string } | null; lastError: string | null; reconnecting: boolean; usable: boolean;
  settings: { useForAlerts: boolean; maxPerHour: number }; usage: { sentLastHour: number; maxPerHour: number; queued: number };
  pairingCode?: string; pairingExpiresAt?: string; optedInClients?: number;
  comprovantes?: { enabled: boolean; model: string | null };
}
const WA_STATUS: Record<WaView['status'], [string, string]> = {
  NOT_CONNECTED: ['Desconectado', 'vencida'], CONNECTING: ['Conectando…', 'trial'], QR_PENDING: ['Aguardando leitura', 'trial'], CONNECTED: ['Conectado', 'ativa'],
};
function WhatsApp() {
  const [v, setV] = useState<WaView | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [mode, setMode] = useState<'qr' | 'codigo'>('qr');
  const [pairPhone, setPairPhone] = useState('55');
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [testPhone, setTestPhone] = useState('55');
  const [testText, setTestText] = useState('');
  const [max, setMax] = useState(60);
  const load = () => get<WaView>('/master/whatsapp').then((d) => { setV(d); setError(''); }).catch((e) => setError(errMsg(e)));
  useEffect(() => { load(); }, []);
  useEffect(() => { if (v) setMax(v.settings.maxPerHour); }, [v?.settings.maxPerHour]);
  // Atualiza sozinho: a cada 2 s enquanto conecta ou mostra o QR (o QR muda a cada ~20 s); a cada 15 s no resto.
  const fast = !!v && (v.status === 'CONNECTING' || v.status === 'QR_PENDING');
  useEffect(() => { const t = setInterval(load, fast ? 2000 : 15000); return () => clearInterval(t); }, [fast]);
  useEffect(() => { if (v?.status === 'CONNECTED') setCode(null); }, [v?.status]);
  const run = async (key: string, fn: () => Promise<WaView>, ok?: string) => {
    setBusy(key); setError('');
    try { const d = await fn(); setV(d); if (ok) toast(ok); return d; } catch (e) { setError(errMsg(e)); return null; } finally { setBusy(''); }
  };
  if (!v) return <div className="card">{error ? <div className="alert err" role="alert">{error}</div> : <p className="muted">Carregando…</p>}</div>;
  const [label, cls] = WA_STATUS[v.status];
  const connected = v.status === 'CONNECTED';
  return (
    <>
      <div className="card">
        <div className="row between wrap gap">
          <h3 className="card-title">WhatsApp (QR Code)</h3>
          <span className={`badge st-${cls}`}>{v.reconnecting ? 'Reconectando…' : label}</span>
        </div>
        {connected && <p>Número conectado: <strong>{v.phone}</strong></p>}
        {!connected && v.reconnecting && v.phone && <p className="small">Sessão salva de <strong>{v.phoneMasked}</strong>: reconectando sozinho.</p>}
        {v.lastError && !connected && <div className="alert info small" role="status">{v.lastError}</div>}
        {error && <div className="alert err" role="alert">{error}</div>}

        {!connected && !v.reconnecting && <>
          <div className="segmented mt">
            <button type="button" className={mode === 'qr' ? 'on' : ''} onClick={() => setMode('qr')}>QR Code</button>
            <button type="button" className={mode === 'codigo' ? 'on' : ''} onClick={() => setMode('codigo')}>Código pelo número</button>
          </div>
          {mode === 'qr' && <div className="mt">
            {v.qr ? <div className="wa-qr">
              <img src={v.qr} alt="QR Code para conectar o WhatsApp" width={260} height={260} />
              <p className="small">No celular: WhatsApp → <strong>Aparelhos conectados</strong> → <strong>Conectar aparelho</strong> e aponte para o código. Ele se renova sozinho.</p>
            </div> : v.status === 'CONNECTING' || v.status === 'QR_PENDING' ? <p className="muted">Gerando o QR Code…</p> : null}
            <button className="btn primary" disabled={!!busy} onClick={() => run('qr', () => post('/master/whatsapp/conectar-qr'))}>{busy === 'qr' ? 'Abrindo…' : v.qr ? 'Gerar novo QR Code' : 'Conectar por QR Code'}</button>
          </div>}
          {mode === 'codigo' && <form className="mt" onSubmit={async (e) => {
            e.preventDefault();
            const d = await run('code', () => post('/master/whatsapp/conectar-codigo', { phone: pairPhone }));
            if (d?.pairingCode) setCode({ code: d.pairingCode, expiresAt: d.pairingExpiresAt! });
          }}>
            <Field label="Seu número do WhatsApp (com DDI)" hint="Ex.: 55 11 91234-5678"><input inputMode="tel" value={pairPhone} onChange={(e) => setPairPhone(e.target.value)} /></Field>
            <button className="btn primary" disabled={!!busy}>{busy === 'code' ? 'Gerando… (até 25 s)' : code ? 'Gerar outro código' : 'Conectar por código'}</button>
            {code && <div className="wa-code mt">
              <div className="wa-code-value">{code.code}</div>
              <p className="small">No celular: WhatsApp → <strong>Aparelhos conectados</strong> → <strong>Conectar aparelho</strong> → <strong>Conectar com número de telefone</strong> e digite o código. Vale até {new Date(code.expiresAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.</p>
            </div>}
          </form>}
        </>}

        {(connected || v.reconnecting || v.status === 'QR_PENDING') && <div className="row gap wrap mt">
          <button className="btn danger" disabled={!!busy} onClick={() => confirm('Desconectar o WhatsApp? O aparelho sai da lista do celular e será preciso ler o QR Code de novo.') && run('off', () => post('/master/whatsapp/desconectar'), 'WhatsApp desconectado')}>{busy === 'off' ? 'Desconectando…' : 'Desconectar'}</button>
        </div>}
        <p className="small muted mt">Conexão não oficial (como o WhatsApp Web), pelo seu número pessoal. As mensagens do Kofre aparecem nas suas conversas como enviadas por você. O WhatsApp pode desconectar o aparelho se o celular ficar muitos dias sem internet.</p>
      </div>

      <div className="card">
        <h3 className="card-title">Enviar mensagem de teste</h3>
        <form onSubmit={(e) => { e.preventDefault(); run('test', () => post('/master/whatsapp/teste', { phone: testPhone, text: testText || undefined }), 'Mensagem enviada'); }}>
          <div className="grid2">
            <Field label="Número (com DDI)"><input inputMode="tel" value={testPhone} onChange={(e) => setTestPhone(e.target.value)} /></Field>
            <Field label="Texto (opcional)"><input value={testText} maxLength={500} placeholder="Mensagem de teste do Minha Caixa Kofre…" onChange={(e) => setTestText(e.target.value)} /></Field>
          </div>
          <button className="btn" disabled={!!busy || !(connected || v.reconnecting)}>{busy === 'test' ? 'Enviando…' : 'Enviar mensagem de teste'}</button>
        </form>
      </div>

      <div className="card">
        <h3 className="card-title">Uso e proteção do número</h3>
        <label className="switch-row"><span>Usar WhatsApp para alertas e verificação</span>
          <input type="checkbox" checked={v.settings.useForAlerts} disabled={!!busy} onChange={(e) => run('cfg', () => put('/master/whatsapp/config', { useForAlerts: e.target.checked }), 'Salvo')} /></label>
        <p className="small muted">{v.usable ? 'Ativo: códigos de confirmação do celular e alertas (vencimentos, boleto novo, limite) saem por este WhatsApp.' : 'Inativo agora: códigos e alertas seguem por e-mail (ou não são enviados por WhatsApp).'}</p>
        <div className="row gap wrap">
          <Field label="Máximo de mensagens por hora"><input type="number" min={1} max={300} value={max} onChange={(e) => setMax(Number(e.target.value))} /></Field>
          <button className="btn small" disabled={!!busy || max === v.settings.maxPerHour} onClick={() => run('cfg', () => put('/master/whatsapp/config', { maxPerHour: max }), 'Salvo')}>Salvar</button>
        </div>
        <p className="small">Clientes com permissão para receber no WhatsApp: <strong>{v.optedInClients ?? 0}</strong></p>
        <p className="small">Leitura de comprovantes: {v.comprovantes?.enabled ? <strong>ativada ({v.comprovantes.model})</strong> : <strong>desativada (falta chave da IA)</strong>}</p>
        <p className="small muted">Na última hora: {v.usage.sentLastHour} de {v.usage.maxPerHour} mensagens{v.usage.queued ? ` · ${v.usage.queued} na fila` : ''}. Espera aleatória de 3 a 8 s entre mensagens; só recebe quem confirmou o celular e aceitou os avisos; toda mensagem termina com “Responda SAIR para não receber mais”.</p>
      </div>
    </>
  );
}

// ---------- Atividade ----------
interface AuditItem { id: string; action: string; label: string; meta: Record<string, unknown>; at: string; actor?: { id: string; name: string } | null; target?: { id: string; name: string } | null }
function describeMeta(a: AuditItem): string {
  const m = a.meta || {};
  const parts: string[] = [];
  if (typeof m.days === 'number') parts.push(`${m.days} dia(s)`);
  if (typeof m.amountCents === 'number') parts.push(formatBRL(m.amountCents));
  if (m.coupon) parts.push(`cupom ${m.coupon}`);
  if (m.code) parts.push(String(m.code));
  if (m.title) parts.push(`“${m.title}”`);
  if (typeof m.validUntil === 'string') parts.push(`vence ${dt(m.validUntil)}`);
  if (m.after && typeof m.after === 'object') { const s = m.after as { priceCents?: number; trialDays?: number }; parts.push(`${formatBRL(s.priceCents ?? 0)} · ${s.trialDays} dia(s) de teste`); }
  if (typeof m.total === 'number') parts.push(`${m.total} cliente(s)`);
  return parts.join(' · ');
}
function AuditList({ items, open }: { items: AuditItem[]; open?: (id: string) => void }) {
  if (!items.length) return <p className="empty small">Nada registrado ainda.</p>;
  return (
    <ul className="list compact">
      {items.map((a) => (
        <li key={a.id} className="small audit-row">
          <span className="muted">{dt(a.at)}</span> · <strong>{a.label}</strong>
          {a.target && <> · {open ? <button className="link small" onClick={() => open(a.target!.id)}>{a.target.name}</button> : a.target.name}</>}
          {describeMeta(a) && <span className="muted"> · {describeMeta(a)}</span>}
          {a.actor && a.action.startsWith('master.') && <span className="muted"> · por {a.actor.name}</span>}
        </li>
      ))}
    </ul>
  );
}
function Atividade({ open }: { open: (id: string) => void }) {
  const [tipo, setTipo] = useState('');
  const [page, setPage] = useState(1);
  const { data, error } = useLoad<{ items: AuditItem[]; total: number; page: number; pages: number }>(`/master/atividade?page=${page}${tipo ? `&tipo=${tipo}` : ''}`);
  const seg = (k: string, l: ReactNode) => <button type="button" className={tipo === k ? 'on' : ''} onClick={() => { setTipo(k); setPage(1); }}>{l}</button>;
  return (
    <div className="card">
      <h3 className="card-title">Atividade e auditoria ({data?.total ?? '…'})</h3>
      <div className="segmented">{seg('', 'Tudo')}{seg('master', 'Ações do Master')}{seg('sistema', 'Eventos')}</div>
      {error && <div className="alert err" role="alert">{error}</div>}
      {data && <AuditList items={data.items} open={open} />}
      {data && <Pager page={data.page} pages={data.pages} onPage={setPage} />}
    </div>
  );
}

// ---------- Config ----------
function Config() {
  const { data, error, reload } = useLoad<{ priceCents: number; trialDays: number }>('/master/config');
  const [price, setPrice] = useState<number | null>(null);
  const [trial, setTrial] = useState(2);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => { if (data) { setPrice(data.priceCents); setTrial(data.trialDays); } }, [data]);
  const save = async () => {
    setBusy(true); setMsg('');
    try { await put('/master/config', { priceCents: price, trialDays: trial }); toast('Configurações salvas'); reload(); } catch (e) { setMsg(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <div className="card">
      <h3 className="card-title">Preço e teste grátis</h3>
      {(error || msg) && <div className="alert err" role="alert">{error || msg}</div>}
      <div className="grid2">
        <Field label="Mensalidade"><MoneyInput value={price} onChange={setPrice} /></Field>
        <Field label="Dias de teste"><input type="number" min={0} max={365} value={trial} onChange={(e) => setTrial(Math.max(0, Number(e.target.value)))} /></Field>
      </div>
      <button className="btn primary" disabled={busy || !price} onClick={save}>Salvar</button>
      <p className="small muted">Novo preço vale para os próximos pagamentos; dias de teste valem para novos cadastros.</p>
    </div>
  );
}
