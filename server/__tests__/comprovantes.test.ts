import './env.js';
import { describe, it, expect, beforeAll, afterEach, beforeEach } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../db.js';
import { signup, type Client } from './helpers.js';
import { FakeSock } from './fakeSock.js';
import { qrManager } from '../whatsapp/manager.js';
import { CATEGORIAS, normalizeExtraction, setExtractorForTests, setGeminiFetchForTests, geminiExtractor, type Extraction } from '../comprovantes/extrator.js';
import { CATEGORIES } from '../../src/lib/categories.js';
import {
  MSG, parseCategoria, parseCorrecao, parseData, parsePagamento, parseValor, resetComprovantesForTests, tickComprovantes,
} from '../comprovantes/service.js';

const app = createApp({ staticDir: null });
let m: Client;
const KOFRE = '5511988887777';
const digitsOf = (celular: string) => '55' + celular.replace(/\D/g, '');
let sock: FakeSock;
let files = new Map<string, Buffer>();
let reads: Extraction[] = [];
let extractCalls = 0;

const conf = (v = 0.95) => ({ valor: v, data: v, estabelecimento: v, categoria: v, pagamento: v });
const restaurante = (over: Partial<Extraction> = {}): Extraction => ({
  ehComprovante: true, valorCents: 8590, data: '2026-12-01', estabelecimento: 'Cantina da Nona', descricao: 'Restaurante',
  categoria: 'Alimentação', pagamento: 'credito', confianca: conf(), ...over,
});
let seq = 0;
async function photo(phone: string, bytes = `foto-${++seq}`, extra: { size?: number; mime?: string } = {}) {
  const id = `IMG${seq}-${Math.random()}`;
  files.set(id, Buffer.from(bytes));
  await qrManager.incomingForTests({
    key: { remoteJid: `${phone}@s.whatsapp.net`, fromMe: false, id },
    message: { imageMessage: { mimetype: extra.mime ?? 'image/jpeg', fileLength: extra.size ?? bytes.length, caption: '' } },
  } as any);
}
const text = (phone: string, t: string) => qrManager.incomingForTests({ key: { remoteJid: `${phone}@s.whatsapp.net`, fromMe: false, id: `T${Math.random()}` }, message: { conversation: t } } as any);
const last = () => sock.sent.at(-1)?.text ?? '';

/** Cadastro com o WhatsApp do Kofre desligado (o código do celular cai na caixa em memória dos testes). */
async function signupOff() {
  qrManager.attachForTests(null);
  try { return await signup(app); } finally { qrManager.attachForTests(sock, KOFRE); }
}
async function client() {
  const u = await signupOff();
  expect((await u.c.post('/api/alertas/whatsapp/usar-cadastro', { optIn: true })).status).toBe(200);
  return { ...u, phone: digitsOf(u.celular), userId: u.me.user.id as string };
}

beforeAll(async () => { m = (await signup(app, { email: 'maycksilvacf@gmail.com', name: 'Mayck' })).c; });
beforeEach(() => {
  sock = new FakeSock();
  qrManager.attachForTests(sock, KOFRE);
  files = new Map();
  reads = [];
  extractCalls = 0;
  qrManager.setMediaDownloaderForTests(async (msg) => files.get(msg.key.id!)!);
  setExtractorForTests({ name: 'teste', extract: async () => { extractCalls++; const r = reads.shift(); if (!r) throw new Error('sem leitura simulada'); return r; } });
});
afterEach(() => {
  qrManager.resetForTests();
  qrManager.setMediaDownloaderForTests(null);
  setExtractorForTests(null);
  resetComprovantesForTests();
});

