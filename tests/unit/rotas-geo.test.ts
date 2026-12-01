/** v1.63.0 — MCK ROTAS: Haversine, ordenar pela mais próxima e geocodificação gratuita (respostas simuladas). */
import { describe, it, expect, afterEach } from 'vitest';
import { haversineKm, ordenarMaisProxima, kmTotalReta } from '../../server/rotas/rotasGeo.js';
import { geocodificar, geoTeste, textoBusca } from '../../server/rotas/geocodificar.js';

const SP = { lat: -23.5505, lng: -46.6333 };
const RJ = { lat: -22.9068, lng: -43.1729 };

describe('Haversine e vizinho mais próximo (v1.63.0)', () => {
  it('distância SP–RJ em linha reta ≈ 357 km; mesmo ponto = 0', () => {
    expect(haversineKm(SP, RJ)).toBeGreaterThan(350);
    expect(haversineKm(SP, RJ)).toBeLessThan(365);
    expect(haversineKm(SP, SP)).toBe(0);
  });

  it('ordena a partir da posição do celular; coletas antes das entregas; sem coordenadas no fim', () => {
    const p = (id: string, tipo: string, lng: number | null) => ({ id, tipo, lat: lng == null ? null : -23.5, lng });
    const paradas = [p('longe', 'ENTREGA', -45.9), p('semgeo', 'ENTREGA', null), p('perto', 'ENTREGA', -46.7), p('meio', 'ENTREGA', -46.4), p('col', 'COLETA', -46.2)];
    const ordem = ordenarMaisProxima(paradas, { lat: -23.5, lng: -46.8 }).map((x) => x.id);
    expect(ordem).toEqual(['col', 'meio', 'perto', 'longe', 'semgeo']);
    const semColeta = ordenarMaisProxima(paradas.filter((x) => x.tipo !== 'COLETA'), { lat: -23.5, lng: -46.8 }).map((x) => x.id);
    expect(semColeta).toEqual(['perto', 'meio', 'longe', 'semgeo']);
    expect(kmTotalReta(ordenarMaisProxima(paradas.filter((x) => x.tipo !== 'COLETA'), { lat: -23.5, lng: -46.8 }), { lat: -23.5, lng: -46.8 }))
      .toBeLessThan(kmTotalReta(paradas.filter((x) => x.tipo !== 'COLETA'), { lat: -23.5, lng: -46.8 }));
  });

  it('sem posição, começa pela primeira com coordenadas (de preferência coleta)', () => {
    const l = [{ id: 'a', tipo: 'ENTREGA', lat: -23.5, lng: -46.9 }, { id: 'b', tipo: 'ENTREGA', lat: -23.5, lng: -46.1 }, { id: 'c', tipo: 'ENTREGA', lat: -23.5, lng: -46.5 }];
    expect(ordenarMaisProxima(l, null).map((x) => x.id)).toEqual(['a', 'c', 'b']);
    expect(ordenarMaisProxima([{ id: 'x', tipo: 'ENTREGA' }], null).map((x) => x.id)).toEqual(['x']);
  });
});

describe('geocodificação gratuita (v1.63.0)', () => {
  afterEach(() => { geoTeste.fetch = null; geoTeste.chamadas = []; });
  const resposta = (ok: boolean, json: unknown) => Promise.resolve({ ok, json: () => Promise.resolve(json) });

  it('nos testes, sem simulação, não sai para a internet', async () => {
    expect(await geocodificar({ endereco: 'Rua A, 10' })).toBeNull();
  });

  it('CEP: BrasilAPI v2 com coordenadas', async () => {
    geoTeste.fetch = (url) => resposta(true, url.includes('brasilapi') ? { location: { coordinates: { latitude: '-23.53', longitude: '-46.83' } } } : []);
    expect(await geocodificar({ cep: '06365-210', endereco: 'Rua X' })).toEqual({ lat: -23.53, lng: -46.83, fonte: 'brasilapi' });
    expect(geoTeste.chamadas).toEqual(['https://brasilapi.com.br/api/cep/v2/06365210']);
  });

  it('BrasilAPI sem coordenadas → Nominatim com User-Agent; erro de rede → null sem quebrar', async () => {
    let ua = '';
    geoTeste.fetch = (url, init) => { if (url.includes('nominatim')) { ua = init?.headers?.['User-Agent'] ?? ''; return resposta(true, [{ lat: '-23.6', lon: '-46.7' }]); } return resposta(true, { location: { coordinates: {} } }); };
    expect(await geocodificar({ cep: '06365210', endereco: 'Rua A, 10', cidade: 'Carapicuíba', uf: 'SP' })).toEqual({ lat: -23.6, lng: -46.7, fonte: 'nominatim' });
    expect(ua).toMatch(/MCK-ROTAS/);
    expect(geoTeste.chamadas[1]).toContain(encodeURIComponent('Rua A, 10, Carapicuíba, SP, Brasil'));
    geoTeste.fetch = () => Promise.reject(new Error('rede caiu'));
    expect(await geocodificar({ endereco: 'Rua B' })).toBeNull();
    geoTeste.fetch = () => resposta(true, []);
    expect(await geocodificar({ endereco: 'Rua inexistente' })).toBeNull();
    expect(textoBusca({ endereco: ' ', cidade: 'Osasco' })).toBe('Osasco');
  });
});
