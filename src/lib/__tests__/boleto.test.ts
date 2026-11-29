import { describe, it, expect } from 'vitest';
import {
  parseBoleto, mod10, mod11Bancario, fatorToDate, dateToFator, findBoletoInText, BoletoError,
  bancarioBarcodeToLine, bancarioLineToBarcode,
} from '../boleto';

// Exemplos montados e com DV calculados à mão/por script (não são boletos reais).
const ITAU_LINE = '34191091233456701234856789012301116560000015090'; // R$ 150,90 venc. 10/12/2026
const ITAU_BAR = '34191165600000150901091234567012345678901230';
const BB_LINE = '00190000090290000123745000017181199990000100000'; // fator 9999 = 21/02/2025
const BRADESCO_LINE = '23793381286000000000400000040006110000000000000'; // fator 1000 = 22/02/2025, sem valor
const ENERGIA_LINE = '836600000019234500482026612151234566789012345672'; // arrecadação mód.10, R$ 123,45
const AGUA_LINE = '828000000001987001010991999999000000000000000019'; // arrecadação mód.11, R$ 98,70

describe('módulos', () => {
  it('mod10 de campos conhecidos', () => {
    expect(mod10('341910912')).toBe(3);
    expect(mod10('001900000')).toBe(9);
  });
  it('mod11 bancário: resto 0/1/10 vira 1', () => {
    // DV do código ITAU_BAR (posição 5) é 1
    expect(mod11Bancario(ITAU_BAR.slice(0, 4) + ITAU_BAR.slice(5))).toBe(1);
  });
});

describe('fator de vencimento', () => {
  it('base antiga: 1000 = 03/07/2000 e 9999 = 21/02/2025', () => {
    expect(fatorToDate(1000, '2001-01-01')).toBe('2000-07-03');
    expect(fatorToDate(9999, '2025-01-01')).toBe('2025-02-21');
  });
  it('nova base a partir de 22/02/2025: 1000 = 22/02/2025', () => {
    expect(fatorToDate(1000, '2025-03-01')).toBe('2025-02-22');
    expect(fatorToDate(1656, '2026-11-29')).toBe('2026-12-10');
    expect(dateToFator('2025-02-22')).toBe(1000);
    expect(dateToFator('2026-12-10')).toBe(1656);
    expect(dateToFator('2025-02-21')).toBe(9999);
  });
  it('fator zero = sem vencimento', () => {
    expect(fatorToDate(0)).toBeNull();
  });
});

describe('boleto bancário (47 dígitos)', () => {
  it('extrai banco, valor e vencimento', () => {
    const b = parseBoleto(ITAU_LINE, '2026-11-29');
    expect(b.kind).toBe('bancario');
    expect(b.bankCode).toBe('341');
    expect(b.bankName).toBe('Itaú');
    expect(b.amountCents).toBe(15090);
    expect(b.dueDate).toBe('2026-12-10');
    expect(b.barcode).toBe(ITAU_BAR);
    expect(b.formatted).toBe('34191.09123 34567.012348 56789.012301 1 16560000015090');
  });
  it('aceita pontos e espaços', () => {
    expect(parseBoleto('34191.09123 34567.012348 56789.012301 1 16560000015090', '2026-11-29').amountCents).toBe(15090);
  });
  it('último dia da base antiga', () => {
    const b = parseBoleto(BB_LINE, '2025-02-01');
    expect(b.dueDate).toBe('2025-02-21');
    expect(b.amountCents).toBe(100000);
    expect(b.bankName).toBe('Banco do Brasil');
  });
  it('primeiro dia da nova base, sem valor', () => {
    const b = parseBoleto(BRADESCO_LINE, '2025-03-01');
    expect(b.dueDate).toBe('2025-02-22');
    expect(b.amountCents).toBeNull();
  });
  it('conversões linha <-> código de barras', () => {
    expect(bancarioLineToBarcode(ITAU_LINE)).toBe(ITAU_BAR);
    expect(bancarioBarcodeToLine(ITAU_BAR)).toBe(ITAU_LINE);
  });
  it('aceita código de barras de 44 dígitos (leitura por câmera)', () => {
    expect(parseBoleto(ITAU_BAR, '2026-11-29').line).toBe(ITAU_LINE);
  });
  it('rejeita DV de campo errado', () => {
    const bad = ITAU_LINE.slice(0, 9) + '9' + ITAU_LINE.slice(10);
    expect(() => parseBoleto(bad)).toThrow(/campo 1/);
  });
  it('rejeita DV geral errado', () => {
    const bad = ITAU_LINE.slice(0, 32) + '7' + ITAU_LINE.slice(33);
    expect(() => parseBoleto(bad)).toThrow(/geral/);
  });
  it('rejeita valor adulterado (DV geral não confere)', () => {
    const bad = ITAU_LINE.slice(0, 46) + '1';
    expect(() => parseBoleto(bad)).toThrow(BoletoError);
  });
  it('rejeita tamanho errado', () => {
    expect(() => parseBoleto('123')).toThrow(/47 dígitos/);
  });
});

describe('arrecadação/convênio (48 dígitos)', () => {
  it('módulo 10 (identificador 6) com valor e data AAAAMMDD', () => {
    const b = parseBoleto(ENERGIA_LINE);
    expect(b.kind).toBe('arrecadacao');
    expect(b.amountCents).toBe(12345);
    expect(b.segment).toBe('Energia elétrica e gás');
    expect(b.dueDate).toBe('2026-12-15');
    expect(b.dueDateEstimated).toBe(true);
    expect(b.formatted).toBe('83660000001-9 23450048202-6 61215123456-6 78901234567-2');
  });
  it('módulo 11 (identificador 8), sem data reconhecível', () => {
    const b = parseBoleto(AGUA_LINE);
    expect(b.amountCents).toBe(9870);
    expect(b.dueDate).toBeNull();
    expect(b.segment).toBe('Saneamento');
  });
  it('rejeita DV de bloco errado', () => {
    const bad = ENERGIA_LINE.slice(0, 11) + '0' + ENERGIA_LINE.slice(12);
    expect(() => parseBoleto(bad)).toThrow(/bloco 1/);
  });
  it('aceita código de barras de 44 começando com 8', () => {
    expect(parseBoleto('83660000001234500482026121512345678901234567').line).toBe(ENERGIA_LINE);
  });
});

describe('busca em texto de PDF', () => {
  it('encontra a linha digitável no meio do texto', () => {
    const txt = `Beneficiário: Loja X\nLinha digitável: 34191.09123 34567.012348 56789.012301 1 16560000015090\nVencimento 10/12/2026`;
    const b = findBoletoInText(txt, '2026-11-29');
    expect(b?.amountCents).toBe(15090);
  });
  it('encontra arrecadação formatada com hífens', () => {
    const b = findBoletoInText('Pague: 83660000001-9 23450048202-6 61215123456-6 78901234567-2 obrigado');
    expect(b?.kind).toBe('arrecadacao');
  });
  it('retorna null quando não há boleto', () => {
    expect(findBoletoInText('nada aqui 123')).toBeNull();
  });
});
