/**
 * v1.63.0 — MCK ROTAS: geocodificação gratuita (endereço → lat/lng), guardada no próprio registro como cache.
 *  1) CEP com 8 dígitos: BrasilAPI CEP v2 (traz coordenadas para muitos CEPs);
 *  2) senão (ou sem coordenadas): Nominatim/OpenStreetMap, com User-Agent próprio e no máximo 1 pedido por segundo.
 * Falha nunca quebra nada: devolve null e a parada fica sem coordenadas (vai para o fim na ordenação).
 * Nos testes não sai para a internet: `geoTeste.fetch` simula as respostas.
 */
type Fetcher = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<any> }>;

export const geoTeste: { fetch: Fetcher | null; chamadas: string[] } = { fetch: null, chamadas: [] };

const USER_AGENT = 'MCK-ROTAS/1.63 (mckbot.onrender.com; mckdevbr@gmail.com)';
const TIMEOUT_MS = 8000;
const INTERVALO_NOMINATIM_MS = 1100;

function fetcher(): Fetcher | null {
  if (geoTeste.fetch) return geoTeste.fetch;
  if (process.env.NODE_ENV === 'test' || process.env.GEOCODE_DISABLED === 'true') return null;
  return (url, init) => fetch(url, init as RequestInit);
}

/** Fila do Nominatim: um pedido por vez, com pelo menos 1,1 s entre eles (regra de uso justo). */
let filaNominatim: Promise<unknown> = Promise.resolve();
let ultimoNominatim = 0;
function naFila<T>(fn: () => Promise<T>): Promise<T> {
  const r = filaNominatim.then(async () => {
    const espera = ultimoNominatim + INTERVALO_NOMINATIM_MS - Date.now();
    if (espera > 0 && !geoTeste.fetch) await new Promise((ok) => setTimeout(ok, espera));
    ultimoNominatim = Date.now();
    return fn();
  });
  filaNominatim = r.catch(() => undefined);
  return r;
}

const coordValida = (lat: unknown, lng: unknown) => {
  const a = Number(lat), b = Number(lng);
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 && !(a === 0 && b === 0) ? { lat: a, lng: b } : null;
};

export interface EnderecoGeo { endereco?: string; cidade?: string; uf?: string; cep?: string }

/** Texto de busca: "Rua A, 10, Osasco, SP, Brasil". */
export const textoBusca = (e: EnderecoGeo) => [e.endereco, e.cidade, e.uf].map((x) => (x ?? '').trim()).filter(Boolean).join(', ');

export async function geocodificar(e: EnderecoGeo): Promise<{ lat: number; lng: number; fonte: 'brasilapi' | 'nominatim' } | null> {
  const f = fetcher();
  if (!f) return null;
  const cep = (e.cep ?? '').replace(/\D/g, '');
  if (cep.length === 8) {
    try {
      const url = `https://brasilapi.com.br/api/cep/v2/${cep}`;
      geoTeste.chamadas.push(url);
      const r = await f(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (r.ok) {
        const j = await r.json();
        const c = coordValida(j?.location?.coordinates?.latitude, j?.location?.coordinates?.longitude);
        if (c) return { ...c, fonte: 'brasilapi' };
      }
    } catch { /* segue para o Nominatim */ }
  }
  const q = textoBusca(e) || (cep.length === 8 ? cep : '');
  if (!q) return null;
  try {
    return await naFila(async () => {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(`${q}, Brasil`)}`;
      geoTeste.chamadas.push(url);
      const r = await f(url, { headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'pt-BR' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!r.ok) return null;
      const j = await r.json();
      const c = Array.isArray(j) && j[0] ? coordValida(j[0].lat, j[0].lon) : null;
      return c ? { ...c, fonte: 'nominatim' as const } : null;
    });
  } catch {
    return null;
  }
}
