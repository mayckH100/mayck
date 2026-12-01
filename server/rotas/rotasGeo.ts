/**
 * v1.63.0 — MCK ROTAS: distância em linha reta (Haversine) e "Ordenar pela mais próxima" (vizinho mais próximo).
 * Funções puras, usadas na tela (gestor e motorista, antes de iniciar) e nos testes.
 */
export interface Coord { lat: number; lng: number }
export interface ParadaGeo { id: string; tipo: string; lat?: number | null; lng?: number | null }

export const temCoord = (p: { lat?: number | null; lng?: number | null }): p is Coord =>
  p.lat != null && p.lng != null && Number.isFinite(p.lat) && Number.isFinite(p.lng);

/** Distância em km entre dois pontos (linha reta, raio médio da Terra 6371 km). */
export function haversineKm(a: Coord, b: Coord): number {
  const rad = (g: number) => (g * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Distâncias até esta diferença (km) contam como empate e vão para o desempate. */
export const EMPATE_KM = 0.3;

/**
 * Vizinho mais próximo: a partir de `inicio` (posição do celular), vai sempre para a parada mais perto.
 * - Coletas vêm antes das entregas (não dá para entregar antes de coletar).
 * - Sem `inicio`, começa pela primeira parada com coordenadas (de preferência uma coleta), que fica em 1º.
 * - Empate (até EMPATE_KM de diferença): vai antes quem tem menor `desempate` (ex.: minutos até o local fechar).
 * - Paradas sem coordenadas vão para o fim, na ordem em que estavam.
 */
export function ordenarMaisProxima<T extends ParadaGeo>(paradas: T[], inicio?: Coord | null, desempate?: (p: T) => number | null): T[] {
  const semCoord = paradas.filter((p) => !temCoord(p));
  const coletas = paradas.filter((p) => temCoord(p) && p.tipo === 'COLETA');
  const demais = paradas.filter((p) => temCoord(p) && p.tipo !== 'COLETA');
  const out: T[] = [];
  let atual: Coord | null = inicio && temCoord(inicio) ? inicio : null;
  if (!atual) {
    const primeira = coletas[0] ?? demais[0];
    if (!primeira) return [...semCoord];
    out.push(primeira);
    (coletas[0] === primeira ? coletas : demais).shift();
    atual = primeira as unknown as Coord;
  }
  const chave = (p: T) => { const d = desempate?.(p); return d == null ? Number.POSITIVE_INFINITY : d; };
  for (const grupo of [coletas, demais]) {
    const resto = [...grupo];
    while (resto.length) {
      const dist = resto.map((p) => haversineKm(atual!, p as unknown as Coord));
      const min = Math.min(...dist);
      let melhor = -1;
      for (let i = 0; i < resto.length; i++) {
        if (dist[i] - min > EMPATE_KM) continue;
        if (melhor < 0 || chave(resto[i]) < chave(resto[melhor]) || (chave(resto[i]) === chave(resto[melhor]) && dist[i] < dist[melhor])) melhor = i;
      }
      const [p] = resto.splice(melhor, 1);
      out.push(p);
      atual = p as unknown as Coord;
    }
  }
  return [...out, ...semCoord];
}

/** Soma das distâncias em linha reta ao longo da ordem (a partir de `inicio`, se houver). */
export function kmTotalReta(paradas: ParadaGeo[], inicio?: Coord | null): number {
  let atual: Coord | null = inicio && temCoord(inicio) ? inicio : null;
  let total = 0;
  for (const p of paradas) {
    if (!temCoord(p)) continue;
    if (atual) total += haversineKm(atual, p);
    atual = p;
  }
  return total;
}
