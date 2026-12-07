import { z } from 'zod';

/**
 * 2.10.0 — MCK Kofre IA (somente consulta). A IA (ou o parser por regras) só INTERPRETA a pergunta e devolve uma
 * intenção estruturada. Este módulo valida a intenção (nunca confia no formato) e resolve o período em datas
 * absolutas no fuso America/Sao_Paulo. Os valores são calculados depois, sobre os dados reais do usuário.
 *
 * Os dados financeiros do Kofre ficam no aparelho (IndexedDB), então o cálculo roda no app (src/lib/ia/calculo.ts),
 * em centavos inteiros, sobre os registros da própria pessoa. O servidor nunca recebe nem devolve valores.
 */

export const CATEGORIAS_IA = ['Moradia', 'Mercado', 'Alimentação', 'Contas da casa', 'Transporte', 'Saúde', 'Educação', 'Cartão', 'Lazer', 'Outros'] as const;
/** Formas de pagamento do app + "cartao" (crédito ou débito, sem dizer qual). */
export const FORMAS_IA = ['credito', 'debito', 'pix', 'dinheiro', 'boleto', 'outro', 'cartao'] as const;
export const METRICAS = ['soma', 'media', 'contagem', 'maior', 'menor', 'comparacao', 'agrupamento'] as const;
export const AGRUPAMENTOS = ['categoria', 'formaPagamento', 'estabelecimento', 'cartao', 'mes', 'dia'] as const;
export const TIPOS_PERIODO = ['mes_atual', 'mes_passado', 'mes', 'hoje', 'ontem', 'ultimos_dias', 'semana_atual', 'ano', 'intervalo', 'tudo'] as const;

const texto = z.string().trim().max(60).transform((s) => s.replace(/\s+/g, ' ')).nullable().optional()
  .transform((s) => (s ? s : null));
const iso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const periodoBrutoSchema = z.object({
  tipo: z.enum(TIPOS_PERIODO),
  mes: z.number().int().min(1).max(12).nullable().optional(),
  ano: z.number().int().min(2000).max(2100).nullable().optional(),
  dias: z.number().int().min(1).max(366).nullable().optional(),
  inicio: iso.nullable().optional(),
  fim: iso.nullable().optional(),
}).strip();
export type PeriodoBruto = z.infer<typeof periodoBrutoSchema>;

export const filtrosSchema = z.object({
  categoria: z.string().nullable().optional().transform((c) => normalizarCategoria(c)),
  formaPagamento: z.enum(FORMAS_IA).nullable().optional().transform((v) => v ?? null),
  cartao: texto,
  estabelecimento: texto,
  status: z.enum(['pago', 'pendente', 'todos']).nullable().optional().transform((v) => v ?? 'todos'),
}).strip();
export type Filtros = z.infer<typeof filtrosSchema>;

/** Intenção "semântica" (o que a IA/regras devolvem e o app guarda como contexto). Campos extras são descartados. */
export const intencaoBrutaSchema = z.object({
  tipo: z.enum(['consulta', 'ajuda', 'fora_do_escopo']),
  metrica: z.enum(METRICAS).nullable().optional().transform((v) => v ?? 'soma'),
  mediaPor: z.enum(['lancamento', 'dia']).nullable().optional().transform((v) => v ?? 'lancamento'),
  periodo: periodoBrutoSchema.nullable().optional().transform((v) => v ?? null),
  compararCom: periodoBrutoSchema.nullable().optional().transform((v) => v ?? null),
  filtros: filtrosSchema.nullable().optional().transform((v) => v ?? filtrosSchema.parse({})),
  agruparPor: z.enum(AGRUPAMENTOS).nullable().optional().transform((v) => v ?? null),
}).strip();
export type IntencaoBruta = z.infer<typeof intencaoBrutaSchema>;

