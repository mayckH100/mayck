import { prisma } from '../db.js';
import { alertMail, esc, fmtBRL, sendMail } from '../lib/mailer.js';
import { maskCelular } from '../lib/celular.js';
import { sendWhatsApp, TEMPLATES, templateLang, waConfigured } from '../lib/whatsapp.js';
import { isActive } from '../billing/service.js';
import { qrManager } from '../whatsapp/manager.js';
import { isOptedOut, withFooter } from '../whatsapp/optout.js';
import type { AlertSettings, SyncedBill, SyncedInstallment } from '@prisma/client';

/**
 * Motor dos Alertas. Lê só a cópia mínima sincronizada (com consentimento) e dispara:
 *  - VENCE_EM_BREVE: parcela em aberto a N dias do vencimento (N = dueDaysBefore, padrão 3);
 *  - VENCE_HOJE: parcela em aberto que vence hoje (se dueOnDay);
 *  - BOLETO_NOVO: conta com boleto cadastrada (aparece na sincronização) — uma vez por conta;
 *  - LIMITE_80 / LIMITE_100: gasto do mês chegou a 80% / passou de 100% do limite (geral e por categoria) —
 *    uma vez por mês por limite e faixa.
 * Idempotência: AlertLog único por (usuário, tipo, conta/parcela/limite, dia), gravado ANTES do envio
 * (nunca dois avisos iguais, mesmo com dois processos ou duas rodadas ao mesmo tempo).
 * Horário de silêncio: nada sai entre 21h e 8h (Brasília); fica para a próxima rodada.
 */
export type AlertType = 'VENCE_EM_BREVE' | 'VENCE_HOJE' | 'BOLETO_NOVO' | 'LIMITE_80' | 'LIMITE_100';
export interface AlertItem { desc: string; cents: number; due?: string; days?: number }
export interface PendingAlert { type: AlertType; refId: string; day: string; subject: string; title: string; lines: string[]; template: { name: string; params: string[] }; item?: AlertItem }

const TZ = 'America/Sao_Paulo';
const DAY = 86400_000;
export function spDate(d: Date): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  return p; // AAAA-MM-DD
}
export const spHour = (d: Date) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(d));
export const isQuietHours = (d: Date) => { const h = spHour(d); return h >= 21 || h < 8; };
export const daysBetween = (fromISO: string, toISO: string) => Math.round((Date.parse(`${toISO}T00:00:00Z`) - Date.parse(`${fromISO}T00:00:00Z`)) / DAY);
const br = (iso: string) => iso.split('-').reverse().join('/');
const quando = (d: number) => (d === 1 ? 'amanhã' : `em ${d} dias`);

export function parseLimits(json: string | null | undefined): Record<string, number> {
  try {
    const o = JSON.parse(json || '{}');
    return Object.fromEntries(Object.entries(o).filter(([k, v]) => k && Number.isInteger(v) && (v as number) > 0)) as Record<string, number>;
  } catch { return {}; }
}

