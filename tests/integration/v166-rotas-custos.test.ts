/** v1.66.0 — MCK ROTAS: custos e lucro por rota, totais do mês no painel, editar rota concluída (gestor, auditado) e isolamento. */
import { describe, it, expect, beforeAll } from 'vitest';
import { registerClient, Client, prisma } from '../helpers.js';

const B = '/api/rotas';
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('MCK ROTAS v1.66.0: custos, lucro e editar rota concluída', () => {
  let dono: Client; let hoje: string; let rota: any;
  beforeAll(async () => {
    dono = await registerClient({ app: 'rotas' });
    hoje = (await dono.get(`${B}/resumo`)).body.hoje;
    rota = (await dono.post(`${B}/rotas`, { data: hoje, freteCents: 35000, paradas: [{ tipo: 'COLETA', nome: 'Coleta A', endereco: 'Rua A, 1' }, { tipo: 'ENTREGA', nome: 'Cliente B', endereco: 'Rua B, 2' }] })).body;
  });

  it('rota sem custos: lucro = frete; custos gravados na criação e em andamento', async () => {
    expect(rota).toMatchObject({ freteCents: 35000, combustivelCents: 0, pedagioCents: 0, outrosCustosCents: 0, custosCents: 0, lucroCents: 35000 });
    const r2 = (await dono.post(`${B}/rotas`, { data: hoje, freteCents: 10000, combustivelCents: 3000, outrosCustosCents: 500, outrosCustosDescricao: 'estacionamento', paradas: [{ tipo: 'ENTREGA', nome: 'X' }] })).body;
    expect(r2).toMatchObject({ custosCents: 3500, lucroCents: 6500, outrosCustosDescricao: 'estacionamento' });
    expect((await dono.post(`${B}/rotas`, { data: hoje, pedagioCents: -1 })).status).toBe(400);
    await dono.post(`${B}/rotas/${r2.id}/iniciar`, { hodometro: 0 });
    const u = await dono.put(`${B}/rotas/${r2.id}`, { pedagioCents: 1300 });
    expect(u.status, JSON.stringify(u.body)).toBe(200);
    expect(u.body).toMatchObject({ custosCents: 4800, lucroCents: 5200 });
    await dono.post(`${B}/rotas/${r2.id}/cancelar`, { motivo: 'teste de custos' }); // cancelada não entra nos totais
  });

  it('rota concluída: PUT normal continua bloqueado; "Editar" do gestor altera frete, custos e paradas e audita', async () => {
    await dono.post(`${B}/rotas/${rota.id}/iniciar`, { hodometro: 0 });
    for (const p of rota.paradas) await dono.post(`${B}/rotas/${rota.id}/paradas/${p.id}/registrar`, { status: 'FEITA' });
    expect((await dono.post(`${B}/rotas/${rota.id}/concluir`, { hodometro: 0 })).body.status).toBe('CONCLUIDA');
    expect((await dono.put(`${B}/rotas/${rota.id}`, { combustivelCents: 21000 })).status).toBe(400);
    const e = await dono.put(`${B}/rotas/${rota.id}/finalizada`, { combustivelCents: 21000, pedagioCents: 1300, paradas: [{ id: rota.paradas[1].id, recebedor: 'Ana', notaFiscal: '555' }] });
    expect(e.status).toBe(200);
    expect(e.body).toMatchObject({ status: 'CONCLUIDA', freteCents: 35000, custosCents: 22300, lucroCents: 12700 });
    expect(e.body.paradas[1]).toMatchObject({ recebedor: 'Ana', notaFiscal: '555', status: 'FEITA' });
    expect((await dono.put(`${B}/rotas/${rota.id}/finalizada`, { paradas: [{ id: 'nao-existe' }] })).status).toBe(400);
    expect((await dono.put(`${B}/rotas/${rota.id}/finalizada`, { paradas: [{ id: rota.paradas[0].id, nome: '', endereco: '' }] })).status).toBe(400);
    let log: any = null;
    for (let i = 0; i < 20 && !log; i++) { log = await prisma.auditLog.findFirst({ where: { orgId: dono.me.org.id, action: 'erp.rotas.rota.editar_concluida', entityId: rota.id } }); if (!log) await espera(50); }
    expect(log).toBeTruthy();
    const meta = JSON.stringify(log.meta ?? log);
    expect(meta).toContain('combustivelCents');
    expect(meta).toContain('recebedor');
    // rota ainda não concluída não usa este caminho
    const aberta = (await dono.post(`${B}/rotas`, { data: hoje })).body;
    expect((await dono.put(`${B}/rotas/${aberta.id}/finalizada`, { freteCents: 1 })).status).toBe(400);
    await dono.del(`${B}/rotas/${aberta.id}`);
  });

  it('painel: frete, custos e lucro do mês (gestor)', async () => {
    const r = (await dono.get(`${B}/resumo`)).body;
    expect(r).toMatchObject({ freteMesCents: 35000, custosMesCents: 22300, lucroMesCents: 12700, combustivelMesCents: 21000, pedagioMesCents: 1300, outrosMesCents: 0 });
  });

  it('isolamento: outra empresa não edita nem vê; motorista não usa "Editar" de rota concluída', async () => {
    const outra = await registerClient({ app: 'rotas' });
    expect((await outra.put(`${B}/rotas/${rota.id}/finalizada`, { freteCents: 1 })).status).toBe(404);
    expect((await outra.get(`${B}/resumo`)).body).toMatchObject({ freteMesCents: 0, custosMesCents: 0, lucroMesCents: 0 });
    const func = await registerClient();
    await prisma.membership.create({ data: { userId: func.me.user.id, orgId: dono.me.org.id, role: 'AGENT', modules: JSON.stringify(['rotas']) } });
    const sw = await func.post('/api/auth/switch-org', { orgId: dono.me.org.id });
    if (sw.body.csrfToken) func.csrf = sw.body.csrfToken;
    await dono.post(`${B}/motoristas`, { nome: 'Motorista Teste', userId: func.me.user.id });
    expect((await func.put(`${B}/rotas/${rota.id}/finalizada`, { freteCents: 1 })).status).toBe(403);
    expect((await func.get(`${B}/resumo`)).body).toMatchObject({ freteMesCents: 0, custosMesCents: 0, lucroMesCents: 0 });
    expect((await dono.get(`${B}/rotas/${rota.id}`)).body.freteCents).toBe(35000);
  });
});
