import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http.js';
import { requireAuth } from '../auth/session.js';
import { requireActiveSubscription } from '../billing/routes.js';
import { hojeSP, resolverIntencao, validarBruta, type IntencaoBruta } from './intencao.js';
import { interpretarPorRegras } from './regras.js';
import { interpretador } from './modelo.js';

/**
 * 2.10.0 — MCK Kofre IA (/api/ia). SOMENTE consulta: não há rota que crie, altere ou apague nada.
 *  POST /chat  { pergunta, historico?: string[], anteriores?: intenção[] } → { intencao (resolvida), bruta }
 * Usa sempre o usuário da sessão (o corpo não aceita id de usuário/empresa: campos extras são descartados).
 * O servidor só interpreta; os valores são calculados no app sobre os dados da própria pessoa.
 * Limite: 30 perguntas por hora por usuário (memória do processo). Nada da pergunta vai para log.
 */
export const iaRouter = Router();
iaRouter.use(requireAuth, requireActiveSubscription);

export const IA_LIMITE_HORA = 30;
const JANELA_MS = 60 * 60 * 1000;
const usos = new Map<string, number[]>();
export const MSG_INDISPONIVEL = 'MCK IA indisponível no momento';

export function consumirCota(userId: string, agora = Date.now()): boolean {
  const lista = (usos.get(userId) ?? []).filter((t) => agora - t < JANELA_MS);
  if (lista.length >= IA_LIMITE_HORA) { usos.set(userId, lista); return false; }
  lista.push(agora);
  usos.set(userId, lista);
  return true;
}
export function limparCotasForTests() { usos.clear(); }

const corpo = z.object({
  pergunta: z.string().trim().min(1, 'Escreva sua pergunta.').max(300, 'Pergunta longa demais (até 300 caracteres).'),
  historico: z.array(z.string().max(300)).max(20).optional().default([]),
  anteriores: z.array(z.unknown()).max(2).optional().default([]),
}).strip();

iaRouter.post('/chat', (req, res, next) => {
  const parsed = corpo.safeParse(req.body ?? {});
  if (!parsed.success) return next(new HttpError(400, parsed.error.issues[0]?.message || 'Pergunta inválida'));
  if (!consumirCota(req.auth!.userId)) {
    return res.status(429).json({ error: `Você chegou ao limite de ${IA_LIMITE_HORA} perguntas por hora na MCK IA. Tente de novo mais tarde.` });
  }
  const { pergunta, historico } = parsed.data;
  const anteriores = parsed.data.anteriores.map(validarBruta).filter((x): x is IntencaoBruta => !!x);
  const hoje = hojeSP();
  (async () => {
    let bruta: IntencaoBruta | null = null;
    try { bruta = await interpretador().interpretar(pergunta, historico.slice(-10), anteriores, hoje); } catch { bruta = null; }
    if (!bruta) bruta = interpretarPorRegras(pergunta, anteriores, hoje);
    const intencao = resolverIntencao(bruta, hoje);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ intencao, bruta });
  })().catch(() => { if (!res.headersSent) res.status(503).json({ error: MSG_INDISPONIVEL }); });
});
