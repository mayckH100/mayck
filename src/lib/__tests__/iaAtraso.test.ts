import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ATRASO_RESPOSTA_MS, comAtrasoMinimo, restanteAtraso } from '../ia/atraso';

describe('MCK Kofre IA — atraso mínimo da resposta (2.10.1)', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-07T22:00:00-03:00')); });
  afterEach(() => { vi.useRealTimers(); });

  it('padrão de 10 s e restante nunca negativo', () => {
    expect(ATRASO_RESPOSTA_MS).toBe(10000);
    expect(restanteAtraso(0, 3000)).toBe(7000);
    expect(restanteAtraso(0, 15000)).toBe(0);
  });

  it('cálculo rápido: espera completar 10 s do envio', async () => {
    let pronto = false;
    void comAtrasoMinimo(Promise.resolve('ok')).then(() => { pronto = true; });
    await vi.advanceTimersByTimeAsync(9999);
    expect(pronto).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(pronto).toBe(true);
  });

  it('cálculo lento (12 s): responde ao terminar, sem somar os 10 s', async () => {
    let fim = 0;
    const inicio = Date.now();
    const lenta = new Promise<string>((ok) => setTimeout(() => ok('ok'), 12000));
    void comAtrasoMinimo(lenta, 10000, inicio).then(() => { fim = Date.now() - inicio; });
    await vi.advanceTimersByTimeAsync(12000);
    expect(fim).toBe(12000);
  });

  it('conta a partir do envio: 4 s já passados esperam só 6 s', async () => {
    const inicio = Date.now();
    vi.setSystemTime(inicio + 4000);
    let pronto = false;
    void comAtrasoMinimo(Promise.resolve(1), 10000, inicio).then(() => { pronto = true; });
    await vi.advanceTimersByTimeAsync(5999);
    expect(pronto).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(pronto).toBe(true);
  });
});
