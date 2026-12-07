import { useEffect, useState, type ReactNode } from 'react';
import { Routes, Route, Navigate, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './auth';
import { get } from './api';
import { Loading, useApi } from './ui';
import { MODULOS, acaoDaRota, gruposComunsVisiveis, moduloDaRota, modulosVisiveis, rotaAtiva, secaoDaRota, type Modulo, type ModuloId, type NavItem } from './modulos';
import { AcaoDoTopo, MenuConta, ModuloTitulo } from './Topo';
import { Login, Register, RegisterRotas, AcceptInvite, NoOrg, Forgot, Reset, Verify, Completar } from './pages/Auth';
import { InstallButton } from './pwa';
import Dashboard from './pages/Dashboard';
import Inbox from './pages/Inbox';
import Kanban from './pages/Kanban';
import Agenda from './pages/Agenda';
import Contacts from './pages/Contacts';
import Flows from './pages/Flows';
import FlowEditor from './pages/FlowEditor';
import Ai from './pages/Ai';
import VozVendedor from './pages/VozVendedor';
import Products from './pages/Products';
import Channels from './pages/Channels';
import Integrations from './pages/Integrations';
import Reports from './pages/Reports';
import Team from './pages/Team';
import RelatoriosErp from './erp/relatorios/Relatorios';
import Plan from './pages/Plan';
import Audit from './pages/Audit';
import Profile from './pages/Profile';
import Guide from './pages/Guide';
import Master from './pages/Master';
import MasterLayout from './pages/MasterLayout';
import ErpPainel from './erp/crm/Painel';
import ErpFunil from './erp/crm/Funil';
import ErpClientes from './erp/crm/Clientes';
import ErpCliente360 from './erp/crm/Cliente360';
import ErpProdutos from './erp/produtos/Produtos';
import ErpEstoque from './erp/estoque/Estoque';
import ErpRastreio from './erp/estoque/Rastreio';
import ErpPedidos from './erp/vendas/Pedidos';
import ErpRelatorioCaixa from './erp/vendas/Caixa';
import ErpPedido from './erp/vendas/Pedido';
import ErpLocalizar from './erp/vendas/Localizar';
import ErpLerCodigo from './erp/leitura/LerCodigo';

/** Endereços antigos/sinônimos e os da v1.37 que não existem no layout antigo (ROTAS_ANTIGAS), mantendo ?q= etc. */
function RedirecionaErp() {
  const loc = useLocation();
  return <Navigate to={`${ROTAS_ANTIGAS[loc.pathname.replace(/\/$/, '')] ?? '/erp'}${loc.search}`} replace />;
}
import { InicioErp as ErpResumo } from './erp/inicio/Resumos';
import ErpCompras from './erp/compras/Compras';
import ErpProducao from './erp/producao/Producao';
import ErpFinanceiro from './erp/financeiro/Financeiro';
import ErpFiscal from './erp/fiscal/Fiscal';
import ErpMaquininhas from './erp/vendas/Maquininhas';
import ErpBi from './erp/bi/Bi';
import Sdr from './pages/Sdr';
import ErpAlertas from './erp/alertas/Alertas';
import ErpDocumentosImpressos from './erp/documentos/DocumentosImpressos';
import ErpDocumentosEmpresa from './erp/empresa/DocumentosEmpresa';
import PersonalizarMenu from './pages/PersonalizarMenu';
import RotasPainel from './rotas/Painel';
import RotasLista from './rotas/Rotas';
import RotaDetalhe from './rotas/Rota';
import RotasVeiculos from './rotas/Veiculos';
import RotasMotoristas from './rotas/Motoristas';
import RotasLocais from './rotas/Locais';
import RotasAssinatura from './rotas/Assinatura';
import RotasGate from './rotas/RotasGate';
import { ErpAbas, ROTAS_ANTIGAS } from './erp/ErpNav';
import ErpGate from './erp/ErpGate';
import Tutorials from './Tutorials';
import Suporte from './suporte/Suporte';
import SubscriptionGate from './SubscriptionGate';
import Announcements from './Announcements';
import WaDownBanner from './WaDownBanner';
import NovidadeBanner from './NovidadeBanner';
import { STATUS_LABEL, fmtDay } from './billing';
import { Versoes, VersaoRodape } from './Versao';

/** Menu lateral (☰ no celular): só os itens do módulo em uso, depois Gestão e Conta, e "Trocar módulo". */
function SideNav({ atual, modulos }: { atual: Modulo; modulos: Modulo[] }) {
  const { me, can, hasModule } = useAuth();
  const loc = useLocation();
  const grupos = gruposComunsVisiveis({ can, hasModule, superAdmin: !!me?.isSuperAdmin });
  const grupoAtual = grupos.find((g) => g.items.some((i) => rotaAtiva(i.to, i.end, loc.pathname)))?.id;
  const [abertos, setAbertos] = useState<string[]>(() => { try { const v = JSON.parse(localStorage.getItem('nav-abertos-comuns') ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; } });
  useEffect(() => { if (grupoAtual && !abertos.includes(grupoAtual)) setAbertos((a) => [...a, grupoAtual]); }, [grupoAtual]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { localStorage.setItem('nav-abertos-comuns', JSON.stringify(abertos)); }, [abertos]);
  const alternar = (id: string) => setAbertos((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));
  const link = (n: NavItem) => (
    <div key={n.to}>
      {n.sub && <div className="sep">{n.sub}</div>}
      {n.href
        ? <a href={n.href}><span aria-hidden>{n.icon}</span>{n.label}</a>
        : <NavLink to={n.to} end={n.end || n.to === '/'} className={({ isActive }) => [isActive ? 'active' : '', n.pai ? 'nav-sub' : ''].filter(Boolean).join(' ')}>{n.icon && <span aria-hidden>{n.icon}</span>}{n.label}</NavLink>}
    </div>
  );
  const outros = modulos.filter((m) => m.id !== atual.id);
  return (
    <nav className="nav" aria-label={`Menu do ${atual.label}`}>
      <div className="nav-group current">
        <div className="nav-items nav-modulo">{atual.items.map(link)}</div>
      </div>
      {grupos.map((g) => {
        const aberto = abertos.includes(g.id);
        return (
          <div key={g.id} className={`nav-group ${g.id === grupoAtual ? 'current' : ''}`}>
            <button type="button" className="nav-cat" aria-expanded={aberto} onClick={(e) => { e.stopPropagation(); alternar(g.id); }}>
              <span aria-hidden>{g.icon}</span><span style={{ flex: 1 }}>{g.label}</span><span aria-hidden className="nav-caret">{aberto ? '▾' : '▸'}</span>
            </button>
            {aberto && <div className="nav-items">{g.items.map(link)}</div>}
          </div>
        );
      })}
      {outros.length > 0 && (
        <div className="nav-group nav-trocar">
          <div className="sep">Trocar módulo</div>
          {outros.map((m) => (m.href
            ? <a key={m.id} href={m.href}><span aria-hidden>{m.icon}</span><span>{m.label}</span></a>
            : <NavLink key={m.id} to={m.home} end={m.home === '/'}><span aria-hidden>{m.icon}</span><span>{m.label}</span></NavLink>))}
        </div>
      )}
    </nav>
  );
}

/** Aviso quando o MCKBOT está vencido/bloqueado ou a API respondeu 402. */
function SubscriptionBanner() {
  const { me, refresh } = useAuth();
  const loc = useLocation();
  const [apiMsg, setApiMsg] = useState<string | null>(null);
  useEffect(() => {
    const h = (e: Event) => { setApiMsg((e as CustomEvent).detail ?? 'Sua assinatura está inativa.'); refresh(); };
    window.addEventListener('mck:payment-required', h);
    return () => window.removeEventListener('mck:payment-required', h);
  }, []);
  // v1.62.0: no MCK ROTAS (produto próprio) vale o aviso do MCK ROTAS, não o do MCKBOT.
  if (loc.pathname.startsWith('/plano') || loc.pathname.startsWith('/master') || loc.pathname === '/rotas' || loc.pathname.startsWith('/rotas/')) return null;
  const sub = me?.subscriptions?.find((s) => s.product === 'MCKBOT');
  const inactive = sub && !sub.active;
  if (!inactive && !apiMsg) return null;
  const text = inactive
    ? sub!.status === 'BLOQUEADA'
      ? <>Sua assinatura do <strong>MCKBOT</strong> está <strong>bloqueada</strong>. Os robôs e fluxos ficam parados até a regularização.</>
      : <>Sua assinatura do <strong>MCKBOT</strong> está <strong>{STATUS_LABEL[sub!.status].toLowerCase()}</strong> desde {fmtDay(sub!.validUntil)}. Renove para continuar usando os robôs e fluxos.</>
    : <>{apiMsg}</>;
  return (
    <div className="alert err row between" role="alert" style={{ margin: '12px 24px 0', borderRadius: 10 }}>
      <span>{text}</span>
      <NavLink to="/plano" className="btn sm primary" style={{ color: '#fff', textDecoration: 'none' }}>{sub?.status === 'BLOQUEADA' ? 'Ver assinatura' : 'Renovar agora'}</NavLink>
    </div>
  );
}

/** O Mercado Pago devolve para "/?billing=…&payment_id=…": leva para a tela de Assinatura. */
function BillingReturnRedirect() {
  const loc = useLocation();
  const nav = useNavigate();
  useEffect(() => {
    const q = new URLSearchParams(loc.search);
    if (loc.pathname !== '/plano' && (q.has('billing') || q.has('payment_id') || q.has('collection_id'))) nav(`/plano${loc.search}`, { replace: true });
  }, [loc.pathname, loc.search]);
  return null;
}

/** Pop-up em qualquer página: conversas "Aguardando atendente" (consulta a cada 15 s; cada uma aparece só uma vez). */
function WaitingAlerts() {
  const { me } = useAuth();
  const nav = useNavigate();
  const [items, setItems] = useState<{ id: string; name: string; via: string | null }[]>([]);
  useEffect(() => {
    if (!me?.org?.id) return;
    const key = `mckbot:aguardando:${me.org.id}`;
    let stop = false;
    const seen = (): string[] => { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; } };
    const check = async () => {
      try {
        const r = await get<{ items: { id: string; waitingSince: string; contact: { name: string | null; phone: string } | null; channel: { via: string } | null }[] }>('/conversations/waiting');
        if (stop) return;
        const s = seen();
        const fresh = r.items.filter((i) => !s.includes(`${i.id}:${i.waitingSince}`));
        if (!fresh.length) return;
        localStorage.setItem(key, JSON.stringify([...s, ...fresh.map((i) => `${i.id}:${i.waitingSince}`)].slice(-200)));
        setItems((cur) => [...cur.filter((c) => !fresh.some((f) => f.id === c.id)), ...fresh.map((i) => ({ id: i.id, name: i.contact?.name || i.contact?.phone || 'Contato', via: i.channel?.via ?? null }))]);
      } catch { /* silencioso: tenta de novo no próximo ciclo */ }
    };
    check();
    const t = setInterval(check, 15_000);
    return () => { stop = true; clearInterval(t); };
  }, [me?.org?.id]);
  if (!items.length) return null;
  const close = (id: string) => setItems((cur) => cur.filter((c) => c.id !== id));
  return (
    <div className="toast-wrap" role="alert" style={{ top: 16, bottom: 'auto', zIndex: 110 }}>
      {items.slice(-3).map((i) => (
        <div key={i.id} className="toast" style={{ background: '#9a3412', display: 'grid', gap: 8 }}>
          <div><strong>Aguardando atendente</strong><br />{i.name} está esperando um atendente.{i.via && <><br /><span className="small">📲 Via: {i.via}</span></>}</div>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn sm primary" onClick={() => { close(i.id); nav(`/inbox/${i.id}`); }}>Abrir conversa</button>
            <button className="btn sm" onClick={() => close(i.id)}>Fechar</button>
          </div>
        </div>
      ))}
    </div>
  );
}


/** Tela de carregamento amigável enquanto o app abre (no Render grátis, o 1º acesso do dia pode levar ~1 min). */
function AppSplash() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 5000); return () => clearTimeout(t); }, []);
  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, textAlign: 'center' }}>
      <div style={{ maxWidth: 420 }} role="status" aria-live="polite">
        <img src="/logo-192.png" width={64} height={64} alt="" style={{ borderRadius: 14, display: 'block', margin: '0 auto 16px' }} />
        <Loading text="Abrindo o MCKBOT…" />
        {slow && <p className="small muted" style={{ marginTop: 12 }}>Está demorando um pouco mais que o normal. Na primeira vez do dia pode levar até 1 minuto. Não feche esta página.</p>}
      </div>
    </div>
  );
}