export interface PeriodoResolvido { inicio: string | null; fim: string | null; rotulo: string }
export interface IntencaoResolvida {
  tipo: 'consulta' | 'ajuda' | 'fora_do_escopo';
  metrica: typeof METRICAS[number];
  mediaPor: 'lancamento' | 'dia';
  periodo: PeriodoResolvido;
  comparacao: PeriodoResolvido | null;
  filtros: Filtros;
  agruparPor: typeof AGRUPAMENTOS[number] | null;
  /** Hoje (AAAA-MM-DD, America/Sao_Paulo) — para a média diária não contar dias que ainda não chegaram. */
  hoje: string;
}

/** Valida o JSON vindo da IA ou do cliente (contexto). Devolve null se não servir. */
export function validarBruta(raw: unknown): IntencaoBruta | null {
  const r = intencaoBrutaSchema.safeParse(raw);
  return r.success ? r.data : null;
}

// ---------- datas (America/Sao_Paulo) ----------
export const TZ = 'America/Sao_Paulo';
const pad = (n: number) => String(n).padStart(2, '0');
export function hojeSP(now: Date = new Date()): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const g = (t: string) => p.find((x) => x.type === t)!.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}
const diaN = (s: string) => { const [y, m, d] = s.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / 86400000); };
const deDiaN = (n: number) => { const d = new Date(n * 86400000); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
export const somarDias = (s: string, n: number) => deDiaN(diaN(s) + n);
const diasNoMes = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const validaISO = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && deDiaN(diaN(s)) === s;

export const MESES_NOME = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const br = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
const mesInteiro = (y: number, m: number, rotulo?: string): PeriodoResolvido =>
  ({ inicio: `${y}-${pad(m)}-01`, fim: `${y}-${pad(m)}-${pad(diasNoMes(y, m))}`, rotulo: rotulo ?? `${MESES_NOME[m - 1]}/${y}` });

/** Resolve o período semântico em datas absolutas. Mês sem ano depois do mês atual = ano passado (pergunta no passado). */
export function resolverPeriodo(p: PeriodoBruto | null, hoje: string): PeriodoResolvido {
  const y = Number(hoje.slice(0, 4)); const m = Number(hoje.slice(5, 7));
  if (!p) return mesInteiro(y, m, `${MESES_NOME[m - 1]}/${y} (mês atual)`);
  switch (p.tipo) {
    case 'hoje': return { inicio: hoje, fim: hoje, rotulo: `hoje (${br(hoje)})` };
    case 'ontem': { const d = somarDias(hoje, -1); return { inicio: d, fim: d, rotulo: `ontem (${br(d)})` }; }
    case 'ultimos_dias': { const n = p.dias ?? 7; const ini = somarDias(hoje, -(n - 1)); return { inicio: ini, fim: hoje, rotulo: `últimos ${n} dias (${br(ini)} a ${br(hoje)})` }; }
    case 'semana_atual': {
      const dow = new Date(diaN(hoje) * 86400000).getUTCDay(); // 0 = domingo
      const ini = somarDias(hoje, -((dow + 6) % 7)); // semana começa na segunda
      return { inicio: ini, fim: hoje, rotulo: `esta semana (${br(ini)} a ${br(hoje)})` };
    }
    case 'mes_atual': return mesInteiro(y, m, `${MESES_NOME[m - 1]}/${y} (mês atual)`);
    case 'mes_passado': { const py = m === 1 ? y - 1 : y; const pm = m === 1 ? 12 : m - 1; return mesInteiro(py, pm, `${MESES_NOME[pm - 1]}/${py} (mês passado)`); }
    case 'mes': {
      const mm = p.mes ?? m;
      const yy = p.ano ?? (mm > m ? y - 1 : y);
      return mesInteiro(yy, mm);
    }
    case 'ano': { const yy = p.ano ?? y; return { inicio: `${yy}-01-01`, fim: `${yy}-12-31`, rotulo: `ano de ${yy}` }; }
    case 'intervalo': {
      let a = p.inicio && validaISO(p.inicio) ? p.inicio : null;
      let b = p.fim && validaISO(p.fim) ? p.fim : null;
      if (!a && !b) return resolverPeriodo(null, hoje);
      a = a ?? b!; b = b ?? hoje;
      if (a > b) [a, b] = [b, a];
      return { inicio: a, fim: b, rotulo: `${br(a)} a ${br(b)}` };
    }
    case 'tudo': return { inicio: null, fim: null, rotulo: 'todo o período' };
  }
}

/** Período imediatamente anterior, do mesmo tamanho (mês → mês anterior). */
export function periodoAnterior(p: PeriodoResolvido): PeriodoResolvido | null {
  if (!p.inicio || !p.fim) return null;
  const ini = p.inicio; const fim = p.fim;
  if (ini.endsWith('-01') && fim === `${fim.slice(0, 8)}${pad(diasNoMes(+fim.slice(0, 4), +fim.slice(5, 7)))}` && ini.slice(0, 7) === fim.slice(0, 7)) {
    const y = +ini.slice(0, 4); const m = +ini.slice(5, 7);
    return mesInteiro(m === 1 ? y - 1 : y, m === 1 ? 12 : m - 1);
  }
  const n = diaN(fim) - diaN(ini) + 1;
  const a = somarDias(ini, -n); const b = somarDias(ini, -1);
  return { inicio: a, fim: b, rotulo: a === b ? br(a) : `${br(a)} a ${br(b)}` };
}

export function resolverIntencao(b: IntencaoBruta, hoje: string): IntencaoResolvida {
  const filtros = { ...b.filtros };
  // Pendentes sem período: todas as contas em aberto (qualquer vencimento).
  const periodoBruto = b.periodo ?? (filtros.status === 'pendente' && b.metrica !== 'comparacao' ? { tipo: 'tudo' as const } : null);
  const periodo = resolverPeriodo(periodoBruto, hoje);
  let comparacao: PeriodoResolvido | null = null;
  if (b.metrica === 'comparacao') comparacao = b.compararCom ? resolverPeriodo(b.compararCom, hoje) : periodoAnterior(periodo);
  const metrica = b.metrica === 'comparacao' && !comparacao ? 'soma' : b.metrica;
  const agruparPor = metrica === 'agrupamento' ? (b.agruparPor ?? 'categoria') : null;
  return { tipo: b.tipo, metrica, mediaPor: b.mediaPor, periodo, comparacao, filtros, agruparPor, hoje };
}

// ---------- categorias ----------
export const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const SINONIMOS: Array<[RegExp, typeof CATEGORIAS_IA[number]]> = [
  [/\b(alimentacao|comida|restaurante|lanche|lanchonete|ifood|delivery|padaria|almoco|jantar|refeic)/, 'Alimentação'],
  [/\b(mercado|supermercado|atacad|feira|hortifruti)/, 'Mercado'],
  [/\b(moradia|aluguel|condominio|iptu|financiamento)/, 'Moradia'],
  [/\b(contas? da casa|luz|energia|agua|gas|internet|telefone)\b/, 'Contas da casa'],
  [/\b(transporte|uber|99|combustivel|gasolina|posto|estacionamento|onibus|metro|pedagio)/, 'Transporte'],
  [/\b(saude|farmacia|remedio|medico|plano de saude|dentista)/, 'Saúde'],
  [/\b(educacao|escola|faculdade|curso|livro|mensalidade escolar)/, 'Educação'],
  [/\b(lazer|cinema|viagem|passeio|show|streaming|netflix|spotify)/, 'Lazer'],
  [/\bfatura\b/, 'Cartão'],
  [/\boutros\b/, 'Outros'],
];
export function normalizarCategoria(c: string | null | undefined): string | null {
  if (!c || typeof c !== 'string') return null;
  const n = semAcento(c.trim());
  const exata = CATEGORIAS_IA.find((x) => semAcento(x) === n);
  if (exata) return exata;
  for (const [re, cat] of SINONIMOS) if (re.test(n)) return cat;
  return null;
}
export function categoriaNoTexto(t: string): string | null {
  for (const [re, cat] of SINONIMOS) if (re.test(t)) return cat;
  if (/\bcategoria cartao\b/.test(t)) return 'Cartão';
  return null;
}
