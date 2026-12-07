import { describe, it, expect } from 'vitest';
import { calcularSlaMinutos, formatarProtocolo, formatarSla, gerarRelatorio, limparAcoes, normalizarWhatsapp } from '../../server/suporte/relatorio.js';
import { suporteNovoAssunto } from '../../server/lib/mailer.js';

describe('Suporte: relatório do chamado (v1.65.0)', () => {
  it('protocolo #0001 e assunto padronizado do aviso', () => {
    expect(formatarProtocolo(1)).toBe('#0001');
    expect(formatarProtocolo(42)).toBe('#0042');
    expect(formatarProtocolo(12345)).toBe('#12345');
    expect(suporteNovoAssunto('#0001', 'Empresa Exemplo\nLTDA')).toBe('[MCK Suporte] Chamado #0001 aberto - Empresa Exemplo LTDA');
  });

  it('SLA em minutos de relógio e formato', () => {
    const a = new Date('2026-12-01T18:28:50Z'); // 15:28 BRT
    const f = new Date('2026-12-01T19:24:05Z'); // 16:24 BRT
    expect(calcularSlaMinutos(a, f)).toBe(56);
    expect(formatarSla(56)).toBe('56 minutos');
    expect(formatarSla(1)).toBe('1 minuto');
    expect(formatarSla(0)).toBe('0 minutos');
    expect(formatarSla(65)).toBe('1 h 05 min');
    expect(formatarSla(120)).toBe('2 h 00 min');
    expect(formatarSla(1510)).toBe('25 h 10 min');
  });

  it('relatório exatamente no modelo', () => {
    const txt = gerarRelatorio({
      protocolo: 1, empresa: 'Empresa Exemplo', solicitante: 'Fulana de Tal',
      abertoEm: new Date('2026-12-01T18:28:10Z'), concluidoEm: new Date('2026-12-01T19:24:59Z'),
      descricaoIncidente: 'IA não respondia no WhatsApp.', diagnostico: 'Canal desconectado.',
      acoesCorretivas: ['1. Reconectado o canal', '  ', '2) Teste de envio feito'],
    });
    expect(txt).toBe([
      'RELATÓRIO DE ATENDIMENTO TÉCNICO (CHAMADO)',
      'Dados Gerais',
      'Protocolo: #0001',
      'Data: 01/12/2026',
      'Empresa: Empresa Exemplo',
      'Solicitante: Fulana de Tal',
      'Abertura: 15:28',
      'Finalização: 16:24',
      'Tempo Total de Atendimento (SLA): 56 minutos',
      'Status: Concluído / Resolvido',
      'Descrição do Incidente',
      'IA não respondia no WhatsApp.',
      'Diagnóstico / Causa Raiz',
      'Canal desconectado.',
      'Ações Corretivas Realizadas',
      '1. Reconectado o canal',
      '2. Teste de envio feito',
    ].join('\n'));
  });

  it('data e hora no fuso de Brasília (virada do dia)', () => {
    const txt = gerarRelatorio({ protocolo: 7, empresa: 'X', solicitante: 'Y', abertoEm: new Date('2026-12-02T02:30:00Z'), concluidoEm: new Date('2026-12-02T03:35:00Z'), descricaoIncidente: 'a', diagnostico: 'b', acoesCorretivas: ['c'] });
    expect(txt).toContain('Data: 01/12/2026');
    expect(txt).toContain('Abertura: 23:30');
    expect(txt).toContain('Finalização: 00:35');
    expect(txt).toContain('(SLA): 1 h 05 min');
  });

  it('limpa ações e normaliza WhatsApp', () => {
    expect(limparAcoes(['', ' 3 - fez algo ', 'outra'])).toEqual(['fez algo', 'outra']);
    expect(normalizarWhatsapp('(11) 90000-0000')).toBe('5511900000000');
    expect(normalizarWhatsapp('+55 11 90000-0000')).toBe('5511900000000');
    expect(normalizarWhatsapp('123')).toBe('');
  });
});
