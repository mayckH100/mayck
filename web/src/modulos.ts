/**
 * Módulos do app (MCK ERP, MCK ROTAS, MCKBOT, MCK Mensagens) e o que o topo e o menu mostram em cada rota.
 * v1.62.0: o Painel Master saiu do seletor de módulos: é um painel central próprio em /master (layout próprio, só
 * superadmin), com link discreto no Perfil.
 * Pedido do dono (08/11): "a interface superior deve ser o módulo que está sendo usado, vamos deixar mais limpo o layout".
 * Lógica pura (sem React) para poder ser testada em tests/unit/modulos.test.ts.
 */
import type { Role } from './auth';
import { ERP_ITENS } from './erp/ErpNav';
import { grupoDoPapel, ocultoPara, type LayoutMenu } from '../../server/lib/layoutMenu';

export type NavItem = { to: string; label: string; icon?: string; roles?: Role[]; superAdmin?: boolean; module?: string; sub?: string; href?: string; end?: boolean; /** v1.35.0: subitem (aparece recuado abaixo do item pai). */ pai?: string };
export type ModuloId = 'erp' | 'rotas' | 'bot' | 'msg';
const IDS: ModuloId[] = ['erp', 'rotas', 'bot', 'msg'];
/** Último módulo guardado no navegador (versões antigas podiam guardar 'master'): só vale se ainda existir. */
export const moduloValido = (v: unknown): ModuloId | null => (IDS.includes(v as ModuloId) ? (v as ModuloId) : null);
export interface Modulo { id: ModuloId; label: string; icon: string; home: string; href?: string; items: NavItem[] }
export interface Grupo { id: string; label: string; icon: string; items: NavItem[] }

const GESTOR: Role[] = ['OWNER', 'ADMIN'];
/** v1.62.0: itens do menu do MCK ROTAS. */
export const ROTAS_ITENS: NavItem[] = [
  { to: '/rotas', label: 'Painel', icon: '◧', end: true, module: 'rotas', roles: GESTOR },
  { to: '/rotas/rotas', label: 'Rotas', icon: '⛟', module: 'rotas', roles: GESTOR },
  { to: '/rotas/minhas', label: 'Minhas rotas', icon: '⛟', module: 'rotas', roles: ['AGENT'] },
  { to: '/rotas/veiculos', label: 'Veículos', icon: '▣', module: 'rotas', roles: GESTOR },
  { to: '/rotas/motoristas', label: 'Motoristas', icon: '☺', module: 'rotas', roles: GESTOR },
  { to: '/rotas/locais', label: 'Locais', icon: '⌖', module: 'rotas', roles: GESTOR },
  // v1.62.0: MCK ROTAS é produto próprio (por veículo ativo).
  { to: '/rotas/assinatura', label: 'Assinatura', icon: '◈', module: 'rotas', roles: GESTOR },
];

/** Os produtos, na ordem do menu. MCK Mensagens é outro app (/mensagem/): aqui é só o atalho. */
export const MODULOS: Modulo[] = [
  { id: 'erp', label: 'MCK ERP', icon: '◆', home: '/erp', items: [
    ...ERP_ITENS.map((i) => ({ module: 'erp_crm', ...i })),
    { to: '/erp/relatorios', label: 'Relatórios', module: 'erp_relatorios' },
    { to: '/erp/funcionarios', label: 'Funcionários', module: 'equipe', roles: ['OWNER', 'ADMIN'] },
  ] },
  // v1.62.0: MCK ROTAS (frota, motoristas, locais, rotas). Cadastros só para proprietário/administrador;
  // o funcionário (motorista) vê só "Minhas rotas".
  { id: 'rotas', label: 'MCK ROTAS', icon: '⛟', home: '/rotas', items: ROTAS_ITENS },
  { id: 'bot', label: 'MCKBOT', icon: '✉', home: '/', items: [
    { to: '/', label: 'Visão geral', icon: '◧', end: true },
    { to: '/inbox', module: 'inbox', label: 'Inbox', icon: '✉', sub: 'Atendimento' },
    { to: '/kanban', module: 'kanban', label: 'Kanban', icon: '▦' },
    { to: '/sdr', module: 'sdr', label: 'SDR com IA', icon: '🎯' },
    { to: '/agenda', module: 'agenda', label: 'Agenda', icon: '📅' },
    { to: '/contatos', module: 'contatos', label: 'Contatos', icon: '☺' },
    { to: '/fluxos', module: 'fluxos', label: 'Fluxos', icon: '⇄', sub: 'Automação' },
    { to: '/ia', module: 'ia', label: 'Inteligência artificial', icon: '✦' },
    { to: '/produtos', module: 'ia', label: 'Produtos', icon: '▣' },
    { to: '/canais', module: 'canais', label: 'Canais WhatsApp', icon: '☏' },
    { to: '/integracoes', module: 'integracoes', label: 'Integrações', icon: '⚙', roles: ['OWNER', 'ADMIN'] },
  ] },
  { id: 'msg', label: 'MCK Mensagens', icon: '✆', home: '/mensagem/', href: '/mensagem/', items: [
    { to: '/mensagem/', href: '/mensagem/', label: 'Abrir MCK Mensagens ↗', icon: '↗', roles: ['OWNER', 'ADMIN'], module: 'mensagens|automacoes' },
  ] },
];