const MODULO_KEY = 'mck:modulo';

function Shell({ children }: { children: ReactNode }) {
  const { me, logout, can, hasModule } = useAuth();
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const loc = useLocation();
  const channels = useApi<any[]>('/channels', [me?.org?.id]);
  const connected = channels.data?.some((c) => c.status === 'CONNECTED');
  const acesso = { can, hasModule, superAdmin: !!me?.isSuperAdmin, layout: me?.org?.layoutMenu, role: me?.role };
  const modulos = modulosVisiveis(acesso);
  // Páginas comuns (Plano, Perfil…) mantêm no topo o último módulo usado.
  const [ultimo, setUltimo] = useState<ModuloId | null>(() => { try { return localStorage.getItem(MODULO_KEY) as ModuloId | null; } catch { return null; } });
  const rota = moduloDaRota(loc.pathname, ultimo);
  useEffect(() => { if (!rota.comum && rota.id !== ultimo) { setUltimo(rota.id); try { localStorage.setItem(MODULO_KEY, rota.id); } catch { /* sem localStorage */ } } }, [rota.id, rota.comum]); // eslint-disable-line react-hooks/exhaustive-deps
  const atual = modulos.find((m) => m.id === rota.id) ?? { ...MODULOS.find((m) => m.id === rota.id)!, items: [] };
  const secao = secaoDaRota(loc.pathname);
  const naErp = loc.pathname === '/erp' || loc.pathname.startsWith('/erp/');
  // v1.62.0: MCK ROTAS é produto próprio (assinatura por veículo): aviso próprio (RotasGate), sem as abas do ERP.
  const naRotas = loc.pathname === '/rotas' || loc.pathname.startsWith('/rotas/');
  useEffect(() => { setOpen(false); }, [loc.pathname]);
  return (
    <div className="app">
      <aside className={`sidebar ${open ? 'open' : ''}`} onClick={() => setOpen(false)}>
        <div className="brand"><img src="/logo.svg" alt="" /> {atual.label}</div>
        <SideNav atual={atual} modulos={modulos} />
        <div className="side-foot" onClick={(e) => e.stopPropagation()}>
          <InstallButton appName="MCKBOT" />
          <button className="btn sm" data-sub-exempt onClick={async () => { await logout(); nav('/login'); }}>Sair</button>
          <VersaoRodape />
        </div>
      </aside>
      {open && <div className="side-veu" aria-hidden onClick={() => setOpen(false)} />}
      <div className="main">
        <header className="topbar">
          <button className="btn sm menu-btn" data-sub-exempt onClick={() => setOpen(true)} aria-label="Abrir menu" aria-expanded={open}>☰</button>
          <ModuloTitulo atual={atual} secao={secao} modulos={modulos} />
          <div className="topo-dir">
            <AcaoDoTopo acao={acaoDaRota(loc.pathname, acesso)} />
            <MenuConta />
          </div>
        </header>
        {channels.data && !connected && !loc.pathname.startsWith('/canais') && !naErp && !naRotas && (
          <div className="alert warn" style={{ margin: '12px 24px 0', borderRadius: 10 }}>
            WhatsApp <strong>não conectado</strong>: nenhuma mensagem será enviada até você conectar um número em Canais. <NavLink to="/canais">Conectar WhatsApp →</NavLink>
          </div>
        )}
        <WaDownBanner reconnectHref="/canais" hideOnPath={loc.pathname.startsWith('/canais')} />
        <SubscriptionBanner />
        <BillingReturnRedirect />
        <WaitingAlerts />
        <SubscriptionGate app="mckbot" />
        <Announcements app="mckbot" />
        <NovidadeBanner />
        <main className="content">{naErp ? <ErpGate><ErpAbas />{children}</ErpGate> : naRotas ? <RotasGate>{children}</RotasGate> : children}</main>
      </div>
    </div>
  );
}

