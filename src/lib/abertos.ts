import { monthKey, todayISO } from './dates';
import type { Installment } from './db';
import { remainingCents } from './payments';

/**
 * 2.10.2 — Valores em aberto da tela Início (abas "Este mês" e "Dívida total"). Tudo em centavos inteiros, usando
 * `remainingCents` (parcelas parciais contam só o que falta; pagas contam 0). O mês é o de "hoje" em America/Sao_Paulo.
 */

export interface GrupoAberto {
  /** AAAA-MM */
  month: string;
  totalCents: number;
  itens: Installment[];
}

export interface AbertoMes {
  /** AAAA-MM do mês atual */
  month: string;
  /** Em aberto com vencimento no mês atual (inclui as que já venceram dentro do mês). */
  mesCents: number;
  itensMes: Installment[];
  /** Vencidas de meses ANTERIORES ainda não pagas: valor separado, NÃO somado a `mesCents`. */
  vencidasCents: number;
  vencidas: Installment[];
}

export interface DividaTotal {
  totalCents: number;
  quantidade: number;
  /** Por mês de vencimento, do mais antigo ao mais novo. */
  porMes: GrupoAberto[];
}

const porVencimento = (a: Installment, b: Installment) => a.dueDate.localeCompare(b.dueDate) || (a.id ?? 0) - (b.id ?? 0);

/** Parcelas com algo a pagar, em ordem de vencimento. */
export function parcelasEmAberto(all: Installment[]): Installment[] {
  return all.filter((i) => remainingCents(i) > 0).sort(porVencimento);
}

const soma = (its: Installment[]) => its.reduce((s, i) => s + remainingCents(i), 0);

/** Aba "Este mês": em aberto do mês de `today` + vencidas de meses anteriores (destaque separado). */
export function abertoDoMes(all: Installment[], today: string = todayISO()): AbertoMes {
  const month = monthKey(today);
  const abertas = parcelasEmAberto(all);
  const itensMes = abertas.filter((i) => monthKey(i.dueDate) === month);
  const vencidas = abertas.filter((i) => monthKey(i.dueDate) < month);
  return { month, mesCents: soma(itensMes), itensMes, vencidasCents: soma(vencidas), vencidas };
}

/** Aba "Dívida total": tudo o que falta pagar, de todos os meses (vencidas, atual e futuros já lançados). */
export function dividaTotal(all: Installment[]): DividaTotal {
  const abertas = parcelasEmAberto(all);
  const map = new Map<string, Installment[]>();
  for (const i of abertas) {
    const k = monthKey(i.dueDate);
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(i);
  }
  const porMes = [...map.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, itens]) => ({ month, totalCents: soma(itens), itens }));
  return { totalCents: soma(abertas), quantidade: abertas.length, porMes };
}
