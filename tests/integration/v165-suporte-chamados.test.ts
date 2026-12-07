import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { registerClient, loginClient, Client, prisma, uniq } from '../helpers.js';
import { outbox } from '../../server/lib/mailer.js';
import { qrManager } from '../../server/whatsapp/qr/manager.js';
import { setSuporteSendersForTests } from '../../server/suporte/service.js';

const PASS = 'senhaSegura123';
const SUPER = 'suporte-master@teste.dev';

describe('v1.65.0 — Suporte: chamados com relatório', () => {
  let master: Client;
  let empresaA: Awaited<ReturnType<typeof registerClient>>;
  let empresaB: Awaited<ReturnType<typeof registerClient>>;
  const antes = process.env.SUPERADMIN_EMAILS;

  beforeAll(async () => {
    process.env.SUPERADMIN_EMAILS = SUPER;
    const email = `${uniq('sup')}@teste.dev`;
    const first = await registerClient({ email });
    await prisma.user.update({ where: { id: first.me.user.id }, data: { isSuperAdmin: true } });
    master = (await loginClient(email, PASS)).c;
    empresaA = await registerClient({ name: 'Cliente A' });
    empresaB = await registerClient();
  });
  afterAll(async () => {
    process.env.SUPERADMIN_EMAILS = antes;
    setSuporteSendersForTests({ email: null, whatsapp: null });
    qrManager.resetForTests();
    await prisma.platformSettings.updateMany({ data: { suporteChannelId: null, suporteEmailsExtras: '[]' } });
  });
  afterEach(() => setSuporteSendersForTests({ email: null, whatsapp: null }));

  const abrir = (c: Client, motivo = 'IA parou de responder') =>
    c.post('/api/suporte/chamados', { solicitanteNome: 'Fulana de Tal', solicitanteWhatsapp: '(11) 90000-0001', solicitanteEmail: 'fulana@teste.dev', motivo });

  it('padrão do formulário vem do usuário logado', async () => {
    const r = await empresaA.get('/api/suporte/padrao');
    expect(r.status).toBe(200);
    expect(r.body.solicitanteNome).toBe('Cliente A');
    expect(r.body.solicitanteEmail).toBe(empresaA.signup.email);
  });

  it('abre chamado com protocolo sequencial global e avisa o Master por e-mail (SUPERADMIN_EMAILS + extras)', async () => {
    expect((await master.put('/api/master/suporte/config', { emailsExtras: ['extra1@teste.dev', 'EXTRA1@teste.dev'] })).status).toBe(200);
    outbox.length = 0;
    const r1 = await abrir(empresaA);
    const r2 = await abrir(empresaB, 'Dúvida no ERP');
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r2.body.protocolo).toBe(r1.body.protocolo + 1);
    expect(r1.body.protocoloLabel).toMatch(/^#\d{4,}$/);
    expect(r1.body.status).toBe('ABERTO');
    await new Promise((ok) => setTimeout(ok, 50));
    const avisos = outbox.filter((m) => m.kind === 'suporte_novo' && m.subject.includes(r1.body.protocoloLabel));
    expect(avisos.map((m) => m.to).sort()).toEqual(['extra1@teste.dev', SUPER]);
    expect(avisos[0].subject).toBe(`[MCK Suporte] Chamado ${r1.body.protocoloLabel} aberto - ${empresaA.me.org.name}`);
    expect(avisos[0].text).toContain('IA parou de responder');
    const aud = await prisma.auditLog.findFirst({ where: { action: 'suporte.chamado.aberto', entityId: r1.body.id } });
    expect(aud).toBeTruthy();
  });

  it('e-mails extras: no máximo 5 e validados', async () => {
    expect((await master.put('/api/master/suporte/config', { emailsExtras: ['nao-e-email'] })).status).toBe(400);
    expect((await master.put('/api/master/suporte/config', { emailsExtras: ['a1@teste.dev', 'a2@teste.dev', 'a3@teste.dev', 'a4@teste.dev', 'a5@teste.dev', 'a6@teste.dev'] })).status).toBe(400);
    expect((await master.put('/api/master/suporte/config', { emailsExtras: [] })).status).toBe(200);
  });

  it('isolamento: empresa só vê e escreve nos próprios chamados', async () => {
    const a = await abrir(empresaA);
    const listaB = await empresaB.get('/api/suporte/chamados');
    expect(listaB.body.items.some((c: any) => c.id === a.body.id)).toBe(false);
    expect((await empresaB.get(`/api/suporte/chamados/${a.body.id}`)).status).toBe(404);
    expect((await empresaB.post(`/api/suporte/chamados/${a.body.id}/mensagens`, { texto: 'oi' })).status).toBe(404);
    const msg = await empresaA.post(`/api/suporte/chamados/${a.body.id}/mensagens`, { texto: 'Mais detalhes' });
    expect(msg.status).toBe(201);
    expect(msg.body.mensagens.at(-1)).toMatchObject({ autor: 'CLIENTE', texto: 'Mais detalhes' });
    expect(msg.body.descricaoIncidente).toBeUndefined(); // campos internos só no Master
  });

  it('Master só para superadmin', async () => {
    for (const url of ['/api/master/suporte/chamados', '/api/master/suporte/contador', '/api/master/suporte/config']) {
      expect((await empresaA.get(url)).status).toBe(403);
    }
    const a = await abrir(empresaA);
    expect((await empresaA.post(`/api/master/suporte/chamados/${a.body.id}/concluir`, { diagnostico: 'x', acoesCorretivas: ['y'] })).status).toBe(403);
    expect((await empresaA.put('/api/master/suporte/config', { channelId: null })).status).toBe(403);
    const lista = await master.get('/api/master/suporte/chamados?status=ABERTO');
    expect(lista.status).toBe(200);
    expect(lista.body.contadores.abertos).toBeGreaterThan(0);
    expect(lista.body.items.every((c: any) => c.status === 'ABERTO')).toBe(true);
    const porEmpresa = await master.get(`/api/master/suporte/chamados?orgId=${empresaB.me.org.id}`);
    expect(porEmpresa.body.items.every((c: any) => c.orgId === empresaB.me.org.id)).toBe(true);
  });

  it('resposta do suporte vira "Em atendimento" e vai por e-mail ao solicitante', async () => {
    const a = await abrir(empresaA);
    outbox.length = 0;
    const r = await master.post(`/api/master/suporte/chamados/${a.body.id}/mensagens`, { texto: 'Estamos verificando.' });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('EM_ATENDIMENTO');
    expect(r.body.emailResposta.ok).toBe(true);
    expect(outbox.find((m) => m.kind === 'suporte_resposta' && m.to === 'fulana@teste.dev')?.text).toContain('Estamos verificando.');
    const visto = await empresaA.get(`/api/suporte/chamados/${a.body.id}`);
    expect(visto.body.statusLabel).toBe('Em atendimento');
    expect(visto.body.mensagens.at(-1)).toMatchObject({ autor: 'SUPORTE' });
  });

  it('concluir gera o relatório no formato, SLA correto e envia pelas 3 vias (WhatsApp pelo canal QR do suporte)', async () => {
    const a = await abrir(empresaA);
    // abertura fixa 56 min antes (15:28 → 16:24 de Brasília não importa: vale a diferença de relógio)
    const abertura = new Date(Date.now() - 56 * 60_000 - 1000);
    await prisma.suporteChamado.update({ where: { id: a.body.id }, data: { abertoEm: abertura } });
    // canal QR de OUTRA empresa (como o da MCK DESENVOLVIMENTO) escolhido no Master
    const ch = await prisma.channel.create({ data: { orgId: empresaB.me.org.id, name: 'Suporte QR', provider: 'whatsapp_qr', status: 'CONNECTED', displayPhone: '5511900009999', verifyToken: uniq('vt') } });
    const enviados: { jid: string; content: any }[] = [];
    qrManager.attachForTests(ch.id, { async sendMessage(jid: string, content: any) { enviados.push({ jid, content }); return { key: { id: uniq('W') } }; } } as any, 'CONNECTED');
    expect((await master.put('/api/master/suporte/config', { channelId: ch.id })).status).toBe(200);
    const cfg = await master.get('/api/master/suporte/config');
    expect(cfg.body.canais.find((c: any) => c.id === ch.id)).toMatchObject({ final: 'final 9999', conectado: true });
    const contatosAntes = await prisma.contact.count({ where: { orgId: empresaB.me.org.id } });

    outbox.length = 0;
    const r = await master.post(`/api/master/suporte/chamados/${a.body.id}/concluir`, {
      descricaoIncidente: '', diagnostico: 'Canal desconectado.', acoesCorretivas: ['Reconectado o canal', 'Teste de envio feito'],
    });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('CONCLUIDO');
    expect(r.body.slaMinutos).toBe(56);
    expect(r.body.slaLabel).toBe('56 minutos');
    const linhas = r.body.relatorio.split('\n');
    expect(linhas.slice(0, 2)).toEqual(['RELATÓRIO DE ATENDIMENTO TÉCNICO (CHAMADO)', 'Dados Gerais']);
    expect(linhas[2]).toBe(`Protocolo: ${a.body.protocoloLabel}`);
    expect(linhas[4]).toBe(`Empresa: ${empresaA.me.org.name}`);
    expect(linhas[5]).toBe('Solicitante: Fulana de Tal');
    expect(linhas[8]).toBe('Tempo Total de Atendimento (SLA): 56 minutos');
    expect(linhas[9]).toBe('Status: Concluído / Resolvido');
    expect(linhas.slice(10)).toEqual(['Descrição do Incidente', 'IA parou de responder', 'Diagnóstico / Causa Raiz', 'Canal desconectado.', 'Ações Corretivas Realizadas', '1. Reconectado o canal', '2. Teste de envio feito']);
    expect(r.body.resultados.chat.ok).toBe(true);
    expect(r.body.resultados.whatsapp.ok).toBe(true);
    expect(r.body.resultados.email.ok).toBe(true);
    expect(enviados).toHaveLength(1);
    expect(enviados[0].jid).toContain('5511900000001');
    expect(enviados[0].content.text).toBe(r.body.relatorio);
    expect(outbox.find((m) => m.kind === 'suporte_relatorio')?.text).toBe(r.body.relatorio);
    expect(await prisma.contact.count({ where: { orgId: empresaB.me.org.id } })).toBe(contatosAntes); // não cria contato/lead na conta do canal
    const cliente = await empresaA.get(`/api/suporte/chamados/${a.body.id}`);
    expect(cliente.body.relatorio).toBe(r.body.relatorio);
    expect(cliente.body.mensagens.at(-1)).toMatchObject({ autor: 'SUPORTE', relatorio: true });
    expect((await empresaA.post(`/api/suporte/chamados/${a.body.id}/mensagens`, { texto: 'ok' })).status).toBe(409);
    expect(await prisma.auditLog.count({ where: { action: 'master.suporte.concluido', entityId: a.body.id } })).toBe(1);
  });

  it('falha de uma via não bloqueia as outras; Reenviar registra nova tentativa', async () => {
    const a = await abrir(empresaA);
    setSuporteSendersForTests({ whatsapp: async () => ({ ok: false, erro: 'WhatsApp do suporte (QR) não conectado' }), email: async () => { throw new Error('Brevo fora do ar'); } });
    const r = await master.post(`/api/master/suporte/chamados/${a.body.id}/concluir`, { diagnostico: 'x', acoesCorretivas: ['y'] });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('CONCLUIDO');
    expect(r.body.resultados.chat.ok).toBe(true);
    expect(r.body.resultados.whatsapp).toMatchObject({ ok: false, erro: 'WhatsApp do suporte (QR) não conectado' });
    expect(r.body.resultados.email).toMatchObject({ ok: false, erro: 'Brevo fora do ar' });
    expect(r.body.envios.whatsapp.ok).toBe(false);

    setSuporteSendersForTests({ whatsapp: async () => ({ ok: true, via: 'teste' }), email: null });
    const re = await master.post(`/api/master/suporte/chamados/${a.body.id}/reenviar`, { via: 'whatsapp' });
    expect(re.status).toBe(200);
    expect(re.body.resultado).toMatchObject({ ok: true, tentativas: 2 });
    expect(re.body.envios.whatsapp.ok).toBe(true);
    const re2 = await master.post(`/api/master/suporte/chamados/${a.body.id}/reenviar`, { via: 'email' });
    expect(re2.body.resultado).toMatchObject({ ok: true, tentativas: 2 });
    expect(await prisma.auditLog.count({ where: { action: 'master.suporte.reenvio', entityId: a.body.id } })).toBe(2);
    expect((await master.post(`/api/master/suporte/chamados/${a.body.id}/concluir`, { diagnostico: 'x', acoesCorretivas: ['y'] })).status).toBe(409);
  });

  it('concluir exige diagnóstico e pelo menos uma ação', async () => {
    const a = await abrir(empresaA);
    expect((await master.post(`/api/master/suporte/chamados/${a.body.id}/concluir`, { diagnostico: '', acoesCorretivas: ['y'] })).status).toBe(400);
    expect((await master.post(`/api/master/suporte/chamados/${a.body.id}/concluir`, { diagnostico: 'x', acoesCorretivas: ['  '] })).status).toBe(400);
  });
});
