import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { APP_VERSION, CHANGELOG, compareVersions, unseenEntries } from '../changelog';

describe('changelog / versão', () => {
  it('APP_VERSION igual ao package.json e com entrada no changelog', () => {
    expect(APP_VERSION).toBe(JSON.parse(readFileSync('package.json', 'utf8')).version);
    expect(APP_VERSION).toBe('2.11.0');
    expect(CHANGELOG[0].versao).toBe(APP_VERSION);
  });
  it('mostra só o que ainda não foi visto', () => {
    expect(compareVersions('2.1.0', '2.0.9')).toBeGreaterThan(0);
    expect(unseenEntries('2.0.0').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0', '2.9.0', '2.8.0', '2.7.1', '2.7.0', '2.6.0', '2.5.0', '2.4.0', '2.3.0', '2.2.4', '2.2.3', '2.2.2', '2.2.1', '2.2.0', '2.1.1', '2.1.0']);
    expect(unseenEntries('2.1.0').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0', '2.9.0', '2.8.0', '2.7.1', '2.7.0', '2.6.0', '2.5.0', '2.4.0', '2.3.0', '2.2.4', '2.2.3', '2.2.2', '2.2.1', '2.2.0', '2.1.1']);
    expect(unseenEntries('2.1.1').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0', '2.9.0', '2.8.0', '2.7.1', '2.7.0', '2.6.0', '2.5.0', '2.4.0', '2.3.0', '2.2.4', '2.2.3', '2.2.2', '2.2.1', '2.2.0']);
    expect(unseenEntries('2.2.0').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0', '2.9.0', '2.8.0', '2.7.1', '2.7.0', '2.6.0', '2.5.0', '2.4.0', '2.3.0', '2.2.4', '2.2.3', '2.2.2', '2.2.1']);
    expect(unseenEntries('2.2.1').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0', '2.9.0', '2.8.0', '2.7.1', '2.7.0', '2.6.0', '2.5.0', '2.4.0', '2.3.0', '2.2.4', '2.2.3', '2.2.2']);
    expect(unseenEntries('2.2.2').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0', '2.9.0', '2.8.0', '2.7.1', '2.7.0', '2.6.0', '2.5.0', '2.4.0', '2.3.0', '2.2.4', '2.2.3']);
    expect(unseenEntries('2.2.3').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0', '2.9.0', '2.8.0', '2.7.1', '2.7.0', '2.6.0', '2.5.0', '2.4.0', '2.3.0', '2.2.4']);
    expect(unseenEntries('2.2.4').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0', '2.9.0', '2.8.0', '2.7.1', '2.7.0', '2.6.0', '2.5.0', '2.4.0', '2.3.0']);
    expect(unseenEntries('2.3.0').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0', '2.9.0', '2.8.0', '2.7.1', '2.7.0', '2.6.0', '2.5.0', '2.4.0']);
    expect(unseenEntries('2.4.0').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0', '2.9.0', '2.8.0', '2.7.1', '2.7.0', '2.6.0', '2.5.0']);
    expect(unseenEntries('2.5.0').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0', '2.9.0', '2.8.0', '2.7.1', '2.7.0', '2.6.0']);
    expect(unseenEntries('2.6.0').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0', '2.9.0', '2.8.0', '2.7.1', '2.7.0']);
    expect(unseenEntries('2.7.0').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0', '2.9.0', '2.8.0', '2.7.1']);
    expect(unseenEntries('2.7.1').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0', '2.9.0', '2.8.0']);
    expect(unseenEntries('2.8.0').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0', '2.9.0']);
    expect(unseenEntries('2.9.0').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1', '2.10.0']);
    expect(unseenEntries('2.10.0').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2', '2.10.1']);
    expect(unseenEntries('2.10.1').map((e) => e.versao)).toEqual(['2.11.0', '2.10.2']);
    expect(unseenEntries('2.10.2').map((e) => e.versao)).toEqual(['2.11.0']);
    expect(unseenEntries('2.11.0')).toEqual([]);
    expect(unseenEntries(null).map((e) => e.versao)).toEqual([APP_VERSION]);
  });
});