export default function App() {
  const { me, loading } = useAuth();
  if (loading) return <AppSplash />;
  if (!me) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/entrar" element={<Login />} />
        <Route path="/cadastro" element={<Register />} />
        {/* v1.62.0: MCK ROTAS (produto próprio): cadastro e entrada com a marca dele; depois de entrar cai em /rotas. */}
        <Route path="/rotas/cadastro" element={<RegisterRotas />} />
        <Route path="/rotas/login" element={<Login rotas />} />
        <Route path="/rotas/entrar" element={<Login rotas />} />
        <Route path="/rotas/*" element={<Navigate to="/rotas/login" replace />} />
        <Route path="/esqueci-senha" element={<Forgot />} />
        <Route path="/redefinir-senha" element={<Reset />} />
        <Route path="/verificar-email" element={<Verify />} />
        <Route path="/convite/:token" element={<AcceptInvite />} />
        <Route path="/versoes" element={<Versoes standalone />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }
  if (me.cadastroPendente) return <Completar />;
  if (!me.org) {
    return (
      <Routes>
        <Route path="/convite/:token" element={<AcceptInvite />} />
        <Route path="/redefinir-senha" element={<Reset />} />
        <Route path="/verificar-email" element={<Verify />} />
        <Route path="/versoes" element={<Versoes standalone />} />
        <Route path="*" element={<NoOrg />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route path="/convite/:token" element={<AcceptInvite />} />
      <Route path="/redefinir-senha" element={<Reset />} />
      <Route path="/verificar-email" element={<Verify />} />
      <Route path="/esqueci-senha" element={<Navigate to="/perfil" replace />} />
      <Route path="/login" element={<Navigate to="/" replace />} />
      <Route path="/entrar" element={<Navigate to="/" replace />} />
      <Route path="/cadastro" element={<Navigate to="/" replace />} />
      <Route path="/rotas/cadastro" element={<Navigate to="/rotas" replace />} />
      <Route path="/rotas/login" element={<Navigate to="/rotas" replace />} />
      <Route path="/rotas/entrar" element={<Navigate to="/rotas" replace />} />
      {/* v1.62.0: Painel Master central, fora dos apps (layout próprio, só superadmin). */}
      <Route path="/master" element={<MasterLayout><Master /></MasterLayout>} />
      <Route path="/master/clientes/:orgId" element={<MasterLayout><Master /></MasterLayout>} />
      <Route path="*" element={
        <Shell>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/inbox" element={<Inbox />} />
            <Route path="/inbox/:id" element={<Inbox />} />
            <Route path="/kanban" element={<Kanban />} />
            <Route path="/agenda" element={<Agenda />} />
            <Route path="/contatos" element={<Contacts />} />
            <Route path="/fluxos" element={<Flows />} />
            <Route path="/fluxos/:id" element={<FlowEditor />} />
            <Route path="/ia" element={<Ai />} />
            <Route path="/ia/voz" element={<VozVendedor />} />
            <Route path="/produtos" element={<Products />} />
            <Route path="/canais" element={<Channels />} />
            <Route path="/integracoes" element={<Integrations />} />
            <Route path="/sdr" element={<Sdr />} />
            {/* MCK ERP v1.50.0: layout de abas das primeiras versões (v1.36.0). Os endereços da v1.37 (subcategorias)
                continuam e abrem a aba interna certa; os que eram só tela-resumo redirecionam (ROTAS_ANTIGAS). */}
            <Route path="/erp" element={<ErpPainel />} />
            <Route path="/erp/resumo" element={<ErpResumo />} />
            <Route path="/erp/funil" element={<ErpFunil />} />
            <Route path="/erp/clientes" element={<ErpClientes key="c" />} />
            <Route path="/erp/clientes/:id" element={<ErpCliente360 />} />
            <Route path="/erp/fornecedores" element={<ErpClientes key="f" papel="fornecedor" />} />
            <Route path="/erp/fornecedores/:id" element={<ErpCliente360 />} />
            <Route path="/erp/alertas" element={<ErpAlertas />} />
            <Route path="/erp/documentos-impressos" element={<ErpDocumentosImpressos />} />
            <Route path="/erp/documentos-empresa" element={<ErpDocumentosEmpresa />} />
            <Route path="/erp/produtos" element={<ErpProdutos />} />
            <Route path="/erp/estoque" element={<ErpEstoque key="saldos" />} />
            <Route path="/erp/estoque/saldos" element={<ErpEstoque key="saldos2" aba="saldos" />} />
            <Route path="/erp/estoque/lotes" element={<ErpEstoque key="lotes" aba="lotes" />} />
            <Route path="/erp/estoque/entrada-xml" element={<ErpEstoque key="xml" aba="xml" />} />
            <Route path="/erp/estoque/etiquetas" element={<ErpEstoque key="etiquetas" aba="etiquetas" />} />
            <Route path="/erp/estoque/inventario" element={<ErpEstoque key="inventarios" aba="inventarios" />} />
            <Route path="/erp/estoque/movimentacoes" element={<ErpEstoque key="movimentos" aba="movimentos" />} />
            <Route path="/erp/estoque/depositos" element={<ErpEstoque key="depositos" aba="depositos" />} />
            <Route path="/erp/rastreio" element={<ErpRastreio />} />
            <Route path="/erp/pedidos" element={<ErpPedidos key="pedidos" />} />
            <Route path="/erp/balcao" element={<ErpPedidos key="balcao" balcao />} />
            <Route path="/erp/pedidos/localizar" element={<ErpLocalizar />} />
            <Route path="/erp/pedidos/:id" element={<ErpPedido />} />
            <Route path="/erp/balcao/ler" element={<ErpLerCodigo />} />
            <Route path="/erp/caixa/:id" element={<ErpRelatorioCaixa />} />
            <Route path="/erp/compras" element={<ErpCompras key="oqc" />} />
            <Route path="/erp/compras/o-que-comprar" element={<ErpCompras key="oqc2" aba="oqc" />} />
            <Route path="/erp/compras/ordens" element={<ErpCompras key="ped" aba="ped" />} />
            <Route path="/erp/compras/solicitacoes" element={<ErpCompras key="sol" aba="sol" />} />
            <Route path="/erp/compras/cotacoes" element={<ErpCompras key="cot" aba="cot" />} />
            <Route path="/erp/compras/avisos" element={<ErpCompras key="avisos" aba="avisos" />} />
            <Route path="/erp/compras/configuracoes" element={<ErpCompras key="config" aba="config" />} />
            <Route path="/erp/producao" element={<ErpProducao key="ops" />} />
            <Route path="/erp/producao/ordens" element={<ErpProducao key="ops2" aba="ops" />} />
            <Route path="/erp/producao/estruturas" element={<ErpProducao key="estr" aba="estr" />} />
            <Route path="/erp/producao/mrp" element={<ErpProducao key="mrp" aba="mrp" />} />
            <Route path="/erp/financeiro" element={<ErpFinanceiro key="painel" />} />
            <Route path="/erp/financeiro/fluxo" element={<ErpFinanceiro key="painel2" aba="painel" />} />
            <Route path="/erp/financeiro/receber" element={<ErpFinanceiro key="RECEBER" aba="RECEBER" />} />
            <Route path="/erp/financeiro/pagar" element={<ErpFinanceiro key="PAGAR" aba="PAGAR" />} />
            <Route path="/erp/financeiro/contas" element={<ErpFinanceiro key="contas" aba="contas" />} />
            <Route path="/erp/financeiro/dre" element={<ErpFinanceiro key="dre" aba="dre" />} />
            <Route path="/erp/fiscal" element={<ErpFiscal key="nfe" />} />
            <Route path="/erp/fiscal/notas" element={<ErpFiscal key="nfe2" aba="nfe" />} />
            <Route path="/erp/fiscal/emitente" element={<ErpFiscal key="cfg" aba="cfg" />} />
            <Route path="/erp/fiscal/regras" element={<ErpFiscal key="regras" aba="regras" />} />
            <Route path="/erp/maquininhas" element={<ErpMaquininhas />} />
            <Route path="/erp/bi" element={<ErpBi />} />
            <Route path="/erp/funcionarios" element={<Team erp />} />
            <Route path="/erp/relatorios" element={<RelatoriosErp />} />
            {Object.keys(ROTAS_ANTIGAS).map((de) => <Route key={de} path={de} element={<RedirecionaErp />} />)}
            <Route path="/erp/*" element={<Navigate to="/erp" replace />} />
            <Route path="/rotas" element={<RotasPainel />} />
            <Route path="/rotas/rotas" element={<RotasLista key="todas" />} />
            <Route path="/rotas/minhas" element={<RotasLista key="minhas" />} />
            <Route path="/rotas/rotas/:id" element={<RotaDetalhe />} />
            <Route path="/rotas/veiculos" element={<RotasVeiculos />} />
            <Route path="/rotas/motoristas" element={<RotasMotoristas />} />
            <Route path="/rotas/locais" element={<RotasLocais />} />
            <Route path="/rotas/assinatura" element={<RotasAssinatura />} />
            <Route path="/rotas/*" element={<Navigate to="/rotas" replace />} />
            <Route path="/relatorios" element={<Reports />} />
            <Route path="/equipe" element={<Team />} />
            <Route path="/plano" element={<Plan />} />
            <Route path="/assinatura" element={<Navigate to="/plano" replace />} />
            <Route path="/auditoria" element={<Audit />} />
            <Route path="/perfil" element={<Profile />} />
            <Route path="/suporte" element={<Suporte />} />
            <Route path="/suporte/:id" element={<Suporte />} />
            <Route path="/personalizar-menu" element={<PersonalizarMenu />} />
            <Route path="/boas-praticas" element={<Guide />} />
            <Route path="/versoes" element={<Versoes />} />
            <Route path="/tutoriais" element={<Tutorials app="mckbot" appName="MCKBOT" planPath="/plano" />} />
            <Route path="*" element={<div className="empty"><div className="t">Página não encontrada</div><NavLink to="/">Voltar para a visão geral</NavLink></div>} />
          </Routes>
        </Shell>
      } />
    </Routes>
  );
}
