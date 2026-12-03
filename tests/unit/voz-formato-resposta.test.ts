import { describe, it, expect } from 'vitest';
import { resolveVoicePreference, decideWithPreference } from '../../server/ai/voice/preference.js';

const s = { voiceEnabled: true, voiceReplyMode: 'espelhar' };
const now = new Date('2026-12-03T20:00:00Z');
const min = (n: number) => new Date(now.getTime() - n * 60_000);
const decide = (ins: Parameters<typeof resolveVoicePreference>[0]) => { const r = resolveVoicePreference(ins, now); return decideWithPreference(s, r.inboundWasAudio, r.pref); };

describe('formato da resposta da IA (áudio x texto)', () => {
  it('sem pedido: texto responde texto e áudio responde áudio', () => {
    expect(decide([{ type: 'text', body: 'qual o preço?', createdAt: min(0) }])).toBe(false);
    expect(decide([{ type: 'audio', transcript: 'qual o preço?', createdAt: min(0) }])).toBe(true);
  });
  it('não fica preso em áudio por um pedido antigo: texto depois de áudio volta a ser texto', () => {
    expect(decide([{ type: 'text', body: 'e o horário?', createdAt: min(0) }, { type: 'audio', transcript: 'oi tudo bem', createdAt: min(1) }])).toBe(false);
  });
  it('escrevendo, mas pedindo áudio: responde em áudio, e o pedido segue valendo nas próximas', () => {
    expect(decide([{ type: 'text', body: 'pode me mandar um áudio?', createdAt: min(0) }])).toBe(true);
    expect(decide([{ type: 'text', body: 'e o preço?', createdAt: min(0) }, { type: 'text', body: 'manda por áudio', createdAt: min(3) }])).toBe(true);
  });
  it('mandando áudio, mas pedindo texto: responde por escrito', () => {
    expect(decide([{ type: 'audio', transcript: 'me responde por escrito que tô sem fone', createdAt: min(0) }])).toBe(false);
    expect(decide([{ type: 'audio', transcript: 'e amanhã?', createdAt: min(0) }, { type: 'text', body: 'não consigo ouvir áudio agora', createdAt: min(5) }])).toBe(false);
  });
  it('pedido mais recente vence, e pedido de mais de 2 horas expira', () => {
    expect(decide([{ type: 'text', body: 'ok', createdAt: min(0) }, { type: 'text', body: 'prefiro por escrito', createdAt: min(2) }, { type: 'text', body: 'manda áudio', createdAt: min(4) }])).toBe(false);
    expect(decide([{ type: 'text', body: 'ok', createdAt: min(0) }, { type: 'text', body: 'manda por áudio', createdAt: min(200) }])).toBe(false);
  });
});
