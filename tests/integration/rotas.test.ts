/** v1.62.0 — MCK ROTAS: cadastros, rota com paradas, execução pelo motorista, isolamento e permissões. */
import { describe, it, expect, beforeAll } from 'vitest';
import { registerClient, Client, prisma } from '../helpers.js';

const B = '/api/rotas';
describe('MCK ROTAS (v1.62.0)', () => {
  let dono: Client;
  let veiculo: any, motorista: any, origem: any, destino: any;
  beforeAll(async () => {
    // v1.62.0: MCK ROTAS é produto próprio; a empresa se cadastra pelo MCK ROTAS (já começa o teste grátis).
    dono = await registerClient({ app: 'rotas' });
    veiculo = (await dono.post(`${B}/veiculos`, { placa: 'abc-1d23', modelo: 'Fiorino', tipo: 'UTILITARIO', hodometro: 50000, licenciamentoVence: '2020-01-01' })).body;
    motorista = (await dono.post(`${B}/motoristas`, { nome: 'João Motorista', cnhVence: '2099-01-01' })).body;
    origem = (await dono.post(`${B}/locais`, { nome: 'Distribuidora X', papel: 'ORIGEM', endereco: 'Rua A, 10', cidade: 'Osasco', uf: 'sp' })).body;
    destino = (await dono.post(`${B}/locais`, { nome: 'Mercado Y', papel: 'DESTINO', endereco: 'Rua B, 20' })).body;
  });

  it('cadastros com validação', async () => {
    expect(veiculo.placa).toBe('ABC1D23');
    expect(origem.uf).toBe('SP');
    expect((await dono.post(`${B}/veiculos`, { placa: 'ABC1D23' })).status).toBe(400); // repetida
    expect((await dono.post(`${B}/veiculos`, { placa: '12345' })).status).toBe(400);
    expect((await dono.post(`${B}/motoristas`, { nome: 'X', cnhVence: '2026-02-30' })).status).toBe(400);
  });

  it('cria rota com paradas, executa e calcula km com alerta', async () => {
    const c = await dono.post(`${B}/rotas`, { data: '2026-11-30', veiculoId: veiculo.id, motoristaId: motorista.id, kmPrevisto: 120, kmLimite: 130, freteCents: 35000,
      paradas: [{ tipo: 'COLETA', localId: origem.id, quantidade: 10, unidade: 'cx', notaFiscal: '123' }, { tipo: 'ENTREGA', localId: destino.id, quantidade: 10 }] });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ numero: 1, status: 'ATRIBUIDA' });
    expect(c.body.paradas.map((p: any) => p.nome)).toEqual(['Distribuidora X', 'Mercado Y']);
    expect(c.body.paradas[0].endereco).toBe('Rua A, 10, Osasco, SP');
    const id = c.body.id;
    expect((await dono.post(`${B}/rotas/${id}/paradas/${c.body.paradas[0].id}/registrar`, { status: 'FEITA' })).status).toBe(400); // não iniciada
    expect((await dono.post(`${B}/rotas/${id}/iniciar`, {})).status).toBe(400); // sem hodômetro
    expect((await dono.post(`${B}/rotas/${id}/iniciar`, { hodometro: 50000 })).body.status).toBe('EM_ANDAMENTO');
    expect((await dono.post(`${B}/rotas/${id}/paradas/${c.body.paradas[0].id}/registrar`, { status: 'FEITA' })).body.quantidadeFeita).toBe(10);
    expect((await dono.post(`${B}/rotas/${id}/paradas/${c.body.paradas[1].id}/registrar`, { status: 'PARCIAL', quantidadeFeita: 12, ocorrencia: 'x' })).status).toBe(400);
    expect((await dono.post(`${B}/rotas/${id}/paradas/${c.body.paradas[1].id}/registrar`, { status: 'FEITA', recebedor: 'Ana' })).status).toBe(200);
    expect((await dono.post(`${B}/rotas/${id}/concluir`, { hodometro: 49000 })).status).toBe(400);
    const f = await dono.post(`${B}/rotas/${id}/concluir`, { hodometro: 50140 });
    expect(f.body).toMatchObject({ status: 'CONCLUIDA', kmReal: 140 });
    expect(f.body.alerta).toContain('acima do limite de 130 km');
    expect((await dono.get(`${B}/veiculos`)).body[0].hodometro).toBe(50140);
    expect((await dono.put(`${B}/rotas/${id}`, { contratante: 'z' })).status).toBe(400); // concluída
    expect((await dono.del(`${B}/veiculos/${veiculo.id}`)).status).toBe(400); // tem rota
  });

  it('pendência na conclusão vira ocorrência; cancelamento exige motivo', async () => {
    const r = (await dono.post(`${B}/rotas`, { data: '2026-11-30', paradas: [{ tipo: 'ENTREGA', nome: 'Cliente avulso' }] })).body;
    expect(r.status).toBe('PLANEJADA');
    await dono.post(`${B}/rotas/${r.id}/iniciar`, { hodometro: 1 });
    expect((await dono.post(`${B}/rotas/${r.id}/concluir`, { hodometro: 5 })).body.status).toBe('OCORRENCIA');
    const r2 = (await dono.post(`${B}/rotas`, { data: '2026-11-30' })).body;
    expect((await dono.post(`${B}/rotas/${r2.id}/cancelar`, {})).status).toBe(400);
    expect((await dono.post(`${B}/rotas/${r2.id}/cancelar`, { motivo: 'cliente desistiu' })).body.status).toBe('CANCELADA');
    expect((await dono.post(`${B}/rotas`, { data: '2026-11-30', paradas: [{ tipo: 'ENTREGA' }] })).status).toBe(400);
  });

  it('salário bruto vira descontos (INSS, IR, FGTS) só para o gestor', async () => {
    const m = (await dono.post(`${B}/motoristas`, { nome: 'Carla CLT', salarioCents: 300000, dependentes: 1 })).body;
    const l = (await dono.get(`${B}/motoristas`)).body.motoristas.find((x: any) => x.id === m.id);
    expect(l.folha).toMatchObject({ brutoCents: 300000, inssCents: 24860, irrfCents: 0, fgtsCents: 24000, liquidoCents: 275140 });
    expect(l.pagamentos).toEqual([{ dia: 5, valorCents: 275140, tipo: 'SALARIO' }]);
    await dono.put(`${B}/motoristas/${m.id}`, { adiantamentoPct: 40, adiantamentoDia: 20, pagamentoDia: 5 });
    const l2 = (await dono.get(`${B}/motoristas`)).body.motoristas.find((x: any) => x.id === m.id);
    expect(l2.pagamentos).toEqual([{ dia: 20, valorCents: 120000, tipo: 'ADIANTAMENTO' }, { dia: 5, valorCents: 155140, tipo: 'SALDO' }]);
  });

  it('painel mostra vencimentos e totais', async () => {
    const r = await dono.get(`${B}/resumo`);
    expect(r.status).toBe(200);
    expect(r.body.vencimentos[0]).toMatchObject({ o: 'Licenciamento', quem: 'ABC1D23' });
  });

  it('isolamento entre empresas', async () => {
    const outra = await registerClient({ app: 'rotas' });
    expect((await outra.get(`${B}/veiculos`)).body).toEqual([]);
    const r = (await dono.get(`${B}/rotas`)).body[0];
    expect((await outra.get(`${B}/rotas/${r.id}`)).status).toBe(404);
    expect((await outra.put(`${B}/veiculos/${veiculo.id}`, { modelo: 'x' })).status).toBe(404);
    expect((await outra.post(`${B}/rotas`, { data: '2026-11-30', veiculoId: veiculo.id })).status).toBe(400);
    expect((await outra.post(`${B}/rotas`, { data: '2026-11-30', paradas: [{ tipo: 'COLETA', localId: origem.id }] })).status).toBe(400);
  });

  it('motorista (funcionário) vê e executa só as rotas dele; não altera cadastros', async () => {
    const func = await registerClient();
    const mem = await prisma.membership.create({ data: { userId: func.me.user.id, orgId: dono.me.org.id, role: 'AGENT' } });
    const sw = await func.post('/api/auth/switch-org', { orgId: dono.me.org.id });
    if (sw.body.csrfToken) func.csrf = sw.body.csrfToken;
    // v1.62.0: acesso "tudo" do funcionário não inclui o MCK ROTAS; só quem o gestor libera em Equipe.
    expect((await func.get(`${B}/rotas`)).status).toBe(403);
    await prisma.membership.update({ where: { id: mem.id }, data: { modules: JSON.stringify(['inbox', 'rotas']) } });
    expect((await func.get(`${B}/rotas`)).body).toEqual([]); // sem cadastro de motorista ligado
    const m2 = (await dono.post(`${B}/motoristas`, { nome: 'Pedro', userId: func.me.user.id })).body;
    expect((await dono.post(`${B}/motoristas`, { nome: 'Outro', userId: func.me.user.id })).status).toBe(400);
    const minha = (await dono.post(`${B}/rotas`, { data: '2026-12-01', motoristaId: m2.id, paradas: [{ tipo: 'ENTREGA', nome: 'Loja Z' }] })).body;
    const lista = (await func.get(`${B}/rotas`)).body;
    expect(lista.map((r: any) => r.id)).toEqual([minha.id]);
    const deOutro = (await dono.get(`${B}/rotas`)).body.find((r: any) => r.id !== minha.id);
    expect((await func.get(`${B}/rotas/${deOutro.id}`)).status).toBe(404);
    expect((await func.post(`${B}/rotas/${minha.id}/iniciar`, { hodometro: 10 })).body.status).toBe('EM_ANDAMENTO');
    expect((await func.post(`${B}/veiculos`, { placa: 'XYZ9A99' })).status).toBe(403);
    expect((await func.post(`${B}/rotas/${minha.id}/cancelar`, { motivo: 'teste' })).status).toBe(403);
    expect((await func.get(`${B}/resumo`)).body.freteMesCents).toBe(0);
    expect((await func.get(`${B}/motoristas`)).body.motoristas.every((x: any) => x.salarioCents === null && !x.folha)).toBe(true);
  });
});
