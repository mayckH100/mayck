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

// ---------------- v1.63.1: endereço da parada ----------------
export interface ParadaEndereco { nome?: string; endereco?: string; cidade?: string; uf?: string; cep?: string; lat?: number | null; lng?: number | null }

/** Começo típico de logradouro (Rua, Av., Estrada, Rodovia…) seguido de algum número: "Rua Itapetininga 144". */
const LOGRADOURO = /^(rua|r\.|av\.?|avenida|al\.?|alameda|estr\.?|estrada|rod\.?|rodovia|trav\.?|travessa|tv\.?|pra[çc]a|p[çc]a\.?|largo|lgo\.?|via|viela|vila|ladeira|passagem|servid[ãa]o|beco)\s+\S.*\d/i;
/** O texto parece um endereço (logradouro com número, ou um CEP)? */
export const pareceEndereco = (s?: string | null) => { const t = (s ?? '').trim(); return !!t && (LOGRADOURO.test(t) || /\b\d{5}-?\d{3}\b/.test(t)); };

/** O nome está sendo usado como endereço (parada sem endereço cujo nome parece endereço)? */
const nomeEhEndereco = (p: ParadaEndereco) => !(p.endereco ?? '').trim() && pareceEndereco(p.nome);

/** Nome para mostrar: vazio quando o nome, na verdade, é o endereço. */
export const nomeParada = (p: ParadaEndereco) => (nomeEhEndereco(p) ? '' : (p.nome ?? '').trim());

/**
 * Endereço completo da parada: rua + cidade/UF/CEP (sem repetir o que já está escrito na rua).
 * Sem endereço, mas com nome que parece endereço, usa o nome.
 */
export function enderecoParada(p: ParadaEndereco): string {
  const base = ((p.endereco ?? '').trim() || (nomeEhEndereco(p) ? (p.nome ?? '').trim() : ''));
  const baixo = base.toLowerCase();
  const extras = [p.cidade, (p.uf ?? '').toUpperCase(), p.cep].map((x) => (x ?? '').trim()).filter((x) => x && !baixo.includes(x.toLowerCase()));
  return [base, ...extras].filter(Boolean).join(', ');
}

/** Ponto de navegação (Waze/Maps) da parada, com o endereço completo. */
export const pontoParada = (p: ParadaEndereco): PontoNav => ({ endereco: enderecoParada(p), lat: p.lat ?? null, lng: p.lng ?? null });