/** Calcula os avisos devidos agora (sem olhar o que já foi enviado, exceto a recuperação do "vence em breve"). */
export async function dueAlerts(s: AlertSettings, name: string, bills: SyncedBill[], insts: SyncedInstallment[], now: Date): Promise<PendingAlert[]> {
  const today = spDate(now);
  const first = name.split(' ')[0];
  const out: PendingAlert[] = [];
  if (s.alertDue) {
    const N = s.dueDaysBefore;
    for (const i of insts) {
      if (i.paid) continue;
      const d = daysBetween(today, i.dueDate);
      const valor = fmtBRL(i.amountCents);
      if (d === 0 && s.dueOnDay) {
        out.push({ type: 'VENCE_HOJE', refId: i.localId, day: today, subject: `Vence hoje: ${i.description} (${valor})`, title: 'Conta vencendo hoje',
          lines: [`A conta <strong>${esc(i.description)}</strong> de <strong>${valor}</strong> vence <strong>hoje</strong>.`, 'Depois de pagar, marque como paga no app e anexe o comprovante.'],
          template: { name: TEMPLATES.venceHoje(), params: [first, i.description, valor] }, item: { desc: i.description, cents: i.amountCents, due: i.dueDate, days: 0 } });
      } else if (N > 0 && d > 0 && d <= N) {
        // Exatamente N dias antes; se o servidor estava dormindo nesse dia, manda uma vez assim que puder.
        const already = d === N ? false : !!(await prisma.alertLog.findFirst({ where: { userId: s.userId, type: 'VENCE_EM_BREVE', refId: i.localId }, select: { id: true } }));
        if (!already) out.push({ type: 'VENCE_EM_BREVE', refId: i.localId, day: today, subject: `Vence ${quando(d)}: ${i.description} (${valor})`, title: `Conta vencendo ${quando(d)}`,
          lines: [`A conta <strong>${esc(i.description)}</strong> de <strong>${valor}</strong> vence ${quando(d)}, em <strong>${br(i.dueDate)}</strong>.`],
          template: { name: TEMPLATES.venceEmBreve(), params: [first, i.description, valor, br(i.dueDate), quando(d)] }, item: { desc: i.description, cents: i.amountCents, due: i.dueDate, days: d } });
      }
    }
  }
  if (s.alertNewBill) {
    for (const b of bills) {
      if (!b.hasBoleto) continue;
      if (now.getTime() - b.firstSeenAt.getTime() > 2 * DAY || now.getTime() - b.createdLocalAt.getTime() > 2 * DAY) continue;
      const next = insts.filter((i) => i.billLocalId === b.localId && !i.paid).sort((a, z) => a.dueDate.localeCompare(z.dueDate))[0];
      const venc = next ? br(next.dueDate) : '—';
      out.push({ type: 'BOLETO_NOVO', refId: b.localId, day: spDate(b.firstSeenAt), subject: `Boleto novo cadastrado: ${b.description}`, title: 'Boleto novo cadastrado',
        lines: [`O boleto <strong>${esc(b.description)}</strong> de <strong>${fmtBRL(b.totalCents)}</strong> foi cadastrado.`, `Próximo vencimento: <strong>${venc}</strong>.`],
        template: { name: TEMPLATES.boletoNovo(), params: [first, b.description, fmtBRL(b.totalCents), venc] }, item: { desc: b.description, cents: b.totalCents, due: next?.dueDate } });
    }
  }
  const month = today.slice(0, 7);
  if (s.alertLimit && s.spentMonth === month) {
    const checks: { scope: string; label: string; limit: number; spent: number }[] = [];
    if (s.monthlyLimitCents && s.monthlyLimitCents > 0) checks.push({ scope: 'geral', label: 'geral', limit: s.monthlyLimitCents, spent: s.spentCents });
    const byCat = parseLimits(s.spentByCategoryJson);
    for (const [cat, limit] of Object.entries(parseLimits(s.categoryLimitsJson))) checks.push({ scope: `cat:${cat}`, label: `da categoria ${cat}`, limit, spent: byCat[cat] ?? 0 });
    for (const c of checks) {
      const pct = c.spent / c.limit;
      const type: AlertType | null = pct > 1 ? 'LIMITE_100' : pct >= 0.8 ? 'LIMITE_80' : null;
      if (!type) continue;
      const pctTxt = `${Math.floor(pct * 100)}%`;
      out.push({ type, refId: `${c.scope}:${month}`, day: month, subject: type === 'LIMITE_100' ? `Limite de gastos ${c.label} ultrapassado` : `Você já usou ${pctTxt} do limite de gastos ${c.label}`,
        title: type === 'LIMITE_100' ? 'Limite de gastos ultrapassado' : 'Limite de gastos chegando ao fim',
        lines: [`Neste mês você já tem <strong>${fmtBRL(c.spent)}</strong> em contas, <strong>${pctTxt}</strong> do limite ${esc(c.label)} de <strong>${fmtBRL(c.limit)}</strong>.`],
        template: { name: TEMPLATES.limite(), params: [first, pctTxt, c.label, fmtBRL(c.spent), fmtBRL(c.limit)] } });
    }
  }
  return out;
}

/** 2.5.0: texto do aviso para o WhatsApp por QR (sem modelo da Meta): título + linhas sem HTML + rodapé do SAIR. */
export function alertText(a: Pick<PendingAlert, 'title' | 'lines'>): string {
  return withFooter([`*Minha Caixa Kofre* · ${a.title}`, '', ...a.lines.map(plainLine)].join('\n'));
}

type Canais = { wantEmail: boolean; wantWa: boolean };
async function canais(s: AlertSettings): Promise<Canais> {
  // WhatsApp só para quem confirmou o número E aceitou (opt-in) E não respondeu SAIR.
  return { wantEmail: s.channelEmail, wantWa: s.channelWhatsapp && !!s.waPhone && !!s.waVerifiedAt && !!s.waOptInAt && !(await isOptedOut(s.waPhone)) };
}