describe('2.7.0 — comprovantes pelo WhatsApp', () => {
  it('tudo confiável: cria confirmado, responde o resumo e o app importa (lista, arquivo, importado)', async () => {
    const u = await client();
    reads.push(restaurante());
    await photo(u.phone, 'jpeg-restaurante');
    expect(last()).toBe('✅ Despesa lançada: Restaurante (Cantina da Nona) · R$ 85,90 · 01/12/2026 · Alimentação · Cartão de crédito. Responda DESFAZER para cancelar.');
    const item = await prisma.comprovanteLancamento.findFirstOrThrow({ where: { userId: u.userId } });
    expect(item.status).toBe('confirmado');
    expect(item.source).toBe('whatsapp');
    expect(item.imageHash).toMatch(/^[0-9a-f]{64}$/);
    // App: lista, arquivo e importado
    const r = await u.c.get('/api/comprovantes');
    expect(r.status).toBe(200);
    expect(r.body.confirmados).toHaveLength(1);
    expect(r.body.confirmados[0]).toMatchObject({ id: item.id, descricao: 'Restaurante', valorCents: 8590, data: '2026-12-01', categoria: 'Alimentação', pagamento: 'credito', pagamentoLabel: 'Cartão de crédito', temArquivo: true, origem: 'whatsapp' });
    const f = await u.c.get(`/api/comprovantes/${item.id}/arquivo`).buffer(true).parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (c: Buffer) => ch.push(c)); res.on('end', () => cb(null, Buffer.concat(ch))); });
    expect(f.status).toBe(200);
    expect(f.headers['content-type']).toContain('image/jpeg');
    expect((f.body as Buffer).toString()).toBe('jpeg-restaurante');
    expect((await u.c.post(`/api/comprovantes/${item.id}/importado`)).status).toBe(200);
    expect((await u.c.post(`/api/comprovantes/${item.id}/importado`)).status).toBe(200); // idempotente
    expect((await u.c.get('/api/comprovantes')).body.confirmados).toHaveLength(0);
    const after = await prisma.comprovanteLancamento.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe('importado');
    expect(after.importedAt).not.toBeNull();
    // Outro usuário não vê nem mexe
    const other = await signupOff();
    expect((await other.c.get(`/api/comprovantes/${item.id}/arquivo`)).status).toBe(404);
    expect((await other.c.post(`/api/comprovantes/${item.id}/cancelar`)).status).toBe(404);
    // DESFAZER depois de importado: avisa para apagar no app
    await text(u.phone, 'desfazer');
    expect(last()).toBe(MSG.jaImportado);
  });

  it('campo em dúvida: pergunta com "?" e SIM confirma', async () => {
    const u = await client();
    reads.push(restaurante({ pagamento: 'pix', confianca: { ...conf(), pagamento: 0.4 } }));
    await photo(u.phone);
    expect(last()).toContain('🧾 Li este comprovante: Restaurante (Cantina da Nona) · R$ 85,90 · 01/12/2026 · Alimentação · Pix?');
    expect(last()).toContain('Responda SIM para lançar, ou corrija assim: valor 85,90 / data 01/12 / categoria alimentação / pagamento pix');
    let item = await prisma.comprovanteLancamento.findFirstOrThrow({ where: { userId: u.userId } });
    expect(item.status).toBe('aguardando_confirmacao');
    expect(item.expiresAt!.getTime() - item.createdAt.getTime()).toBeGreaterThan(23.9 * 3600_000);
    const r = await u.c.get('/api/comprovantes');
    expect(r.body.aguardando[0].duvidas).toEqual(['pagamento']);
    expect(r.body.confirmados).toHaveLength(0);
    await text(u.phone, 'Sim!');
    item = await prisma.comprovanteLancamento.findUniqueOrThrow({ where: { id: item.id } });
    expect(item.status).toBe('confirmado');
    expect(last()).toContain('✅ Despesa lançada:');
    // SIM de novo sem pendência: não é tratado (conversa comum)
    const n = sock.sent.length;
    await text(u.phone, 'sim');
    expect(sock.sent.length).toBe(n);
  });

  it('correção pelo WhatsApp, depois SIM; NÃO cancela; DESFAZER cancela um confirmado', async () => {
    const u = await client();
    reads.push(restaurante({ valorCents: null, data: null, confianca: { ...conf(), valor: 0, data: 0 } }));
    await photo(u.phone);
    expect(last()).toContain('valor ?');
    await text(u.phone, 'valor 85,90 / data 01/12 / categoria alimentação / pagamento pix');
    let item = await prisma.comprovanteLancamento.findFirstOrThrow({ where: { userId: u.userId } });
    expect(item).toMatchObject({ valorCents: 8590, data: '2026-12-01', categoria: 'Alimentação', pagamento: 'pix', status: 'aguardando_confirmacao' });
    expect(last()).toMatch(/^Corrigido\. 🧾 Li este comprovante: Restaurante \(Cantina da Nona\) · R\$ 85,90 · 01\/12\/2026 · Alimentação · Pix\n/);
    await text(u.phone, 'valor abc');
    expect(last()).toBe(MSG.correcaoInvalida);
    await text(u.phone, 'SIM');
    item = await prisma.comprovanteLancamento.findUniqueOrThrow({ where: { id: item.id } });
    expect(item.status).toBe('confirmado');
    await text(u.phone, 'DESFAZER');
    expect(last()).toBe(MSG.desfeito);
    expect((await prisma.comprovanteLancamento.findUniqueOrThrow({ where: { id: item.id } })).status).toBe('cancelado');

    reads.push(restaurante({ valorCents: 1200, estabelecimento: 'Padaria', confianca: { ...conf(), categoria: 0.2 } }));
    await photo(u.phone);
    await text(u.phone, 'não');
    expect(last()).toBe(MSG.cancelado);
    expect(await prisma.comprovanteLancamento.count({ where: { userId: u.userId, status: 'cancelado' } })).toBe(2);
  });

  it('duplicado pela mesma foto (hash) e pelo mesmo gasto (valor+data+estabelecimento)', async () => {
    const u = await client();
    reads.push(restaurante());
    await photo(u.phone, 'mesma-foto');
    await photo(u.phone, 'mesma-foto');
    expect(extractCalls).toBe(1); // nem chama a IA
    expect(last()).toMatch(/^Esse comprovante já foi enviado em \d{2}\/\d{2}\. Não lancei de novo\.$/);
    reads.push(restaurante({ estabelecimento: 'CANTINA  da  Noná' }));
    await photo(u.phone, 'outra-foto-do-mesmo-cupom');
    expect(last()).toMatch(/já foi enviado em/);
    expect(await prisma.comprovanteLancamento.count({ where: { userId: u.userId } })).toBe(1);
    // Cancelado não conta como duplicado
    await prisma.comprovanteLancamento.updateMany({ where: { userId: u.userId }, data: { status: 'cancelado' } });
    reads.push(restaurante());
    await photo(u.phone, 'mesma-foto');
    expect(await prisma.comprovanteLancamento.count({ where: { userId: u.userId, status: 'confirmado' } })).toBe(1);
  });

  it('quem não deu permissão recebe só a instrução (2.7.1) e nada é lido; SAIR bloqueia sem resposta', async () => {
    reads.push(restaurante());
    await photo('5521991112222');
    expect(sock.sent.map((x) => x.text)).toEqual([MSG.naoVinculado]);
    expect(extractCalls).toBe(0);
    const u = await signupOff(); // sem permissão
    await photo(digitsOf(u.celular));
    expect(sock.sent.length).toBe(2);
    expect(last()).toBe(MSG.naoVinculado);
    expect(extractCalls).toBe(0);
    const c = await client();
    await text(c.phone, 'SAIR');
    const n = sock.sent.length;
    await photo(c.phone);
    expect(sock.sent.length).toBe(n);
    expect(await prisma.comprovanteLancamento.count({ where: { userId: c.userId } })).toBe(0);
  });

  it('sem chave da IA: resposta educada (uma por hora) e Master mostra desativada', async () => {
    setExtractorForTests(null);
    delete process.env.GEMINI_API_KEY;
    const u = await client();
    await photo(u.phone);
    expect(last()).toBe(MSG.semLeitura);
    await photo(u.phone);
    expect(sock.sent.filter((s) => s.text === MSG.semLeitura)).toHaveLength(1);
    expect(await prisma.comprovanteLancamento.count({ where: { userId: u.userId } })).toBe(0);
    const r = await m.get('/api/master/whatsapp');
    expect(r.body.comprovantes).toEqual({ enabled: false, model: null });
  });

  it('assinatura vencida: não lê; limite diário; arquivo grande; imagem que não é comprovante', async () => {
    const u = await client();
    await prisma.subscription.update({ where: { userId: u.userId }, data: { validUntil: new Date(Date.now() - 1000) } });
    reads.push(restaurante());
    await photo(u.phone);
    expect(last()).toBe(MSG.semAssinatura);
    expect(extractCalls).toBe(0);
    reads.length = 0;
    const v = await client();
    const prev = process.env.KOFRE_COMPROVANTES_DIA;
    process.env.KOFRE_COMPROVANTES_DIA = '2';
    try {
      reads.push(restaurante({ valorCents: 100 }), restaurante({ valorCents: 200 }));
      await photo(v.phone); await photo(v.phone);
      await photo(v.phone);
      expect(last()).toBe(MSG.limite(2));
      expect(extractCalls).toBe(2);
    } finally { if (prev === undefined) delete process.env.KOFRE_COMPROVANTES_DIA; else process.env.KOFRE_COMPROVANTES_DIA = prev; }
    const w = await client();
    await photo(w.phone, 'x', { size: 6 * 1024 * 1024 });
    expect(last()).toBe(MSG.grande);
    reads.push(restaurante({ ehComprovante: false }));
    await photo(w.phone);
    expect(last()).toBe(MSG.ilegivel);
    expect(await prisma.comprovanteLancamento.count({ where: { userId: w.userId } })).toBe(0);
  });

  it('app: confirmar com correções e cancelar itens aguardando', async () => {
    const u = await client();
    reads.push(restaurante({ confianca: { ...conf(), categoria: 0.3 } }), restaurante({ valorCents: 999, confianca: { ...conf(), data: 0.3 } }));
    await photo(u.phone); await photo(u.phone);
    const r = await u.c.get('/api/comprovantes');
    expect(r.body.aguardando).toHaveLength(2);
    const [a, b] = r.body.aguardando;
    expect((await u.c.post(`/api/comprovantes/${a.id}/confirmar`, { categoria: 'Inexistente' })).status).toBe(400);
    const c = await u.c.post(`/api/comprovantes/${a.id}/confirmar`, { categoria: 'Lazer', pagamento: 'debito', valorCents: 9000 });
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ status: 'confirmado', categoria: 'Lazer', pagamento: 'debito', valorCents: 9000 });
    expect((await u.c.post(`/api/comprovantes/${a.id}/confirmar`, {})).status).toBe(409);
    expect((await u.c.post(`/api/comprovantes/${b.id}/cancelar`)).status).toBe(200);
    const after = await u.c.get('/api/comprovantes');
    expect(after.body.aguardando).toHaveLength(0);
    expect(after.body.confirmados.map((x: any) => x.id)).toEqual([a.id]);
  });

  it('limpeza: pendentes vencem em 24 h; imagem apagada 7 dias após importar', async () => {
    const u = await client();
    reads.push(restaurante({ confianca: { ...conf(), valor: 0.1 } }), restaurante({ valorCents: 4321 }));
    await photo(u.phone); await photo(u.phone);
    const [p, ok] = await prisma.comprovanteLancamento.findMany({ where: { userId: u.userId }, orderBy: { createdAt: 'asc' } });
    await prisma.comprovanteLancamento.update({ where: { id: ok.id }, data: { status: 'importado', importedAt: new Date(Date.now() - 8 * 86400_000) } });
    const r = await tickComprovantes(new Date(Date.now() + 25 * 3600_000));
    expect(r.expirados).toBeGreaterThanOrEqual(1);
    expect((await prisma.comprovanteLancamento.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('cancelado');
    expect((await prisma.comprovanteLancamento.findUniqueOrThrow({ where: { id: ok.id } })).imageData).toBeNull();
  });

  it('leitores das respostas', () => {
    expect(parseValor('85,90')).toBe(8590);
    expect(parseValor('R$ 1.234,56')).toBe(123456);
    expect(parseValor('85.90')).toBe(8590);
    expect(parseValor('85')).toBe(8500);
    expect(parseValor('abc')).toBeNull();
    expect(parseData('01/12', '2026-12-03')).toBe('2026-12-01');
    expect(parseData('25/12', '2026-12-03')).toBe('2025-12-25'); // sem ano e no futuro: ano anterior
    expect(parseData('1/2/26', '2026-12-03')).toBe('2026-02-01');
    expect(parseData('31/02/2026', '2026-12-03')).toBeNull();
    expect(parseCategoria('alimentação')).toBe('Alimentação');
    expect(parseCategoria('farmácia')).toBe('Saúde');
    expect(parseCategoria('uber')).toBe('Transporte');
    expect(parseCategoria('xyz')).toBeNull();
    expect(parsePagamento('cartão de crédito')).toBe('credito');
    expect(parsePagamento('Débito')).toBe('debito');
    expect(parsePagamento('PIX')).toBe('pix');
    expect(parsePagamento('em espécie')).toBe('dinheiro');
    expect(parseCorrecao('valor 85,90 / data 01/12 / categoria alimentação / pagamento pix', '2026-12-03')).toEqual({ fields: { valorCents: 8590, data: '2026-12-01', categoria: 'Alimentação', pagamento: 'pix' }, erros: [] });
    expect(parseCorrecao('Valor: 12,50', '2026-12-03')).toEqual({ fields: { valorCents: 1250 }, erros: [] });
    expect(parseCorrecao('local Padaria Pão Quente, pagamento débito', '2026-12-03')).toEqual({ fields: { estabelecimento: 'Padaria Pão Quente', pagamento: 'debito' }, erros: [] });
    expect(parseCorrecao('data 99/99', '2026-12-03')?.erros).toEqual(['data']);
    expect(parseCorrecao('bom dia, tudo bem?', '2026-12-03')).toBeNull();
  });

  it('categorias do servidor = categorias do app; resposta da IA normalizada', async () => {
    expect([...CATEGORIAS]).toEqual([...CATEGORIES]);
    const n = normalizeExtraction({ ehComprovante: true, valorTotal: 85.9, data: '2026-12-01', estabelecimento: '  Cantina   da Nona ', descricao: 'Restaurante', categoria: 'Inventada', formaPagamento: 'credito', confianca: { valor: 2, data: 0.9, estabelecimento: 0.8, categoria: 0.9, pagamento: 'x' } });
    expect(n).toMatchObject({ valorCents: 8590, estabelecimento: 'Cantina da Nona', categoria: null, pagamento: 'credito' });
    expect(n.confianca).toEqual({ valor: 1, data: 0.9, estabelecimento: 0.8, categoria: 0, pagamento: 0 });
    expect(normalizeExtraction({ valorTotal: -3, data: '2026-13-45' })).toMatchObject({ valorCents: null, data: null });
    // Chamada REST ao Gemini (simulada): chave no cabeçalho, modelo configurável, JSON estruturado
    const prevKey = process.env.GEMINI_API_KEY, prevModel = process.env.KOFRE_IA_MODEL;
    process.env.GEMINI_API_KEY = 'chave-de-teste';
    process.env.KOFRE_IA_MODEL = 'modelo-x';
    let seen: { url: string; init: any } | null = null;
    setGeminiFetchForTests((async (url: any, init: any) => {
      seen = { url: String(url), init };
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ ehComprovante: true, valorTotal: 10, data: '2026-12-02', estabelecimento: 'Loja', descricao: 'Compra', categoria: 'Outros', formaPagamento: 'pix', confianca: conf() }) }] } }] }), { status: 200 });
    }) as typeof fetch);
    try {
      const out = await geminiExtractor.extract(Buffer.from('img'), 'image/jpeg', '2026-12-03');
      expect(out).toMatchObject({ valorCents: 1000, pagamento: 'pix', categoria: 'Outros' });
      expect(seen!.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/modelo-x:generateContent');
      expect(seen!.url).not.toContain('chave');
      expect(seen!.init.headers['x-goog-api-key']).toBe('chave-de-teste');
      const body = JSON.parse(seen!.init.body);
      expect(body.generationConfig.responseMimeType).toBe('application/json');
      expect(body.contents[0].parts[1].inline_data).toEqual({ mime_type: 'image/jpeg', data: Buffer.from('img').toString('base64') });
    } finally {
      setGeminiFetchForTests(null);
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = prevKey;
      if (prevModel === undefined) delete process.env.KOFRE_IA_MODEL; else process.env.KOFRE_IA_MODEL = prevModel;
    }
  });
});
