/** v1.63.0 — MCK ROTAS: links Waze / Google Maps por parada e rota completa. */
import { describe, it, expect } from 'vitest';
import { linkWaze, linkGoogleMaps, linkRotaCompleta, MAX_WAYPOINTS } from '../../server/rotas/rotasNavegacao.js';

describe('navegação MCK ROTAS (v1.63.0)', () => {
  it('Waze e Maps pelo endereço', () => {
    expect(linkWaze({ endereco: 'Rua A, 10, Osasco' })).toBe('https://waze.com/ul?q=Rua%20A%2C%2010%2C%20Osasco&navigate=yes');
    expect(linkGoogleMaps({ endereco: 'Rua A, 10' })).toBe('https://www.google.com/maps/dir/?api=1&destination=Rua%20A%2C%2010&travelmode=driving');
    expect(linkWaze({ endereco: '  ' })).toBeNull();
    expect(linkGoogleMaps({ endereco: '' })).toBeNull();
  });

  it('com coordenadas, vai direto ao ponto', () => {
    expect(linkWaze({ endereco: 'x', lat: -23.5, lng: -46.8 })).toBe('https://waze.com/ul?ll=-23.5,-46.8&navigate=yes');
    expect(linkGoogleMaps({ endereco: 'x', lat: -23.5, lng: -46.8 })).toContain('destination=-23.5%2C-46.8');
  });

  it('rota completa: origem, destino e intermediárias em ordem', () => {
    const r = linkRotaCompleta([{ endereco: 'B' }, { endereco: 'C' }, { endereco: 'D' }], { endereco: 'A' })!;
    const u = new URL(r.url);
    expect(u.origin + u.pathname).toBe('https://www.google.com/maps/dir/');
    expect(u.searchParams.get('origin')).toBe('A');
    expect(u.searchParams.get('destination')).toBe('D');
    expect(u.searchParams.get('waypoints')).toBe('B|C');
    expect(u.searchParams.get('travelmode')).toBe('driving');
    expect(r).toMatchObject({ incluidas: 3, restantes: 0 });
  });

  it('sem origem sai da posição atual; no máximo 9 intermediárias', () => {
    const muitas = Array.from({ length: 14 }, (_, i) => ({ endereco: `P${i + 1}` }));
    const r = linkRotaCompleta(muitas)!;
    const u = new URL(r.url);
    expect(u.searchParams.get('origin')).toBeNull();
    expect(u.searchParams.get('waypoints')!.split('|')).toHaveLength(MAX_WAYPOINTS);
    expect(u.searchParams.get('destination')).toBe('P10');
    expect(r).toMatchObject({ incluidas: 10, restantes: 4 });
    expect(linkRotaCompleta([{ endereco: '' }])).toBeNull();
    expect(new URL(linkRotaCompleta([{ endereco: 'X' }])!.url).searchParams.get('waypoints')).toBeNull();
  });
});

/** v1.63.1 — nome que parece endereço vira endereço; endereço completo com cidade/UF/CEP. */
describe('v1.63.1: endereço da parada', () => {
  it('reconhece endereço no nome', async () => {
    const { pareceEndereco } = await import('../../server/rotas/rotasNavegacao');
    expect(pareceEndereco('Rua Itapetininga 144')).toBe(true);
    expect(pareceEndereco('Av. Paulista, 1000')).toBe(true);
    expect(pareceEndereco('Estrada Egílio Vitorello 341')).toBe(true);
    expect(pareceEndereco('06365-210')).toBe(true);
    expect(pareceEndereco('Mercado Y')).toBe(false);
    expect(pareceEndereco('Rua das Flores')).toBe(false); // sem número
    expect(pareceEndereco('Ruanda Importadora 2')).toBe(false);
    expect(pareceEndereco('')).toBe(false);
  });
  it('mostra o nome como endereço e usa nos links', async () => {
    const { enderecoParada, nomeParada, pontoParada, linkWaze } = await import('../../server/rotas/rotasNavegacao');
    const p = { nome: 'Rua Itapetininga 144', endereco: '' };
    expect(nomeParada(p)).toBe('');
    expect(enderecoParada(p)).toBe('Rua Itapetininga 144');
    expect(linkWaze(pontoParada(p))).toContain(encodeURIComponent('Rua Itapetininga 144'));
    // com endereço próprio, o nome continua nome
    expect(nomeParada({ nome: 'Rua Itapetininga 144', endereco: 'Rua B, 2' })).toBe('Rua Itapetininga 144');
    expect(enderecoParada({ nome: 'Loja', endereco: 'Rua B, 2', cidade: 'Osasco', uf: 'sp', cep: '06000-000' })).toBe('Rua B, 2, Osasco, SP, 06000-000');
    expect(enderecoParada({ nome: 'Loja', endereco: 'Rua A, 10, Osasco, SP', cidade: 'Osasco', uf: 'SP' })).toBe('Rua A, 10, Osasco, SP'); // não repete
    expect(enderecoParada({ nome: 'Loja', endereco: '' })).toBe('');
    expect(pontoParada({ nome: 'X', endereco: 'Rua C, 3', lat: -23, lng: -46 })).toEqual({ endereco: 'Rua C, 3', lat: -23, lng: -46 });
  });
});
