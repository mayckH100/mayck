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
export interface PendingAlert { type: AlertType; refId: string; day: string; subject: string; title: string; lines: string[]; template: { name: string; params: string[] } }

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
          template: { name: TEMPLATES.venceHoje(), params: [first, i.description, valor] } });
      } else if (N > 0 && d > 0 && d <= N) {
        // Exatamente N dias antes; se o servidor estava dormindo nesse dia, manda uma vez assim que puder.
        const already = d === N ? false : !!(await prisma.alertLog.findFirst({ where: { userId: s.userId, type: 'VENCE_EM_BREVE', refId: i.localId }, select: { id: true } }));
        if (!already) out.push({ type: 'VENCE_EM_BREVE', refId: i.localId, day: today, subject: `Vence ${quando(d)}: ${i.description} (${valor})`, title: `Conta vencendo ${quando(d)}`,
          lines: [`A conta <strong>${esc(i.description)}</strong> de <strong>${valor}</strong> vence ${quando(d)}, em <strong>${br(i.dueDate)}</strong>.`],
          template: { name: TEMPLATES.venceEmBreve(), params: [first, i.description, valor, br(i.dueDate), quando(d)] } });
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
        template: { name: TEMPLATES.boletoNovo(), params: [first, b.description, fmtBRL(b.totalCents), venc] } });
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
  const plain = (h: string) => h.replace(/<strong>(.*?)<\/strong>/g, '*$1*').replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  return withFooter([`*Minha Caixa Kofre* · ${a.title}`, '', ...a.lines.map(plain)].join('\n'));
}

/** Reserva + envia por e-mail e/ou WhatsApp. Devolve false se já tinha sido enviado (idempotência). */
export async function deliver(user: { id: string; email: string; name: string }, s: AlertSettings, a: PendingAlert): Promise<'enviado' | 'falhou' | 'repetido' | 'sem_canal'> {
  const wantEmail = s.channelEmail;
  // WhatsApp só para quem confirmou o número E aceitou (opt-in) E não respondeu SAIR.
  const wantWa = s.channelWhatsapp && !!s.waPhone && !!s.waVerifiedAt && !!s.waOptInAt && !(await isOptedOut(s.waPhone));
  if (!wantEmail && !wantWa) return 'sem_canal';
  if (a.type === 'LIMITE_80') {
    // Já passou de 100% neste mês? Não manda o de 80% depois.
    const over = await prisma.alertLog.findFirst({ where: { userId: user.id, type: 'LIMITE_100', refId: a.refId }, select: { id: true } });
    if (over) return 'repetido';
  }
  let log;
  try {
    log = await prisma.alertLog.create({ data: { userId: user.id, type: a.type, refId: a.refId, day: a.day } });
  } catch (e: any) {
    if (e?.code === 'P2002') return 'repetido';
    throw e;
  }
  const done: string[] = [];
  const errors: string[] = [];
  if (wantEmail) {
    if (await sendMail(alertMail({ to: user.email, name: user.name, subject: a.subject, title: a.title, lines: a.lines }))) done.push('email'); else errors.push('email');
  }
  if (wantWa) {
    try {
      // 2.5.0: WhatsApp por QR (número do dono, fila com limite) quando conectado; senão a Cloud API (modelos da Meta).
      if (qrManager.usable()) await qrManager.sendText(s.waPhone!, alertText(a));
      else await sendWhatsApp(s.waPhone!, { type: 'template', name: a.template.name, language: templateLang(), bodyParams: a.template.params });
      done.push('whatsapp');
    } catch (e) {
      errors.push(`whatsapp: ${(e as Error).message.slice(0, 120)}`);
      if (!waConfigured() && !qrManager.usable()) console.warn(`[alertas] WhatsApp não configurado: aviso para ${maskCelular(s.waPhone)} não enviado`);
    }
  }
  await prisma.alertLog.update({ where: { id: log.id }, data: { status: done.length ? 'ENVIADO' : 'FALHOU', channels: done.join(','), detail: errors.join('; ') || null } });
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
  for (const a of await dueAlerts(s, s.user.name, bills, insts, now)) {
    const res = await deliver(s.user, s, a);
    if (res === 'enviado') r.enviados++; else if (res === 'repetido') r.repetidos++; else if (res === 'falhou') r.falhas++;
  }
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
