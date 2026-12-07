import { describe, it, expect } from 'vitest';
import { decidirAquecimento, bloqueadoPorRisco, diaDeVolume, MOTIVO_TEXTO } from '../../server/whatsapp/aquecimento/core.js';
import { contarResponderam, chaveNumero, usuarioLid, contaComoDesconexao, RECONEXAO_TOLERADA_MS } from '../../server/whatsapp/protecao/core.js';

// 2026-11-23 11:00 em Brasília (UTC-3).
const brt = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 23, h + 3, m));

describe('v1.64.1 — aquecer mesmo em Risco (assumo o risco)', () => {
  const base = {
    ambienteLigado: true, cfg: { enabled: true, days: 14, startHour: 8, endHour: 21 }, inicio: new Date(brt(11).getTime() - 9 * 86400e3), now: brt(11),
    conectado: true, nivel: 'RISCO' as const, assinaturaAtiva: true, enviadosHoje: 0, temPar: true,
  };
  it('sem a opção: Risco bloqueia (comportamento de antes)', () => {
    expect(decidirAquecimento(base)).toMatchObject({ pode: false, motivo: 'risco' });
    expect(decidirAquecimento({ ...base, cfg: { ...base.cfg, riskAccepted: false } })).toMatchObject({ pode: false, motivo: 'risco' });
    expect(bloqueadoPorRisco('RISCO', false)).toBe(true);
    expect(bloqueadoPorRisco('ATENCAO', false)).toBe(false);
  });
  it('com a opção: aquece em Risco, sempre no volume do nível Leve (dia 1), qualquer que seja o dia', () => {
    const d = decidirAquecimento({ ...base, cfg: { ...base.cfg, riskAccepted: true } });
    expect(d).toMatchObject({ pode: true, dia: 10, diaVolume: 1, meta: 15 });
    expect(decidirAquecimento({ ...base, cfg: { ...base.cfg, riskAccepted: true }, enviadosHoje: 15 })).toMatchObject({ pode: false, motivo: 'meta' });
    // Fora de Risco a opção não muda nada: volume do dia normal.
    expect(decidirAquecimento({ ...base, nivel: 'BOM', cfg: { ...base.cfg, riskAccepted: true } })).toMatchObject({ pode: true, diaVolume: 10 });
    expect(diaDeVolume(10, 'RISCO', true)).toBe(1);
    expect(diaDeVolume(10, 'RISCO', false)).toBe(10);
    expect(bloqueadoPorRisco('RISCO', true)).toBe(false);
  });
  it('texto do motivo Risco aponta para a nova opção', () => {
    expect(MOTIVO_TEXTO.risco).toMatch(/^Pausado: Risco/);
    expect(MOTIVO_TEXTO.risco).toMatch(/assumo o risco/);
  });
});

describe('v1.64.1 — taxa de resposta: resposta por LID e conversa nova contam', () => {
  const t0 = new Date('2026-12-01T12:00:00Z'), depois = new Date('2026-12-01T13:00:00Z'), antes = new Date('2026-12-01T11:00:00Z');
  it('chave de número: LID mapeado, 9º dígito, JID', () => {
    const map = new Map([['209876543210987', '5511987654321']]);
    expect(usuarioLid('209876543210987@lid')).toBe('209876543210987');
    expect(usuarioLid('5511987654321')).toBeNull();
    expect(chaveNumero('209876543210987@lid', map)).toBe('551187654321');
    expect(chaveNumero('5511987654321', map)).toBe('551187654321');
    expect(chaveNumero('551187654321', map)).toBe('551187654321');
    expect(chaveNumero('5511987654321@s.whatsapp.net', map)).toBe('551187654321');
    expect(chaveNumero('111@lid', map)).toBeNull();
  });
  it('resposta pelo LID (outro contato/conversa) conta para o disparo feito pelo número', () => {
    const bulk = [{ conversationId: 'c1', contactId: 'k1', waId: '5511987654321', primeiroEm: t0 }];
    const resp = [{ conversationId: 'c2', contactId: 'k2', waId: '209876543210987@lid', em: depois }];
    expect(contarResponderam(bulk, resp).responderam).toBe(0); // sem mapeamento: não dá para saber
    const r = contarResponderam(bulk, resp, new Map([['209876543210987', '5511987654321']]));
    expect(r.responderam).toBe(1);
    expect(r.conversasDasRespostas).toEqual(['c2']);
  });
  it('mesmo contato em conversa nova (a do disparo foi encerrada) conta; resposta anterior ao disparo não', () => {
    const bulk = [{ conversationId: 'c1', contactId: 'k1', waId: '5511987654321', primeiroEm: t0 }];
    expect(contarResponderam(bulk, [{ conversationId: 'c9', contactId: 'k1', waId: '5511987654321', em: depois }]).responderam).toBe(1);
    expect(contarResponderam(bulk, [{ conversationId: 'c1', contactId: 'k1', waId: '5511987654321', em: antes }]).responderam).toBe(0);
    expect(contarResponderam(bulk, [{ conversationId: 'c1', contactId: 'k1', waId: '5511987654321', em: depois }]).responderam).toBe(1);
    expect(contarResponderam(bulk, [{ conversationId: 'c5', contactId: 'k5', waId: '5511900000000', em: depois }]).responderam).toBe(0);
  });
});

describe('v1.64.1 — reconexão automática em até 60 s não conta como desconexão', () => {
  const caiu = new Date('2026-12-01T12:00:00Z');
  it('desconexão que volta dentro do prazo não conta; fora do prazo ou sem voltar conta', () => {
    expect(RECONEXAO_TOLERADA_MS).toBe(60_000);
    expect(contaComoDesconexao('desconexao', caiu, new Date(caiu.getTime() + 5_000))).toBe(false);
    expect(contaComoDesconexao('desconexao', caiu, new Date(caiu.getTime() + 60_000))).toBe(false);
    expect(contaComoDesconexao('desconexao', caiu, new Date(caiu.getTime() + 61_000))).toBe(true);
    expect(contaComoDesconexao('desconexao', caiu, null)).toBe(true);
    expect(contaComoDesconexao('restricao', caiu, new Date(caiu.getTime() + 1_000))).toBe(true);
    expect(contaComoDesconexao('sessao_encerrada', caiu, new Date(caiu.getTime() + 1_000))).toBe(true);
  });
});