/** Reserva o aviso (AlertLog único). Devolve o id do log, ou null se já tinha sido enviado. */
async function reservar(userId: string, a: PendingAlert): Promise<string | null> {
  if (a.type === 'LIMITE_80') {
    // Já passou de 100% neste mês? Não manda o de 80% depois.
    const over = await prisma.alertLog.findFirst({ where: { userId, type: 'LIMITE_100', refId: a.refId }, select: { id: true } });
    if (over) return null;
  }
  try {
    return (await prisma.alertLog.create({ data: { userId, type: a.type, refId: a.refId, day: a.day }, select: { id: true } })).id;
  } catch (e: any) {
    if (e?.code === 'P2002') return null;
    throw e;
  }
}

const plainLine = (h: string) => h.replace(/<strong>(.*?)<\/strong>/g, '*$1*').replace(/<[^>]+>/g, '')
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const contas = (n: number) => (n === 1 ? '1 conta' : `${n} contas`);

/**
 * 2.8.0 — Resumo único: quando há mais de um aviso na mesma rodada, vai UMA mensagem (e um e-mail) organizada
 * por seção — vencem hoje, vencem nos próximos dias (agrupado por data, com total), boletos novos e limites.
 * Antes, cada conta virava uma mensagem separada no WhatsApp.
 */
export function digest(alerts: PendingAlert[], name: string, today: string): { subject: string; title: string; lines: string[]; total: number } {
  const first = name.split(' ')[0];
  const lines: string[] = [];
  const hoje = alerts.filter((a) => a.type === 'VENCE_HOJE');
  const breve = alerts.filter((a) => a.type === 'VENCE_EM_BREVE');
  const boletos = alerts.filter((a) => a.type === 'BOLETO_NOVO');
  const limites = alerts.filter((a) => a.type === 'LIMITE_80' || a.type === 'LIMITE_100');
  const nContas = hoje.length + breve.length;
  const item = (a: PendingAlert) => `• ${esc(a.item!.desc)}: <strong>${fmtBRL(a.item!.cents)}</strong>`;
  const soma = (xs: PendingAlert[]) => xs.reduce((t, a) => t + (a.item?.cents ?? 0), 0);
  lines.push(nContas ? `Olá, ${esc(first)}! Você tem <strong>${contas(nContas)}</strong> para pagar em breve.` : `Olá, ${esc(first)}! Seus avisos de hoje:`);
  const porData = new Map<string, PendingAlert[]>();
  for (const a of [...breve].sort((x, y) => (x.item!.due ?? '').localeCompare(y.item!.due ?? '') || x.item!.desc.localeCompare(y.item!.desc))) {
    const k = a.item!.due ?? ''; porData.set(k, [...(porData.get(k) ?? []), a]);
  }
  const variosGrupos = (hoje.length ? 1 : 0) + porData.size > 1; // subtotal só quando há mais de uma data
  if (hoje.length) { lines.push('', '🔴 <strong>Vencem hoje</strong>', ...hoje.map(item)); if (variosGrupos && hoje.length > 1) lines.push(`Subtotal: <strong>${fmtBRL(soma(hoje))}</strong>`); }
  for (const [due, xs] of porData) {
    lines.push('', `📅 <strong>Vencem ${quando(xs[0].item!.days ?? daysBetween(today, due))}, em ${br(due)}</strong>`, ...xs.map(item));
    if (variosGrupos && xs.length > 1) lines.push(`Subtotal: <strong>${fmtBRL(soma(xs))}</strong>`);
  }
  if (nContas > 1) lines.push('', `💰 <strong>Total a pagar: ${fmtBRL(soma([...hoje, ...breve]))}</strong>`);
  if (boletos.length) lines.push('', '🧾 <strong>Boletos novos cadastrados</strong>', ...boletos.map((a) => `${item(a)}${a.item!.due ? ` · vence ${br(a.item!.due)}` : ''}`));
  if (limites.length) lines.push('', '📊 <strong>Limite de gastos</strong>', ...limites.map((a) => `• <strong>${esc(a.subject)}</strong>. ${a.lines.join(' ')}`));
  if (nContas) lines.push('', 'Depois de pagar, marque como paga no app e anexe o comprovante.');
  const partes = [nContas ? contas(nContas) + ' para pagar' : '', boletos.length ? `${boletos.length} boleto${boletos.length > 1 ? 's' : ''} novo${boletos.length > 1 ? 's' : ''}` : '', limites.length ? (limites.some((a) => a.type === 'LIMITE_100') ? 'limite de gastos ultrapassado' : 'limite de gastos perto do fim') : ''].filter(Boolean);
  return { subject: `Resumo do Kofre: ${partes.join(', ')}`, title: `Resumo de ${br(today)}`, lines, total: soma([...hoje, ...breve]) };
}

