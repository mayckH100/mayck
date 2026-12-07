import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { registerClient, Client, prisma, uniq } from '../helpers.js';
import { qrManager, type QrSocket } from '../../server/whatsapp/qr/manager.js';
import { handleQrMessage } from '../../server/whatsapp/inbound.js';
import { tickAquecimento, setAquecimentoRandom, resetNivelCacheAquecimento } from '../../server/whatsapp/aquecimento/service.js';
import { registrarQueda, marcarReconectado, setToleranciaReconexaoMs, quedasPendentesParaTestes } from '../../server/whatsapp/protecao/service.js';
import { useDbAuthState } from '../../server/whatsapp/qr/authState.js';
import type { AnyMessageContent, WAMessage } from '@whiskeysockets/baileys';

type Envio = { jid: string; content: AnyMessageContent; messageId?: string };
function mockSock(id: string) {
  const enviados: Envio[] = [];
  let k = 0;
  const sock: QrSocket = {
    user: { id: `${id}:3@s.whatsapp.net` },
    async sendMessage(jid, content, options) { enviados.push({ jid, content, messageId: options?.messageId }); return { key: { id: options?.messageId ?? `RK${++k}${uniq()}` } }; },
    async sendPresenceUpdate() { /* nada */ },
    async readMessages() { /* nada */ },
    signalRepository: { lidMapping: { async getPNForLID() { return null; }, async getLIDForPN() { return null; } } },
  };
  return { sock, enviados, reset() { enviados.length = 0; } };
}
const textos = (e: Envio[]) => e.filter((x) => 'text' in (x.content as object)).map((x) => (x.content as { text: string }).text);
const amanha = (h: number, m = 0) => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, h + 3, m)); };
const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('v1.64.1 — aquecer mesmo em Risco (assumo o risco), status verdadeiro, taxa de resposta e quedas', () => {
  let owner: Client, agent: Client;
  let A: string, B: string;
  const telA = '5511955540001', telB = '5511955540002';
  const sa = mockSock(telA), sb = mockSock(telB);
  const org = () => owner.me.org.id;
  const emRisco = (channelId: string) => prisma.channelHealthEvent.create({ data: { channelId, orgId: org(), type: 'restricao', detail: 'teste (código 403)' } });

  beforeAll(async () => {
    owner = await registerClient();
    const inv = await owner.post('/api/team/invites', { email: `${uniq()}@t.dev`, role: 'AGENT' });
    const token = inv.body.link.split('/convite/')[1];
    agent = new Client();
    const r = await agent.agent.post('/api/auth/accept-invite').set('x-requested-with', 'mckbot').send({ token, name: 'Atendente', password: 'senhaMembro123' });
    agent.csrf = r.body.csrfToken; agent.me = r.body;
    A = (await owner.post('/api/channels', { name: 'Forza A' })).body.id;
    B = (await owner.post('/api/channels', { name: 'Forza B' })).body.id;
    await prisma.channel.update({ where: { id: A }, data: { status: 'CONNECTED', displayPhone: `+${telA}`, waJid: `${telA}:3@s.whatsapp.net` } });
    await prisma.channel.update({ where: { id: B }, data: { status: 'CONNECTED', displayPhone: `+${telB}`, waJid: `${telB}:3@s.whatsapp.net` } });
    qrManager.attachForTests(A, sa.sock, 'CONNECTED');
    qrManager.attachForTests(B, sb.sock, 'CONNECTED');
    setAquecimentoRandom(() => 0.5);
    // Os dois números ligados no aquecimento, no 10º dia, e os dois em Risco (como no cliente Forza).
    for (const id of [A, B]) expect((await owner.put(`/api/channels/${id}/aquecimento`, { enabled: true })).status).toBe(200);
    await prisma.warmupConfig.updateMany({ where: { channelId: { in: [A, B] } }, data: { startedAt: new Date(Date.now() - 9 * 86400e3), nextAt: null } });
    await emRisco(A); await emRisco(B);
  });
  beforeEach(() => { sa.reset(); sb.reset(); resetNivelCacheAquecimento(); });
  afterAll(() => { setAquecimentoRandom(null); setToleranciaReconexaoMs(null); qrManager.resetForTests(); });

  it('sem a opção: nada sai e o cartão mostra "risco" ao vivo (mesmo sem pausa gravada)', async () => {
    await prisma.warmupConfig.updateMany({ where: { channelId: { in: [A, B] } }, data: { pausedReason: null } });
    const s = await owner.get(`/api/channels/${A}/aquecimento`);
    expect(s.body).toMatchObject({ rodando: false, motivo: 'risco', nivelSaude: 'RISCO', proximaEm: null, config: { riskAccepted: false } });
    expect(s.body.motivoTexto).toMatch(/^Pausado: Risco/);
    const r = await tickAquecimento(amanha(11));
    expect(r.filter((x) => x.acao === 'risco').map((x) => x.channelId).sort()).toEqual([A, B].sort());
    expect(sa.enviados).toHaveLength(0);
    expect(sb.enviados).toHaveLength(0);
  });

  it('permissão e confirmação: atendente não pode; ligar sem confirmar é recusado', async () => {
    expect((await agent.put(`/api/channels/${A}/aquecimento/risco`, { riskAccepted: true, confirm: true })).status).toBe(403);
    expect((await owner.put(`/api/channels/${A}/aquecimento/risco`, { riskAccepted: true })).status).toBe(400);
    const outro = await registerClient();
    expect((await outro.put(`/api/channels/${A}/aquecimento/risco`, { riskAccepted: true, confirm: true })).status).toBe(404);
  });

  it('só A assume o risco: B (par) continua bloqueado → cartão mostra "sem_par" e nada sai', async () => {
    const r = await owner.put(`/api/channels/${A}/aquecimento/risco`, { riskAccepted: true, confirm: true });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ config: { riskAccepted: true }, motivo: 'sem_par', alterados: 1 });
    const cfgA = await prisma.warmupConfig.findUniqueOrThrow({ where: { channelId: A } });
    expect(cfgA.riskAcceptedAt).toBeTruthy();
    expect(cfgA.riskAcceptedBy).toBe(owner.me.user.id);
    expect((await prisma.warmupConfig.findUniqueOrThrow({ where: { channelId: B } })).riskAccepted).toBe(false);
    const audit = await prisma.auditLog.findFirst({ where: { orgId: org(), action: 'channel.aquecimento', entityId: A }, orderBy: { createdAt: 'desc' } });
    expect(JSON.parse(audit!.meta)).toMatchObject({ riskAccepted: true, todos: false });
    await prisma.warmupConfig.updateMany({ where: { channelId: { in: [A, B] } }, data: { nextAt: null } });
    const t = await tickAquecimento(amanha(11));
    expect(t.find((x) => x.channelId === A)?.acao).toBe('sem_par');
    expect(sa.enviados).toHaveLength(0);
  });

  it('todos os números: A inicia conversa em Risco, no volume Leve (meta ≤ 15 mesmo no dia 10), e B responde', async () => {
    const r = await owner.put(`/api/channels/${A}/aquecimento/risco`, { riskAccepted: true, todos: true, confirm: true });
    expect(r.status).toBe(200);
    expect(r.body.alterados).toBe(2);
    expect((await prisma.warmupConfig.findMany({ where: { channelId: { in: [A, B] } } })).every((c) => c.riskAccepted)).toBe(true);
    expect(await prisma.auditLog.count({ where: { orgId: org(), action: 'channel.aquecimento', meta: { contains: '"todos":true' } } })).toBe(2);
    resetNivelCacheAquecimento();
    const s = await owner.get(`/api/channels/${A}/aquecimento`);
    expect(s.body).toMatchObject({ dia: 10, nivel: 'Leve', faixaHoje: { min: 10, max: 15 }, emRiscoAssumido: true, nivelSaude: 'RISCO' });
    expect(s.body.metaHoje).toBeLessThanOrEqual(15);
    expect(s.body.motivo === null || s.body.motivo === 'fora_horario').toBe(true);

    await prisma.warmupConfig.updateMany({ where: { channelId: { in: [A, B] } }, data: { nextAt: null } });
    await prisma.warmupConfig.update({ where: { channelId: B }, data: { nextAt: amanha(23) } }); // só A inicia neste passo
    const now = amanha(11);
    const t = await tickAquecimento(now);
    expect(t.find((x) => x.channelId === A)?.acao).toBe('iniciada');
    expect(textos(sa.enviados)).toHaveLength(1);
    expect(sa.enviados[0].jid).toBe(`${telB}@s.whatsapp.net`);
    const ex = await prisma.warmupExchange.findFirstOrThrow({ where: { initiatorChannelId: A, status: 'PENDENTE' } });
    await tickAquecimento(new Date(ex.dueAt.getTime() + 1000));
    expect(textos(sb.enviados)).toHaveLength(1); // B (em Risco, com risco assumido) responde
  });

  it('desligar: sem confirmação, vale na hora, cancela conversas pendentes de quem volta a ficar bloqueado e é auditado', async () => {
    await prisma.warmupExchange.updateMany({ where: { orgId: org() }, data: { status: 'CONCLUIDA' } });
    const pend = await prisma.warmupExchange.create({ data: { orgId: org(), initiatorChannelId: A, peerChannelId: B, lines: JSON.stringify(['Oi', 'Oi!']), nextIndex: 1, dueAt: amanha(12), status: 'PENDENTE' } });
    const r = await owner.put(`/api/channels/${A}/aquecimento/risco`, { riskAccepted: false });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ config: { riskAccepted: false }, motivo: 'risco' });
    expect((await prisma.warmupExchange.findUniqueOrThrow({ where: { id: pend.id } })).status).toBe('CANCELADA');
    const cfgA = await prisma.warmupConfig.findUniqueOrThrow({ where: { channelId: A } });
    expect(cfgA).toMatchObject({ riskAccepted: false, riskAcceptedAt: null, riskAcceptedBy: null });
    const audit = await prisma.auditLog.findFirst({ where: { orgId: org(), action: 'channel.aquecimento', entityId: A }, orderBy: { createdAt: 'desc' } });
    expect(JSON.parse(audit!.meta)).toMatchObject({ riskAccepted: false, conversasCanceladas: true });
    // Ligar de novo e desligar em todos: liga/desliga quantas vezes quiser.
    expect((await owner.put(`/api/channels/${A}/aquecimento/risco`, { riskAccepted: true, confirm: true })).status).toBe(200);
    const off = await owner.put(`/api/channels/${B}/aquecimento/risco`, { riskAccepted: false, todos: true });
    expect(off.status).toBe(200);
    expect((await prisma.warmupConfig.findMany({ where: { channelId: { in: [A, B] } } })).some((c) => c.riskAccepted)).toBe(false);
    await prisma.warmupConfig.updateMany({ where: { channelId: { in: [A, B] } }, data: { nextAt: null } });
    const t = await tickAquecimento(amanha(11));
    expect(t.filter((x) => x.acao === 'iniciada')).toHaveLength(0);
  });

  it('taxa de resposta: resposta que chega por LID (Baileys 7) conta para o disparo feito pelo número', async () => {
    const C = (await owner.post('/api/channels', { name: 'Forza C' })).body.id as string;
    const sc = mockSock('5511955540003');
    await prisma.channel.update({ where: { id: C }, data: { status: 'CONNECTED', displayPhone: '+5511955540003' } });
    qrManager.attachForTests(C, sc.sock, 'CONNECTED');
    const pn = '5511955549876', lid = '209876543210987';
    const contato = await prisma.contact.create({ data: { orgId: org(), waId: pn, phone: `+${pn}` } });
    const conv = await prisma.conversation.create({ data: { orgId: org(), contactId: contato.id, channelId: C } });
    const t0 = new Date(Date.now() - 3600e3);
    await prisma.message.create({ data: { orgId: org(), conversationId: conv.id, channelId: C, direction: 'OUT', sender: 'bot', type: 'text', body: 'Oi! Promoção', status: 'DELIVERED', bulk: true, createdAt: t0, waMessageId: `B${uniq()}` } });
    // O cliente responde, mas a mensagem chega só com o LID (sem remoteJidAlt e sem mapeamento conhecido na hora).
    const raw = { key: { remoteJid: `${lid}@lid`, fromMe: false, id: `LIDR${uniq()}` }, message: { conversation: 'Tenho interesse' }, messageTimestamp: Math.floor(Date.now() / 1000), pushName: 'Cliente' } as unknown as WAMessage;
    expect(await handleQrMessage(C, raw)).toBe('ok');
    expect(await prisma.contact.count({ where: { orgId: org(), waId: `${lid}@lid` } })).toBe(1); // virou outro contato
    // Antes da v1.64.1 isto dava 0 de resposta. Sem mapeamento ainda: não dá para ligar os dois.
    expect((await owner.get(`/api/channels/${C}/saude`)).body.numeros).toMatchObject({ conversas7d: 1, responderam7d: 0 });
    // O Baileys aprende o par LID↔número (fica no estado do canal): a resposta passa a contar.
    const { state } = await useDbAuthState(C);
    await state.keys.set({ 'lid-mapping': { [pn]: lid, [`${lid}_reverse`]: pn } } as never);
    expect((await owner.get(`/api/channels/${C}/saude`)).body.numeros).toMatchObject({ conversas7d: 1, responderam7d: 1 });
  });

  it('taxa de resposta: resposta normal na mesma conversa conta (antes o filtro de auto-resposta descartava error = NULL → 0%)', async () => {
    const E = (await owner.post('/api/channels', { name: 'Forza E' })).body.id as string;
    await prisma.channel.update({ where: { id: E }, data: { status: 'CONNECTED', displayPhone: '+5511955540005' } });
    qrManager.attachForTests(E, mockSock('5511955540005').sock, 'CONNECTED');
    const pn = '5511955542222';
    const contato = await prisma.contact.create({ data: { orgId: org(), waId: pn, phone: `+${pn}` } });
    const conv = await prisma.conversation.create({ data: { orgId: org(), contactId: contato.id, channelId: E } });
    await prisma.message.create({ data: { orgId: org(), conversationId: conv.id, channelId: E, direction: 'OUT', sender: 'bot', type: 'text', body: 'Oi!', status: 'DELIVERED', bulk: true, createdAt: new Date(Date.now() - 3600e3), waMessageId: `B${uniq()}` } });
    const raw = { key: { remoteJid: `${pn}@s.whatsapp.net`, fromMe: false, id: `PNE${uniq()}` }, message: { conversation: 'Pode me mandar o valor?' }, messageTimestamp: Math.floor(Date.now() / 1000) } as unknown as WAMessage;
    expect(await handleQrMessage(E, raw)).toBe('ok');
    const inMsg = await prisma.message.findFirstOrThrow({ where: { channelId: E, direction: 'IN' } });
    expect(inMsg.conversationId).toBe(conv.id);
    expect(inMsg.error).toBeNull();
    expect((await owner.get(`/api/channels/${E}/saude`)).body.numeros).toMatchObject({ conversas7d: 1, responderam7d: 1 });
  });

  it('taxa de resposta: resposta em conversa nova (a do disparo foi encerrada) também conta', async () => {
    const D = (await owner.post('/api/channels', { name: 'Forza D' })).body.id as string;
    await prisma.channel.update({ where: { id: D }, data: { status: 'CONNECTED', displayPhone: '+5511955540004' } });
    qrManager.attachForTests(D, mockSock('5511955540004').sock, 'CONNECTED');
    const pn = '5511955541111';
    const contato = await prisma.contact.create({ data: { orgId: org(), waId: pn, phone: `+${pn}` } });
    const conv = await prisma.conversation.create({ data: { orgId: org(), contactId: contato.id, channelId: D, status: 'CLOSED' } });
    await prisma.message.create({ data: { orgId: org(), conversationId: conv.id, channelId: D, direction: 'OUT', sender: 'bot', type: 'text', body: 'Oi!', status: 'DELIVERED', bulk: true, createdAt: new Date(Date.now() - 3600e3), waMessageId: `B${uniq()}` } });
    const raw = { key: { remoteJid: `${pn}@s.whatsapp.net`, fromMe: false, id: `PNR${uniq()}` }, message: { conversation: 'Oi, quero saber mais' }, messageTimestamp: Math.floor(Date.now() / 1000) } as unknown as WAMessage;
    expect(await handleQrMessage(D, raw)).toBe('ok');
    expect(await prisma.conversation.count({ where: { contactId: contato.id, channelId: D } })).toBe(2);
    expect((await owner.get(`/api/channels/${D}/saude`)).body.numeros).toMatchObject({ conversas7d: 1, responderam7d: 1 });
  });

  it('quedas: reconexão automática dentro do prazo não conta; queda que não volta conta', async () => {
    setToleranciaReconexaoMs(80);
    const antes = await prisma.channelHealthEvent.count({ where: { channelId: A, type: 'desconexao' } });
    registrarQueda(A, 'desconexao', 'Stream Errored (unknown) (código 500)');
    expect(quedasPendentesParaTestes()).toBe(1);
    marcarReconectado(A); // voltou sozinho em segundos
    await esperar(200);
    expect(await prisma.channelHealthEvent.count({ where: { channelId: A, type: 'desconexao' } })).toBe(antes);
    registrarQueda(A, 'desconexao', 'Conexão perdida (código 428)');
    await esperar(300);
    expect(await prisma.channelHealthEvent.count({ where: { channelId: A, type: 'desconexao' } })).toBe(antes + 1);
    // Restrição conta na hora.
    const r0 = await prisma.channelHealthEvent.count({ where: { channelId: A, type: 'restricao' } });
    registrarQueda(A, 'restricao', 'Sessão inválida (código 403)');
    await esperar(100);
    expect(await prisma.channelHealthEvent.count({ where: { channelId: A, type: 'restricao' } })).toBe(r0 + 1);
    setToleranciaReconexaoMs(null);
  });
});
