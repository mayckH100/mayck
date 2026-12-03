import './env.js';
import { describe, it, expect, beforeAll, afterEach, beforeEach, vi } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../db.js';
import { phoneOutbox } from '../lib/phone.js';
import { signup, type Client } from './helpers.js';
import { FakeSock } from './fakeSock.js';
import { jidKind, jidToNumber, qrManager, resolveSenderPhone } from '../whatsapp/manager.js';
import { phoneVariants } from '../whatsapp/optout.js';
import { setExtractorForTests, type Extraction } from '../comprovantes/extrator.js';
import { findSender, MSG, resetComprovantesForTests } from '../comprovantes/service.js';

/** 2.7.1 — remetente por LID (campos alternativos e mapa LID→PN), número do fluxo antigo e resposta a quem não tem permissão. */
const app = createApp({ staticDir: null });
const KOFRE = '5511988887777';
let sock: FakeSock & { signalRepository?: any };
let files = new Map<string, Buffer>();
let reads: Extraction[] = [];
let master: Client;
const conf = { valor: 0.95, data: 0.95, estabelecimento: 0.95, categoria: 0.95, pagamento: 0.95 };
const pix = (): Extraction => ({ ehComprovante: true, valorCents: 4200, data: '2026-12-02', estabelecimento: 'Padaria Pão Bom', descricao: 'Padaria', categoria: 'Alimentação', pagamento: 'pix', confianca: conf });

let seq = 0;
async function photoKey(key: Record<string, unknown>) {
  const id = `LIDIMG${++seq}-${Math.random()}`;
  files.set(id, Buffer.from(`foto-lid-${seq}-${Math.random()}`));
  await qrManager.incomingForTests({ key: { fromMe: false, id, ...key }, message: { imageMessage: { mimetype: 'image/jpeg', fileLength: 20, caption: '' } } } as any);
}
const photo = (phone: string) => photoKey({ remoteJid: `${phone}@s.whatsapp.net` });

async function signupOff(o: Parameters<typeof signup>[1] = {}) {
  qrManager.attachForTests(null);
  try { return await signup(app, o); } finally { qrManager.attachForTests(sock, KOFRE); }
}
/** Liga o WhatsApp pelo fluxo ANTIGO (código de 6 dígitos + /whatsapp/confirmar), como o dono fez. */
async function linkOldFlow(c: Client, celular: string) {
  qrManager.attachForTests(null);
  try {
    expect((await c.post('/api/alertas/whatsapp/iniciar', { celular, optIn: true })).status).toBe(200);
    const digits = '55' + celular.replace(/\D/g, '');
    const code = [...phoneOutbox].reverse().find((x) => x.to === digits)!.code;
    const ok = await c.post('/api/alertas/whatsapp/confirmar', { code });
    expect(ok.body.whatsapp.connected).toBe(true);
  } finally { qrManager.attachForTests(sock, KOFRE); }
}

beforeAll(async () => { master = (await signup(app, { email: 'maycksilvacf@gmail.com', name: 'Mayck' })).c; });
beforeEach(() => {
  sock = new FakeSock();
  qrManager.attachForTests(sock, KOFRE);
  files = new Map();
  reads = [];
  qrManager.setMediaDownloaderForTests(async (msg) => files.get(msg.key.id!)!);
  setExtractorForTests({ name: 'teste', extract: async () => { const r = reads.shift(); if (!r) throw new Error('sem leitura simulada'); return r; } });
});
afterEach(() => {
  vi.useRealTimers();
  qrManager.resetForTests();
  qrManager.setMediaDownloaderForTests(null);
  setExtractorForTests(null);
  resetComprovantesForTests();
});