/** Envia um conjunto de avisos já reservados: um só → mensagem própria; vários → resumo único. */
async function enviar(user: { id: string; email: string; name: string }, s: AlertSettings, c: Canais, as: PendingAlert[], today: string) {
  const done: string[] = [];
  const errors: string[] = [];
  const msg = as.length === 1 ? { subject: as[0].subject, title: as[0].title, lines: as[0].lines } : digest(as, user.name, today);
  if (c.wantEmail) {
    if (await sendMail(alertMail({ to: user.email, name: user.name, subject: msg.subject, title: msg.title, lines: as.length === 1 ? msg.lines : msg.lines.slice(1) }))) done.push('email'); else errors.push('email');
  }
  if (c.wantWa) {
    try {
      // 2.5.0: WhatsApp por QR (número do dono, fila com limite) quando conectado; senão a Cloud API (modelos da Meta, um por aviso).
      if (qrManager.usable()) await qrManager.sendText(s.waPhone!, alertText(msg));
      else for (const a of as) await sendWhatsApp(s.waPhone!, { type: 'template', name: a.template.name, language: templateLang(), bodyParams: a.template.params });
      done.push('whatsapp');
    } catch (e) {
      errors.push(`whatsapp: ${(e as Error).message.slice(0, 120)}`);
      if (!waConfigured() && !qrManager.usable()) console.warn(`[alertas] WhatsApp não configurado: aviso para ${maskCelular(s.waPhone)} não enviado`);
    }
  }
  return { done, errors };
}

/** Reserva + envia um aviso por e-mail e/ou WhatsApp (uso avulso). */
export async function deliver(user: { id: string; email: string; name: string }, s: AlertSettings, a: PendingAlert): Promise<'enviado' | 'falhou' | 'repetido' | 'sem_canal'> {
  const c = await canais(s);
  if (!c.wantEmail && !c.wantWa) return 'sem_canal';
  const id = await reservar(user.id, a);
  if (!id) return 'repetido';
  const { done, errors } = await enviar(user, s, c, [a], spDate(new Date()));
  await prisma.alertLog.update({ where: { id }, data: { status: done.length ? 'ENVIADO' : 'FALHOU', channels: done.join(','), detail: errors.join('; ') || null } });
  return done.length ? 'enviado' : 'falhou';
}

/** Processa um usuário (agendador e logo após a sincronização). */
export async function processUser(userId: string, now = new Date()) {
  const r = { enviados: 0, repetidos: 0, falhas: 0 };
  if (isQuietHours(now)) return r;
  const s = await prisma.alertSettings.findUnique({ where: { userId }, include: { user: true } });
  if (!s || !s.syncConsentAt || s.user.disabledAt) return r;
  if (!(await isActive(userId, s.user.isSuperAdmin, now))) return r; // alertas param com a assinatura vencida/bloqueada
  const [bills, insts] = await Promise.all([
    prisma.syncedBill.findMany({ where: { userId } }),
    prisma.syncedInstallment.findMany({ where: { userId } }),
  ]);
  const pend = await dueAlerts(s, s.user.name, bills, insts, now);
  if (!pend.length) return r;
  const c = await canais(s);
  if (!c.wantEmail && !c.wantWa) return r;
  // 2.8.0: reserva cada aviso (idempotência por item) e manda tudo junto num resumo único.
  const reservados: { id: string; a: PendingAlert }[] = [];
  for (const a of pend) { const id = await reservar(userId, a); if (id) reservados.push({ id, a }); else r.repetidos++; }
  if (!reservados.length) return r;
  const { done, errors } = await enviar(s.user, s, c, reservados.map((x) => x.a), spDate(now));
  await prisma.alertLog.updateMany({ where: { id: { in: reservados.map((x) => x.id) } }, data: { status: done.length ? 'ENVIADO' : 'FALHOU', channels: done.join(','), detail: errors.join('; ') || null } });
  if (done.length) r.enviados += reservados.length; else r.falhas += reservados.length;
  return r;
}

/** Rodada do agendador interno (setInterval no processo). */
export async function tickAlerts(now = new Date()) {
  const total = { usuarios: 0, enviados: 0, repetidos: 0, falhas: 0, quiet: false };
  if (isQuietHours(now)) { total.quiet = true; return total; }
  const users = await prisma.alertSettings.findMany({ where: { syncConsentAt: { not: null } }, select: { userId: true }, take: 5000 });
  for (const u of users) {
    try {
      const r = await processUser(u.userId, now);
      total.usuarios++; total.enviados += r.enviados; total.repetidos += r.repetidos; total.falhas += r.falhas;
    } catch (e) { console.error('[alertas] usuário', u.userId, (e as Error).message); }
  }
  return total;
}
