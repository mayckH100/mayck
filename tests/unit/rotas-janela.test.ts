/** v1.63.0 — MCK ROTAS: janela de recebimento, previsão de chegada e desempate por quem fecha antes. */
import { describe, it, expect } from 'vitest';
import { normalizarDias, minutos, hhmm, diaDaSemana, textoJanela, avisoJanela, previsaoChegadas, fechaEm } from '../../server/rotas/rotasJanela.js';
import { haversineKm, ordenarMaisProxima } from '../../server/rotas/rotasGeo.js';

describe('janela de recebimento (v1.63.0)', () => {
  it('dias e horas', () => {
    expect(normalizarDias('sáb, seg ,TER, seg, xyz, domingo')).toBe('DOM,SEG,TER,SAB');
    expect(normalizarDias('')).toBe('');
    expect(minutos('08:30')).toBe(510);
    expect(minutos('24:00')).toBeNull();
    expect(hhmm(510)).toBe('08:30');
    expect(hhmm(1450)).toBe('00:10 (+1d)');
    expect(diaDaSemana('2026-12-01')).toBe('TER');
    expect(textoJanela({ recebeInicio: '08:00', recebeFim: '17:00', recebeDias: 'SEG,TER', recebeObs: 'doca 2' })).toBe('Recebe 08:00–17:00 · seg, ter · doca 2');
    expect(textoJanela({ recebeInicio: '', recebeFim: '', recebeDias: '', recebeObs: '' })).toBe('');
  });

  it('aviso fora da janela', () => {
    const j = { recebeInicio: '08:00', recebeFim: '12:00', recebeDias: 'SEG,TER,QUA,QUI,SEX' };
    expect(avisoJanela(600, j, 'TER')).toBeNull();
    expect(avisoJanela(13 * 60 + 5, j, 'TER')).toBe('Chega por volta de 13:05, depois que fecha (12:00)');
    expect(avisoJanela(7 * 60, j, 'TER')).toMatch(/antes de abrir \(08:00\)/);
    expect(avisoJanela(600, j, 'SAB')).toMatch(/^Não recebe sáb/);
    expect(avisoJanela(600, null)).toBeNull();
  });

  it('previsão: 30 km/h em linha reta + 15 min por parada', () => {
    // 0,1° de longitude no equador ≈ 11,1 km → ~22 min a 30 km/h
    const pts = [{ lat: 0, lng: 0.1 }, { lat: null, lng: null }, { lat: 0, lng: 0.2 }];
    const t = previsaoChegadas(pts, 480, { inicio: { lat: 0, lng: 0 }, distancia: haversineKm });
    expect(t[0]).toBe(480 + 22);
    expect(t[1]).toBe(t[0] + 15); // sem coordenadas: só os 15 min
    expect(t[2]).toBe(t[1] + 15 + 22);
    expect(previsaoChegadas([{ lat: 0, lng: 0.1 }], 480, { distancia: haversineKm })).toEqual([480]); // sem posição inicial
  });

  it('ordenação: no empate de distância vai antes quem fecha antes', () => {
    const l = [
      { id: 'fecha17', tipo: 'ENTREGA', lat: -23.5, lng: -46.701, janela: { recebeFim: '17:00' } },
      { id: 'fecha11', tipo: 'ENTREGA', lat: -23.5, lng: -46.70, janela: { recebeFim: '11:00' } },
      { id: 'sem', tipo: 'ENTREGA', lat: -23.5, lng: -46.6999, janela: null },
    ];
    expect(ordenarMaisProxima(l, { lat: -23.5, lng: -46.8 }, (p) => fechaEm(p.janela)).map((p) => p.id)).toEqual(['fecha11', 'fecha17', 'sem']);
    expect(ordenarMaisProxima(l, { lat: -23.5, lng: -46.8 }).map((p) => p.id)).toEqual(['fecha17', 'fecha11', 'sem']); // sem desempate: a mais perto
  });
});
