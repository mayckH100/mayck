/**
 * v1.63.0 — MCK ROTAS: links de navegação (Waze e Google Maps) por parada e da rota completa.
 * Funções puras, usadas na tela do motorista e nos testes. Com coordenadas (lat/lng) o link vai direto
 * ao ponto; sem elas, vai pelo endereço escrito.
 */
export interface PontoNav { endereco: string; lat?: number | null; lng?: number | null }

const temCoord = (p: PontoNav) => p.lat != null && p.lng != null && Number.isFinite(p.lat) && Number.isFinite(p.lng);
/** Texto do destino para os links: "lat,lng" quando há coordenadas, senão o endereço. */
export const destinoTexto = (p: PontoNav) => (temCoord(p) ? `${p.lat},${p.lng}` : p.endereco.trim());

/** Waze: abre a navegação até o ponto. */
export function linkWaze(p: PontoNav): string | null {
  if (temCoord(p)) return `https://waze.com/ul?ll=${p.lat},${p.lng}&navigate=yes`;
  const e = p.endereco.trim();
  return e ? `https://waze.com/ul?q=${encodeURIComponent(e)}&navigate=yes` : null;
}

/** Google Maps: rota da posição atual até o ponto. */
export function linkGoogleMaps(p: PontoNav): string | null {
  const d = destinoTexto(p);
  return d ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(d)}&travelmode=driving` : null;
}

/** O Google Maps aceita no máximo 9 pontos intermediários num link. */
export const MAX_WAYPOINTS = 9;

/**
 * Rota completa no Google Maps com as paradas na ordem dada (já filtradas: só as pendentes).
 * Sem `origem`, o Maps sai da posição atual do celular. Cabem destino + 9 intermediárias; as demais
 * ficam de fora (`restantes`) e entram num próximo link depois que as primeiras forem feitas.
 */
export function linkRotaCompleta(paradas: PontoNav[], origem?: PontoNav | null): { url: string; incluidas: number; restantes: number } | null {
  const pontos = paradas.filter((p) => destinoTexto(p));
  if (!pontos.length) return null;
  const usadas = pontos.slice(0, MAX_WAYPOINTS + 1);
  const destino = usadas[usadas.length - 1];
  const meio = usadas.slice(0, -1);
  const q = new URLSearchParams({ api: '1' });
  if (origem && destinoTexto(origem)) q.set('origin', destinoTexto(origem));
  q.set('destination', destinoTexto(destino));
  if (meio.length) q.set('waypoints', meio.map(destinoTexto).join('|'));
  q.set('travelmode', 'driving');
  return { url: `https://www.google.com/maps/dir/?${q.toString()}`, incluidas: usadas.length, restantes: pontos.length - usadas.length };
}
