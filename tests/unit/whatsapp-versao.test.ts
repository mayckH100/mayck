import { describe, it, expect } from 'vitest';
import { pickWaVersion, parseWaVersion, WA_VERSION_FALLBACK } from '../../server/whatsapp/qr/manager.js';

describe('Versão do WhatsApp Web (405 Connection Failure antes do QR)', () => {
  it('nunca usa a versão embutida no Baileys 7.0.0-rc14, recusada pelo WhatsApp', () => {
    expect(pickWaVersion(null, null)).toEqual(WA_VERSION_FALLBACK);
    expect(pickWaVersion([2, 3000, 1043857760])).toEqual(WA_VERSION_FALLBACK);
  });
  it('usa a buscada ou a do ambiente quando forem mais novas', () => {
    expect(pickWaVersion([2, 3000, 1060000000], null)).toEqual([2, 3000, 1060000000]);
    expect(pickWaVersion(null, [2, 3000, 1070000000])).toEqual([2, 3000, 1070000000]);
    expect(pickWaVersion([2, 3000, 1060000000], [2, 3001, 1])).toEqual([2, 3001, 1]);
  });
  it('lê WA_WEB_VERSION', () => {
    expect(parseWaVersion('2.3000.1056491763')).toEqual([2, 3000, 1056491763]);
    expect(parseWaVersion(' 2,3000,5 ')).toEqual([2, 3000, 5]);
    expect(parseWaVersion('abc')).toBeNull();
    expect(parseWaVersion(undefined)).toBeNull();
  });
});
