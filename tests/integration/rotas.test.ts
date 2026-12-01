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

/** v1.63.0 — coordenadas com cache no Local, geocodificar a rota e gravar a ordem (gestor e motorista, antes de iniciar). */
describe('MCK ROTAS v1.63.0: ordenar pela mais próxima', () => {
  it('geocodifica com cache, ordena e só aceita antes de iniciar', async () => {
    const { geoTeste } = await import('../../server/rotas/geocodificar.js');
    const dono = await registerClient({ app: 'rotas' });
    const coords: Record<string, [string, string]> = { 'Rua Longe': ['-23.5', '-46.0'], 'Rua Perto': ['-23.5', '-46.7'] };
    geoTeste.fetch = (url) => { const k = Object.keys(coords).find((x) => decodeURIComponent(url).includes(x)); return Promise.resolve({ ok: true, json: () => Promise.resolve(k ? [{ lat: coords[k][0], lon: coords[k][1] }] : []) }); };
    try {
      const longe = (await dono.post(`${B}/locais`, { nome: 'Longe', endereco: 'Rua Longe' })).body;
      expect(longe).toMatchObject({ lat: -23.5, lng: -46 });
      const nada = (await dono.post(`${B}/locais`, { nome: 'Sem mapa', endereco: 'Rua Desconhecida', recebeDias: 'seg, ter, sáb', recebeInicio: '08:00', recebeFim: '17:00' })).body;
      expect(nada).toMatchObject({ lat: null, recebeDias: 'SEG,TER,SAB', recebeInicio: '08:00' });
      expect(nada.geoEm).toBeTruthy();
      expect((await dono.post(`${B}/locais`, { nome: 'Hora ruim', recebeInicio: '25:00' })).status).toBe(400);
      const r = (await dono.post(`${B}/rotas`, { data: '2026-12-02', paradas: [{ tipo: 'ENTREGA', localId: longe.id }, { tipo: 'ENTREGA', localId: nada.id }, { tipo: 'ENTREGA', nome: 'Avulsa', endereco: 'Rua Perto' }] })).body;
      expect(r.paradas[0]).toMatchObject({ lat: -23.5, lng: -46 }); // herdou do Local
      const antes = geoTeste.chamadas.length;
      const g = (await dono.post(`${B}/rotas/${r.id}/geocodificar`, {})).body;
      expect(g.paradas[2]).toMatchObject({ lat: -23.5, lng: -46.7 });
      expect(g.paradas[1].lat).toBeNull();
      expect(geoTeste.chamadas.length - antes).toBe(1); // "Sem mapa" ficou no cache de falha (não repete)
      expect(g.paradas[0].fotoNf).toBeUndefined(); // fotos fora da listagem
      const ordem = [g.paradas[2].id, g.paradas[0].id, g.paradas[1].id];
      expect((await dono.post(`${B}/rotas/${r.id}/ordem`, { ids: ordem.slice(0, 2) })).status).toBe(400);
      const o = (await dono.post(`${B}/rotas/${r.id}/ordem`, { ids: ordem })).body;
      expect(o.paradas.map((p: any) => p.nome)).toEqual(['Avulsa', 'Longe', 'Sem mapa']);
      await dono.post(`${B}/rotas/${r.id}/iniciar`, { hodometro: 1 });
      // v1.63.1: em andamento, o gestor reordena as pendentes; rota encerrada, não
      expect((await dono.post(`${B}/rotas/${r.id}/ordem`, { ids: ordem })).status).toBe(200);
      await dono.post(`${B}/rotas/${r.id}/concluir`, { hodometro: 2 });
      expect((await dono.post(`${B}/rotas/${r.id}/ordem`, { ids: ordem })).status).toBe(400);
    } finally { geoTeste.fetch = null; }
  });
});

