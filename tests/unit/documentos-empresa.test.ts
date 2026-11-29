import { describe, it, expect } from 'vitest';
import { diasAte, faixaAtual, faixasDe, linhaAviso, statusDocumento, tipoPelosBytes } from '../../server/erp/empresa/documentosEmpresa.js';

describe('Documentos da empresa · regras', () => {
  it('dias até o vencimento atravessando mês e ano', () => {
    expect(diasAte('2026-12-01', '2026-11-29')).toBe(2);
    expect(diasAte('2027-01-01', '2026-12-31')).toBe(1);
    expect(diasAte('2026-11-20', '2026-11-29')).toBe(-9);
  });
  it('status', () => {
    expect(statusDocumento(null, 30, '2026-11-29').status).toBe('SEM_VENCIMENTO');
    expect(statusDocumento('2027-03-01', 30, '2026-11-29').status).toBe('EM_DIA');
    expect(statusDocumento('2026-12-20', 30, '2026-11-29')).toEqual({ status: 'VENCENDO', dias: 21 });
    expect(statusDocumento('2026-11-29', 30, '2026-11-29').status).toBe('VENCE_HOJE');
    expect(statusDocumento('2026-11-28', 30, '2026-11-29').status).toBe('VENCIDO');
  });
  it('faixas', () => {
    expect(faixasDe(30)).toEqual([30, 15, 7, 1, 0]);
    expect(faixasDe(10)).toEqual([10, 7, 1, 0]);
    expect(faixasDe(1)).toEqual([1, 0]);
    expect(faixaAtual('2027-03-01', 30, '2026-11-29')).toBeNull();
    expect(faixaAtual('2026-12-29', 30, '2026-11-29')).toBe('30');
    expect(faixaAtual('2026-12-10', 30, '2026-11-29')).toBe('15');
    expect(faixaAtual('2026-12-05', 30, '2026-11-29')).toBe('7');
    expect(faixaAtual('2026-11-30', 30, '2026-11-29')).toBe('1');
    expect(faixaAtual('2026-11-29', 30, '2026-11-29')).toBe('0');
    expect(faixaAtual('2026-11-01', 30, '2026-11-29')).toBe('VENCIDO');
  });
  it('linha do aviso', () => {
    expect(linhaAviso({ nome: 'AVCB', vencimento: '2026-12-06' }, '2026-11-29')).toBe('🟡 AVCB: vence em 7 dias (06/12/2026)');
    expect(linhaAviso({ nome: 'AVCB', vencimento: '2026-11-29' }, '2026-11-29')).toContain('vence HOJE');
    expect(linhaAviso({ nome: 'AVCB', vencimento: '2026-11-28' }, '2026-11-29')).toContain('há 1 dia)');
  });
  it('tipo pelos bytes', () => {
    expect(tipoPelosBytes(new TextEncoder().encode('%PDF-1.7 xxxxxxxx'))).toBe('application/pdf');
    expect(tipoPelosBytes(new Uint8Array([0xff, 0xd8, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('image/jpeg');
    expect(tipoPelosBytes(new TextEncoder().encode('<html><script>'))).toBeNull();
  });
});
