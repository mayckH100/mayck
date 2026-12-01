/**
 * v1.61.0 — Personalizar menu (pedido do dono, 29/11): o proprietário ou administrador esconde apps (MCK ERP, MCK ROTAS,
 * MCKBOT, MCK Mensagens) e itens do menu, separado para "gestores" (proprietário e administradores) e "funcionários".
 * É só aparência: quem pode o quê continua em Equipe (permissões por módulo, conferidas no servidor).
 * Lógica pura (sem Node e sem React): usada pelo servidor, pela tela e pelos testes.
 *
 * Chaves: "app:<id>" para o app inteiro e "<app>:<rota>" para um item (ex.: "erp:/erp/bi", "bot:/kanban").
 */
export type GrupoLayout = 'gestores' | 'funcionarios';
export type LayoutMenu = { ocultar: Record<string, GrupoLayout[]> };
export const APPS_LAYOUT = ['erp', 'rotas', 'bot', 'msg'] as const;
export const LAYOUT_VAZIO: LayoutMenu = { ocultar: {} };

// v1.62.0: + MCK ROTAS (app:rotas, rotas:/rotas/...).
const CHAVE = /^(app:(erp|rotas|bot|msg)|(erp|rotas|bot|msg):\/[\w\-/]{0,80})$/;

/** Grupo da pessoa pelo papel: proprietário e administrador = gestores; atendente/funcionário = funcionarios. */
export const grupoDoPapel = (role: string | null | undefined): GrupoLayout => (role === 'OWNER' || role === 'ADMIN' ? 'gestores' : 'funcionarios');

/** Limpa o que veio do cliente ou do banco: só chaves válidas, só os dois grupos, sem repetição. Máx. 200 chaves. */
export function limparLayout(raw: unknown): LayoutMenu {
  let v: unknown = raw;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { return { ocultar: {} }; } }
  const o = (v && typeof v === 'object' ? (v as { ocultar?: unknown }).ocultar : null) as Record<string, unknown> | null;
  const out: LayoutMenu = { ocultar: {} };
  if (!o || typeof o !== 'object') return out;
  for (const [k, g] of Object.entries(o).slice(0, 200)) {
    if (!CHAVE.test(k) || !Array.isArray(g)) continue;
    const gs = [...new Set(g.filter((x): x is GrupoLayout => x === 'gestores' || x === 'funcionarios'))];
    if (gs.length) out.ocultar[k] = gs;
  }
  return out;
}

export const ocultoPara = (layout: LayoutMenu | null | undefined, chave: string, grupo: GrupoLayout) =>
  !!layout?.ocultar?.[chave]?.includes(grupo);

/** Erro (texto) se o layout esconde todos os apps de um grupo; null quando está ok. */
export function erroDoLayout(l: LayoutMenu): string | null {
  for (const g of ['gestores', 'funcionarios'] as const) {
    if (APPS_LAYOUT.every((a) => ocultoPara(l, `app:${a}`, g))) return g === 'gestores' ? 'Deixe pelo menos um app à mostra para você e os administradores' : 'Deixe pelo menos um app à mostra para os funcionários';
  }
  return null;
}