/** v1.63.0 — horário de recebimento por CNPJ: o motorista informa ao registrar e as rotas futuras mostram. */
describe('MCK ROTAS v1.63.0: horário de recebimento por CNPJ', () => {
  it('grava no Local do CNPJ (ou cria o Local) e aparece nas próximas rotas', async () => {
    const dono = await registerClient({ app: 'rotas' });
    const cnpj = '11.222.333/0001-81';
    const a = (await dono.post(`${B}/locais`, { nome: 'Loja A (filial 1)', cnpj })).body;
    const b = (await dono.post(`${B}/locais`, { nome: 'Loja A (cadastro 2)', cnpj: '11222333000181' })).body;
    const r = (await dono.post(`${B}/rotas`, { data: '2026-12-01', paradas: [{ tipo: 'ENTREGA', localId: a.id }, { tipo: 'ENTREGA', nome: 'Cliente Novo', endereco: 'Rua Nova, 1' }] })).body;
    await dono.post(`${B}/rotas/${r.id}/iniciar`, { hodometro: 10 });
    const janela = { recebeInicio: '07:00', recebeFim: '11:00', recebeDias: 'seg,ter,qua,qui,sex', recebeObs: 'doca 2' };
    expect((await dono.post(`${B}/rotas/${r.id}/paradas/${r.paradas[0].id}/registrar`, { status: 'FEITA', janela: { ...janela, recebeFim: '99:00' } })).status).toBe(400);
    expect((await dono.post(`${B}/rotas/${r.id}/paradas/${r.paradas[0].id}/registrar`, { status: 'FEITA', janela })).status).toBe(200);
    const locais = (await dono.get(`${B}/locais`)).body;
    for (const id of [a.id, b.id]) expect(locais.find((l: any) => l.id === id)).toMatchObject({ recebeInicio: '07:00', recebeFim: '11:00', recebeDias: 'SEG,TER,QUA,QUI,SEX', recebeObs: 'doca 2' });
    // parada avulsa com CNPJ novo: cria o Local e liga a parada
    expect((await dono.post(`${B}/rotas/${r.id}/paradas/${r.paradas[1].id}/registrar`, { status: 'FEITA', cnpj: '123' })).status).toBe(400);
    const p2 = (await dono.post(`${B}/rotas/${r.id}/paradas/${r.paradas[1].id}/registrar`, { status: 'FEITA', cnpj: '44.555.666/0001-77', janela: { recebeInicio: '13:00', recebeFim: '18:00' } })).body;
    const novo = (await dono.get(`${B}/locais`)).body.find((l: any) => l.id === p2.localId);
    expect(novo).toMatchObject({ nome: 'Cliente Novo', cnpj: '44555666000177', endereco: 'Rua Nova, 1', recebeInicio: '13:00', papel: 'DESTINO' });
    // rota futura mostra a janela
    const f = (await dono.post(`${B}/rotas`, { data: '2026-12-03', paradas: [{ tipo: 'ENTREGA', localId: b.id }, { tipo: 'ENTREGA', localId: novo.id }] })).body;
    expect(f.paradas[0].janela).toMatchObject({ recebeInicio: '07:00', recebeFim: '11:00' });
    expect(f.paradas[0].localCnpj).toBe('11222333000181');
    expect((await dono.get(`${B}/rotas/${f.id}`)).body.paradas[1].janela).toMatchObject({ recebeFim: '18:00' });
  });
});