/** Páginas de todos os módulos (gestão e conta): ficam no menu de qualquer módulo e mantêm o último módulo no topo. */
export const GRUPOS_COMUNS: Grupo[] = [
  { id: 'gestao', label: 'Gestão', icon: '▤', items: [
    { to: '/relatorios', module: 'relatorios', label: 'Relatórios', icon: '▤' },
    { to: '/equipe', module: 'equipe', label: 'Equipe', icon: '♟' },
    { to: '/plano', module: 'plano', label: 'Plano', icon: '◈' },
    { to: '/auditoria', module: 'auditoria', label: 'Auditoria', icon: '☰', roles: ['OWNER', 'ADMIN'] },
    // v1.61.0: esconder apps e itens do menu (para gestores e/ou funcionários).
    { to: '/personalizar-menu', label: 'Personalizar menu', icon: '◐', roles: ['OWNER', 'ADMIN'] },
  ] },
  { id: 'conta', label: 'Conta', icon: '☻', items: [
    { to: '/perfil', label: 'Perfil', icon: '☻' },
    // v1.65.0: chamados para o suporte da MCK (todos os papéis).
    { to: '/suporte', label: 'Suporte', icon: '✉' },
    { to: '/tutoriais', label: 'Tutoriais', icon: '▶' },
    { to: '/boas-praticas', label: 'Boas práticas', icon: '?' },
  ] },
];

const EXTRAS: Record<string, string> = { '/versoes': 'Versões', '/assinatura': 'Plano' };

export interface Acesso { can: (...r: Role[]) => boolean; hasModule: (m: string) => boolean; superAdmin: boolean; /** v1.61.0 */ layout?: LayoutMenu | null; role?: Role | null }

/** v1.61.0: o item/app está escondido para a pessoa pelo Personalizar menu? (Painel Master nunca.) */
export const ocultoNoLayout = (a: Pick<Acesso, 'layout' | 'role'>, chave: string) => !!a.layout && ocultoPara(a.layout, chave, grupoDoPapel(a.role));

export const itemVisivel = (n: NavItem, a: Acesso) =>
  (!n.roles || a.can(...n.roles)) && (!n.module || n.module.split('|').some((m) => a.hasModule(m))) && (!n.superAdmin || a.superAdmin);

/** Módulos que a pessoa enxerga (com pelo menos um item liberado), já com os itens filtrados. */
export function modulosVisiveis(a: Acesso): Modulo[] {
  return MODULOS
    .filter((m) => !ocultoNoLayout(a, `app:${m.id}`))
    .map((m) => ({ ...m, items: m.items.filter((i) => itemVisivel(i, a) && !ocultoNoLayout(a, `${m.id}:${i.to}`)) }))
    .filter((m) => m.items.length);
}
export function gruposComunsVisiveis(a: Acesso): Grupo[] {
  return GRUPOS_COMUNS.map((g) => ({ ...g, items: g.items.filter((i) => itemVisivel(i, a)) })).filter((g) => g.items.length);
}

export const rotaAtiva = (to: string, end: boolean | undefined, path: string) =>
  (end || to === '/' ? path === to : path === to || path.startsWith(`${to}/`));

/** A rota pertence a um módulo (erp, rotas, bot) ou é comum (gestão/conta), quando vale o último módulo usado. */
export function moduloDaRota(path: string, ultimoGuardado: ModuloId | string | null = null): { id: ModuloId; comum: boolean } {
  const ultimo = moduloValido(ultimoGuardado);
  if (path === '/erp' || path.startsWith('/erp/')) return { id: 'erp', comum: false };
  if (path === '/rotas' || path.startsWith('/rotas/')) return { id: 'rotas', comum: false };
  const comum = GRUPOS_COMUNS.some((g) => g.items.some((i) => rotaAtiva(i.to, i.end, path))) || path in EXTRAS;
  if (comum) return { id: ultimo && ultimo !== 'msg' ? ultimo : 'bot', comum: true };
  return { id: 'bot', comum: false };
}

/** Nome da seção atual para o subtítulo do topo (ex.: "Venda balcão (PDV)"). O item mais específico ganha. */
export function secaoDaRota(path: string): string | null {
  let melhor: NavItem | null = null;
  for (const n of [...MODULOS.flatMap((m) => m.items), ...GRUPOS_COMUNS.flatMap((g) => g.items)]) {
    if (n.href || !rotaAtiva(n.to, n.end, path)) continue;
    if (!melhor || n.to.length > melhor.to.length) melhor = n;
  }
  if (!melhor && path.startsWith('/erp/caixa/')) return 'Caixa';
  return melhor?.label ?? EXTRAS[path] ?? null;
}

/** Ação principal do topo, por rota. No ERP e no Inbox não há (as telas já têm as suas). */
export interface AcaoTopo { to: string; label: string; roles?: Role[]; module?: string }
const ACOES: { rota: (p: string) => boolean; acao: AcaoTopo }[] = [
  { rota: (p) => p === '/fluxos' || p.startsWith('/fluxos/'), acao: { to: '/fluxos?novo=1', label: 'Criar fluxo', roles: ['OWNER', 'ADMIN'], module: 'fluxos' } },
];
export function acaoDaRota(path: string, a: Acesso): AcaoTopo | null {
  const achou = ACOES.find((x) => x.rota(path))?.acao;
  return achou && itemVisivel(achou, a) ? achou : null;
}

/** Iniciais para o avatar: "MAYCK A S HILARIO" → "MH". */
export function iniciais(nome: string | null | undefined): string {
  const p = (nome ?? '').trim().split(/\s+/).filter(Boolean);
  if (!p.length) return '?';
  return ((p[0][0] ?? '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}