describe('2.7.1 — remetente do WhatsApp', () => {
  it('resolveSenderPhone: PN direto, remoteJidAlt, senderPn, participantAlt, mapa LID→PN e nada', async () => {
    const lidMap = new Map([['777@lid', '5511912340001:0@s.whatsapp.net'], ['888@lid', '5511912340002@hosted']]);
    const s = { signalRepository: { lidMapping: { getPNForLID: async (l: string) => lidMap.get(l) ?? null } } };
    expect(await resolveSenderPhone(s, { remoteJid: '5511912340000@s.whatsapp.net' })).toEqual({ phone: '5511912340000', via: 'remoteJid' });
    expect(await resolveSenderPhone(s, { remoteJid: '1@lid', remoteJidAlt: '5511912340003@s.whatsapp.net' })).toEqual({ phone: '5511912340003', via: 'remoteJidAlt' });
    expect(await resolveSenderPhone(s, { remoteJid: '1@lid', senderPn: '5511912340004@s.whatsapp.net' })).toEqual({ phone: '5511912340004', via: 'senderPn' });
    expect(await resolveSenderPhone(s, { remoteJid: '1@lid', participantAlt: '5511912340005:2@s.whatsapp.net' })).toEqual({ phone: '5511912340005', via: 'participantAlt' });
    expect(await resolveSenderPhone(s, { remoteJid: '777@lid' })).toEqual({ phone: '5511912340001', via: 'lidMapping' });
    expect(await resolveSenderPhone(s, { remoteJid: '888@lid' })).toEqual({ phone: '5511912340002', via: 'lidMapping' });
    expect(await resolveSenderPhone(s, { remoteJid: '999@lid' })).toEqual({ phone: null, via: 'nenhum' });
    expect(await resolveSenderPhone({ signalRepository: { lidMapping: { getPNForLID: async () => { throw new Error('x'); } } } }, { remoteJid: '999@lid' })).toEqual({ phone: null, via: 'nenhum' });
    expect(await resolveSenderPhone({}, { remoteJid: '999@lid' })).toEqual({ phone: null, via: 'nenhum' });
    expect(jidKind('1@lid')).toBe('lid');
    expect(jidKind('5511@s.whatsapp.net')).toBe('pn');
    expect(jidToNumber('5511912340002@hosted')).toBe('5511912340002');
  });

  it('foto vinda por LID (remoteJidAlt ou mapa LID→PN) de quem ligou pelo fluxo antigo vira comprovante', async () => {
    const u = await signupOff();
    const cel = '(11) 94922-' + String(1000 + (Date.now() % 9000)).slice(-4);
    await linkOldFlow(u.c, cel);
    const pn = '55' + cel.replace(/\D/g, '');
    const userId = u.me.user.id as string;
    // remoteJidAlt
    reads.push(pix());
    await photoKey({ remoteJid: '123456789@lid', remoteJidAlt: `${pn}@s.whatsapp.net`, addressingMode: 'lid' });
    expect(sock.sent.at(-1)?.text).toMatch(/^✅ Despesa lançada: Padaria/);
    expect(sock.sent.at(-1)?.jid).toBe(`${pn}@s.whatsapp.net`);
    // sem alt: só o mapa LID→PN do Baileys (conta antiga do WhatsApp, sem o 9)
    const sem9 = pn.slice(0, 4) + pn.slice(5);
    sock.signalRepository = { lidMapping: { getPNForLID: async (l: string) => (l === '555@lid' ? `${sem9}:0@s.whatsapp.net` : null) } };
    reads.push({ ...pix(), valorCents: 990, estabelecimento: 'Banca' });
    await photoKey({ remoteJid: '555@lid' });
    expect(await prisma.comprovanteLancamento.count({ where: { userId } })).toBe(2);
    // LID sem nenhuma pista: nada é criado nem respondido (só log)
    const n = sock.sent.length;
    await photoKey({ remoteJid: '556@lid' });
    expect(sock.sent.length).toBe(n);
  });

  it('número guardado pelo fluxo antigo bate com as variantes (com/sem 55, com/sem 9) e pelos 8 últimos dígitos', async () => {
    const u = await signupOff();
    const cel = '(11) 93535-' + String(1000 + ((Date.now() + 7) % 9000)).slice(-4);
    await linkOldFlow(u.c, cel);
    const s = await prisma.alertSettings.findUniqueOrThrow({ where: { userId: u.me.user.id } });
    const stored = s.waPhone!;
    expect(stored).toBe('55' + cel.replace(/\D/g, '')); // fluxo antigo guarda 55 + DDD + 9 dígitos
    for (const form of [stored, stored.slice(0, 4) + stored.slice(5), stored.slice(2), stored.slice(2, 4) + stored.slice(5)]) {
      expect(phoneVariants(form)).toContain(stored);
      expect((await findSender(form)).user?.id).toBe(u.me.user.id);
    }
    // Guardado num formato antigo (sem 55): ainda encontra
    await prisma.alertSettings.update({ where: { id: s.id }, data: { waPhone: stored.slice(2) } });
    expect((await findSender(stored)).user?.id).toBe(u.me.user.id);
    // Formato estranho: cai nos 8 últimos dígitos (único)
    await prisma.alertSettings.update({ where: { id: s.id }, data: { waPhone: `+${stored}` } });
    const r = await findSender(stored);
    expect(r.user?.id).toBe(u.me.user.id);
    expect(r.user && 'via' in r ? r.via : null).toBe('ultimos8');
  });

  it('Master passa na checagem de assinatura mesmo sem assinatura', async () => {
    const me = await prisma.user.findFirstOrThrow({ where: { email: 'maycksilvacf@gmail.com' } });
    await prisma.subscription.deleteMany({ where: { userId: me.id } });
    const cel = '(11) 97766-' + String(1000 + ((Date.now() + 13) % 9000)).slice(-4);
    await linkOldFlow(master, cel);
    reads.push({ ...pix(), valorCents: 1234, estabelecimento: 'Mercado do Master' });
    await photo('55' + cel.replace(/\D/g, ''));
    expect(sock.sent.at(-1)?.text).toMatch(/^✅ Despesa lançada/);
    expect(await prisma.comprovanteLancamento.count({ where: { userId: me.id } })).toBe(1);
  });

  it('foto de número sem permissão: responde a instrução uma vez a cada 10 min; SAIR não recebe nada', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const t0 = new Date('2026-12-03T03:00:00Z');
    vi.setSystemTime(t0);
    await photo('5521991113333');
    expect(sock.sent.map((s) => s.text)).toEqual([MSG.naoVinculado]);
    await photo('5521991113333');
    await photo('552191113333'); // mesmo número sem o 9
    expect(sock.sent).toHaveLength(1);
    vi.setSystemTime(new Date(t0.getTime() + 9 * 60_000));
    await photo('5521991113333');
    expect(sock.sent).toHaveLength(1);
    vi.setSystemTime(new Date(t0.getTime() + 10 * 60_000 + 1));
    await photo('5521991113333');
    expect(sock.sent).toHaveLength(2);
    // outro número tem a própria janela
    await photo('5521991114444');
    expect(sock.sent).toHaveLength(3);
    // texto comum de quem não tem permissão continua ignorado
    await qrManager.incomingForTests({ key: { remoteJid: '5521991115555@s.whatsapp.net', fromMe: false, id: 'T1' }, message: { conversation: 'oi' } } as any);
    expect(sock.sent).toHaveLength(3);
    expect(await prisma.comprovanteLancamento.count({ where: { phone: { in: ['5521991113333', '5521991114444'] } } })).toBe(0);
  });
});