/** v1.63.0 — foto da NF e do canhoto lida por IA: lê sem gravar, grava conferido, CNPJ do destinatário liga/cria o Local. */
describe('MCK ROTAS v1.63.0: NF e canhoto', () => {
  it('lê por IA (simulada), salva com fotos e liga o Local pelo CNPJ', async () => {
    const { leituraTeste, dvChaveNfe } = await import('../../server/rotas/leituraNf.js');
    const base = '35261111222333000181550010000123451' + '12345678';
    const chave = base + dvChaveNfe(base);
    const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const dono = await registerClient({ app: 'rotas' });
    const r = (await dono.post(`${B}/rotas`, { data: '2026-12-01', paradas: [{ tipo: 'ENTREGA', nome: 'Mercado sem cadastro', endereco: 'Rua C, 3' }] })).body;
    const pid = r.paradas[0].id;
    expect((await dono.get(`${B}/leitura-ia`)).body).toEqual({ disponivel: false });
    // sem chave de IA: aviso, preenchimento manual
    expect((await dono.post(`${B}/rotas/${r.id}/paradas/${pid}/ler-foto`, { tipo: 'NF', imagem: PNG })).body).toMatchObject({ ok: false, motivo: 'sem_chave' });
    expect((await dono.post(`${B}/rotas/${r.id}/paradas/${pid}/ler-foto`, { tipo: 'NF', imagem: 'data:image/png;base64,AAAA' })).status).toBe(400);
    leituraTeste.responder = () => JSON.stringify({ nfNumero: '12345', nfChave: chave, nfDestinatarioCnpj: '11.222.333/0001-81', nfDestinatarioNome: 'Mercado Y LTDA', nfValorTotal: '1.500,00' });
    try {
      const lido = (await dono.post(`${B}/rotas/${r.id}/paradas/${pid}/ler-foto`, { tipo: 'NF', imagem: PNG })).body;
      expect(lido).toMatchObject({ ok: true, campos: { nfNumero: '12345', nfSerie: '1', nfChave: chave, nfEmitenteCnpj: '11222333000181', nfValorCents: 150000 } });
      expect((await dono.get(`${B}/rotas/${r.id}`)).body.paradas[0].nfNumero).toBe(''); // ler não grava
    } finally { leituraTeste.responder = null; }
    await dono.post(`${B}/rotas/${r.id}/iniciar`, { hodometro: 1 });
    const errada = { status: 'FEITA', nf: { nfNumero: '12345', nfChave: chave.slice(0, 43) + ((Number(chave[43]) + 1) % 10) } };
    expect((await dono.post(`${B}/rotas/${r.id}/paradas/${pid}/registrar`, errada)).status).toBe(400);
    expect((await dono.post(`${B}/rotas/${r.id}/paradas/${pid}/registrar`, { status: 'FEITA', fotoNf: 'data:image/png;base64,QUJD' })).status).toBe(400); // não é imagem
    const ok = await dono.post(`${B}/rotas/${r.id}/paradas/${pid}/registrar`, {
      status: 'FEITA', fotoNf: PNG, fotoCanhoto: PNG,
      nf: { nfNumero: '12345', nfSerie: '1', nfChave: chave, nfDestinatarioCnpj: '11.222.333/0001-81', nfDestinatarioNome: 'Mercado Y LTDA', nfValorCents: 150000, nfVolumes: 3, nfPesoKg: 20.5 },
      canhoto: { canhotoRecebedor: 'Ana', canhotoDocumento: '123', canhotoDataHora: '01/12/2026 10:30', canhotoAssinado: true },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.fotoNf).toBeUndefined();
    const v = (await dono.get(`${B}/rotas/${r.id}`)).body.paradas[0];
    expect(v).toMatchObject({ nfNumero: '12345', nfChave: chave, nfDestinatarioCnpj: '11222333000181', nfValorCents: 150000, nfVolumes: 3, nfPesoKg: 20.5, canhotoRecebedor: 'Ana', canhotoAssinado: true, notaFiscal: '12345' });
    expect(v.fotoNf).toBeUndefined();
    const local = (await dono.get(`${B}/locais`)).body.find((l: any) => l.id === v.localId);
    expect(local).toMatchObject({ nome: 'Mercado Y LTDA', cnpj: '11222333000181', endereco: 'Rua C, 3' });
    const fotos = (await dono.get(`${B}/rotas/${r.id}/paradas/${pid}/fotos`)).body;
    expect(fotos.fotoNf).toMatch(/^data:image\/png;base64,/);
    expect(fotos.fotoCanhoto).toMatch(/^data:image\/png;base64,/);
    // corpo grande só nas rotas de foto: 2 MB passa; acima de 5 MB recusa; em outra rota, 2 MB é recusado (limite de 1 MB)
    const png = (mb: number) => { const b = Buffer.alloc(Math.round(mb * 1024 * 1024)); Buffer.from(PNG.split(',')[1], 'base64').copy(b); return `data:image/png;base64,${b.toString('base64')}`; };
    expect((await dono.post(`${B}/rotas/${r.id}/paradas/${pid}/registrar`, { status: 'FEITA', fotoCanhoto: png(2) })).status).toBe(200);
    expect((await dono.post(`${B}/rotas/${r.id}/paradas/${pid}/registrar`, { status: 'FEITA', fotoCanhoto: png(5.5) })).status).toBe(400);
    expect((await dono.post(`${B}/locais`, { nome: 'Grande', instrucoes: png(2) })).status).toBe(413);
    // outra empresa não vê as fotos
    const outra = await registerClient({ app: 'rotas' });
    expect((await outra.get(`${B}/rotas/${r.id}/paradas/${pid}/fotos`)).status).toBe(404);
  });
});

/** v1.63.1 — editar, adicionar, remover e reordenar paradas com a rota em andamento. */
describe('MCK ROTAS v1.63.1: paradas com a rota em andamento', () => {
  const auditoria = async (orgId: string, action: string) => {
    for (let i = 0; i < 20; i++) { const l = await prisma.auditLog.findMany({ where: { orgId, action } }); if (l.length) return l; await new Promise((ok) => setTimeout(ok, 50)); }
    return [];
  };
  it('edita parada pendente (gestor e motorista), refaz o mapa, registra na auditoria e trava as registradas', async () => {
    const { geoTeste } = await import('../../server/rotas/geocodificar.js');
    geoTeste.fetch = (url) => Promise.resolve({ ok: true, json: () => Promise.resolve(decodeURIComponent(url).includes('Rua Certa') ? [{ lat: '-23.55', lon: '-46.64' }] : []) });
    try {
      const dono = await registerClient({ app: 'rotas' });
      const func = await registerClient();
      await prisma.membership.create({ data: { userId: func.me.user.id, orgId: dono.me.org.id, role: 'AGENT', modules: JSON.stringify(['rotas']) } });
      const sw = await func.post('/api/auth/switch-org', { orgId: dono.me.org.id });
      if (sw.body.csrfToken) func.csrf = sw.body.csrfToken;
      const mot = (await dono.post(`${B}/motoristas`, { nome: 'Rafa', userId: func.me.user.id })).body;
      const r = (await dono.post(`${B}/rotas`, { data: '2026-12-01', motoristaId: mot.id, paradas: [
        { tipo: 'COLETA', nome: 'Depósito', endereco: 'Rua Zero, 1' },
        { tipo: 'ENTREGA', nome: 'Cliente A', endereco: 'Rua Errada, 9' },
        { tipo: 'ENTREGA', nome: 'Rua Itapetininga 144' },
      ] })).body;
      const [p1, p2, p3] = r.paradas;
      // antes de iniciar, a edição avulsa também funciona; a validação vale
      expect((await dono.put(`${B}/rotas/${r.id}/paradas/${p2.id}`, { nome: '', endereco: '' })).status).toBe(400);
      expect((await func.post(`${B}/rotas/${r.id}/iniciar`, { hodometro: 100 })).body.status).toBe('EM_ANDAMENTO');
      expect((await func.post(`${B}/rotas/${r.id}/paradas/${p1.id}/registrar`, { status: 'FEITA' })).status).toBe(200);
      // gestor corrige o endereço da parada 2: geocodifica de novo
      const e = await dono.put(`${B}/rotas/${r.id}/paradas/${p2.id}`, { endereco: 'Rua Certa, 50', cidade: 'São Paulo', uf: 'sp', cep: '01020-000', observacao: 'doca 3', tipo: 'PARADA' });
      expect(e.status).toBe(200);
      expect(e.body.paradas[1]).toMatchObject({ endereco: 'Rua Certa, 50', cidade: 'São Paulo', uf: 'SP', cep: '01020-000', observacao: 'doca 3', tipo: 'PARADA', lat: -23.55, lng: -46.64, status: 'PENDENTE' });
      // motorista também corrige (rota dele), inclusive pausada; endereço sem mapa não quebra
      expect((await func.post(`${B}/rotas/${r.id}/pausar`)).body.status).toBe('PAUSADA');
      const m = await func.put(`${B}/rotas/${r.id}/paradas/${p3.id}`, { nome: 'Loja Centro', endereco: 'Rua Itapetininga, 144', cidade: 'São Paulo' });
      expect(m.status).toBe(200);
      expect(m.body.paradas[2]).toMatchObject({ nome: 'Loja Centro', endereco: 'Rua Itapetininga, 144', lat: null });
      // parada já registrada fica travada; outra empresa e parada inexistente não passam
      expect((await dono.put(`${B}/rotas/${r.id}/paradas/${p1.id}`, { nome: 'X' })).status).toBe(400);
      expect((await dono.put(`${B}/rotas/${r.id}/paradas/nao-existe`, { nome: 'X' })).status).toBe(404);
      const outra = await registerClient({ app: 'rotas' });
      expect((await outra.put(`${B}/rotas/${r.id}/paradas/${p2.id}`, { nome: 'X' })).status).toBe(404);
      // Local (CNPJ): liga a um Local de outra empresa não; por CNPJ cria o Local e liga
      const alheio = (await outra.post(`${B}/locais`, { nome: 'Alheio', endereco: 'Rua K, 1' })).body;
      expect((await dono.put(`${B}/rotas/${r.id}/paradas/${p3.id}`, { localId: alheio.id })).status).toBe(400);
      expect((await dono.put(`${B}/rotas/${r.id}/paradas/${p3.id}`, { cnpj: '123' })).status).toBe(400);
      const c = (await dono.put(`${B}/rotas/${r.id}/paradas/${p3.id}`, { cnpj: '11.222.333/0001-81' })).body;
      const local = (await dono.get(`${B}/locais`)).body.find((l: any) => l.id === c.paradas[2].localId);
      expect(local).toMatchObject({ cnpj: '11222333000181', nome: 'Loja Centro' });
      expect(c.paradas[2].localCnpj).toBe('11222333000181');
      // auditoria: quem alterou e o que mudou
      const logs = await auditoria(dono.me.org.id, 'erp.rotas.parada.editar');
      expect(logs.length).toBeGreaterThanOrEqual(3);
      const doMotorista = logs.find((l) => l.userId === func.me.user.id && l.entityId === p3.id);
      expect(JSON.parse(doMotorista!.meta).depois.campos).toEqual(expect.arrayContaining(['nome', 'endereco', 'cidade']));
      // concluída: nada muda
      await func.post(`${B}/rotas/${r.id}/iniciar`, {});
      await func.post(`${B}/rotas/${r.id}/concluir`, { hodometro: 120 });
      expect((await dono.put(`${B}/rotas/${r.id}/paradas/${p2.id}`, { nome: 'X' })).status).toBe(400);
      expect((await dono.post(`${B}/rotas/${r.id}/paradas`, { tipo: 'ENTREGA', nome: 'Nova' })).status).toBe(400);
    } finally { geoTeste.fetch = null; }
  });

  it('gestor adiciona, remove e reordena pendentes; motorista não', async () => {
    const dono = await registerClient({ app: 'rotas' });
    const func = await registerClient();
    await prisma.membership.create({ data: { userId: func.me.user.id, orgId: dono.me.org.id, role: 'AGENT', modules: JSON.stringify(['rotas']) } });
    const sw = await func.post('/api/auth/switch-org', { orgId: dono.me.org.id });
    if (sw.body.csrfToken) func.csrf = sw.body.csrfToken;
    const mot = (await dono.post(`${B}/motoristas`, { nome: 'Rafa', userId: func.me.user.id })).body;
    const loja = (await dono.post(`${B}/locais`, { nome: 'Loja L', endereco: 'Rua L, 5', cidade: 'Osasco', uf: 'SP' })).body;
    const r = (await dono.post(`${B}/rotas`, { data: '2026-12-01', motoristaId: mot.id, paradas: ['A', 'B', 'C', 'D'].map((n) => ({ tipo: 'ENTREGA', nome: n, endereco: `Rua ${n}, 1` })) })).body;
    const id = (n: string, rr: any) => rr.paradas.find((p: any) => p.nome === n).id;
    await dono.post(`${B}/rotas/${r.id}/iniciar`, { hodometro: 1 });
    await dono.post(`${B}/rotas/${r.id}/paradas/${id('B', r)}/registrar`, { status: 'FEITA' });
    // adicionar (gestor): vai para o fim; com Local herda nome/endereço
    expect((await func.post(`${B}/rotas/${r.id}/paradas`, { tipo: 'ENTREGA', nome: 'X' })).status).toBe(403);
    expect((await dono.post(`${B}/rotas/${r.id}/paradas`, { tipo: 'ENTREGA' })).status).toBe(400);
    const a = await dono.post(`${B}/rotas/${r.id}/paradas`, { tipo: 'COLETA', localId: loja.id });
    expect(a.status).toBe(201);
    expect(a.body.paradas.at(-1)).toMatchObject({ seq: 5, nome: 'Loja L', endereco: 'Rua L, 5, Osasco, SP', status: 'PENDENTE' });
    // reordenar só as pendentes, nas mesmas posições; B (feita) não sai do lugar
    const pend = ['E', 'D', 'C', 'A'].map((n) => (n === 'E' ? id('Loja L', a.body) : id(n, a.body)));
    expect((await func.post(`${B}/rotas/${r.id}/ordem`, { ids: pend })).status).toBe(403);
    expect((await dono.post(`${B}/rotas/${r.id}/ordem`, { ids: [...pend, id('B', a.body)] })).status).toBe(400); // inclui registrada
    const o = (await dono.post(`${B}/rotas/${r.id}/ordem`, { ids: pend })).body;
    expect(o.paradas.map((p: any) => `${p.seq}${p.nome}`)).toEqual(['1Loja L', '2B', '3D', '4C', '5A']);
    // remover (gestor, só pendente): as seguintes sobem
    expect((await func.del(`${B}/rotas/${r.id}/paradas/${id('C', o)}`)).status).toBe(403);
    expect((await dono.del(`${B}/rotas/${r.id}/paradas/${id('B', o)}`)).status).toBe(400);
    const d = (await dono.del(`${B}/rotas/${r.id}/paradas/${id('D', o)}`)).body;
    expect(d.paradas.map((p: any) => `${p.seq}${p.nome}`)).toEqual(['1Loja L', '2B', '3C', '4A']);
    expect((await prisma.auditLog.count({ where: { orgId: dono.me.org.id, action: { in: ['erp.rotas.parada.adicionar', 'erp.rotas.parada.remover'] } } }))).toBeGreaterThanOrEqual(1);
  });

  it('sem assinatura ativa, editar parada responde 402', async () => {
    const dono = await registerClient({ app: 'rotas' });
    const r = (await dono.post(`${B}/rotas`, { data: '2026-12-01', paradas: [{ tipo: 'ENTREGA', nome: 'A', endereco: 'Rua A, 1' }] })).body;
    await dono.post(`${B}/rotas/${r.id}/iniciar`, { hodometro: 1 });
    await prisma.subscription.updateMany({ where: { orgId: dono.me.org.id }, data: { validUntil: new Date(Date.now() - 60 * 86_400_000) } });
    expect((await dono.put(`${B}/rotas/${r.id}/paradas/${r.paradas[0].id}`, { endereco: 'Rua B, 2' })).status).toBe(402);
    expect((await dono.post(`${B}/rotas/${r.id}/paradas`, { tipo: 'ENTREGA', nome: 'Nova' })).status).toBe(402);
    expect((await dono.del(`${B}/rotas/${r.id}/paradas/${r.paradas[0].id}`)).status).toBe(402);
  });
});
