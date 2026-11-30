import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../db.js';
import { hmacSha256Hex, randomToken } from '../lib/crypto.js';
import { HttpError } from '../lib/http.js';
import { config, env, isProd } from '../config.js';

/**
 * Sessão por cookie httpOnly (como no MCKBOT): o cookie leva um token aleatório; no banco fica só o HMAC dele
 * (chave SESSION_SECRET). Validade de 30 dias, renovada pelo uso. Proteção CSRF: cabeçalho X-Requested-With
 * obrigatório em requisições que alteram dados + X-CSRF-Token igual ao da sessão + origem do próprio app.
 */
export const COOKIE = 'kofre_sid';
const TTL_MS = 30 * 24 * 3600 * 1000;
const SEEN_EVERY_MS = 5 * 60 * 1000;
export const sessionId = (token: string) => hmacSha256Hex(config.sessionSecret, `sess:${token}`);

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { auth?: { userId: string; sessionId: string; csrfToken: string; isSuperAdmin: boolean } }
  }
}

export async function createSession(res: Response, req: Request, userId: string) {
  const token = randomToken();
  const csrfToken = randomToken(24);
  await prisma.session.create({
    data: { id: sessionId(token), userId, csrfToken, ip: req.ip ?? null, userAgent: String(req.headers['user-agent'] ?? '').slice(0, 200), expiresAt: new Date(Date.now() + TTL_MS) },
  });
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: env('COOKIE_SECURE') ? env('COOKIE_SECURE') === 'true' : isProd(), maxAge: TTL_MS, path: '/' });
  return csrfToken;
}

export async function destroySession(req: Request, res: Response) {
  const token = req.cookies?.[COOKIE];
  if (token) await prisma.session.deleteMany({ where: { id: sessionId(token) } });
  res.clearCookie(COOKIE, { path: '/' });
}

export async function loadSession(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = req.cookies?.[COOKIE];
    if (!token) return next();
    const session = await prisma.session.findUnique({ where: { id: sessionId(token) } });
    if (!session || session.expiresAt < new Date()) return next();
    const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { isSuperAdmin: true, disabledAt: true } });
    if (!user || user.disabledAt) return next();
    req.auth = { userId: session.userId, sessionId: session.id, csrfToken: session.csrfToken, isSuperAdmin: user.isSuperAdmin };
    if (!session.lastSeenAt || Date.now() - session.lastSeenAt.getTime() > SEEN_EVERY_MS) {
      prisma.session.updateMany({ where: { id: session.id }, data: { lastSeenAt: new Date(), expiresAt: new Date(Date.now() + TTL_MS) } }).catch(() => undefined);
      prisma.user.updateMany({ where: { id: session.userId }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
    }
    next();
  } catch (e) { next(e); }
}

export function allowedOrigins(req: Request): Set<string> {
  const out = new Set<string>();
  for (const raw of [env('PUBLIC_URL'), env('APP_URL'), env('RENDER_EXTERNAL_URL'), ...env('ALLOWED_ORIGINS').split(',')]) {
    try { if (raw && raw.trim()) out.add(new URL(raw.trim()).origin); } catch { /* ignora */ }
  }
  const host = req.get('host');
  if (host) out.add(`${req.protocol}://${host}`);
  return out;
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
export function csrfProtection(req: Request, _res: Response, next: NextFunction) {
  if (SAFE.has(req.method)) return next();
  const origin = req.headers.origin;
  if (origin === 'null' || (origin !== undefined && !allowedOrigins(req).has(origin))) return next(new HttpError(403, 'Origem não permitida'));
  if (req.headers['x-requested-with'] !== 'kofre') return next(new HttpError(403, 'Falha na verificação CSRF'));
  if (req.auth && req.headers['x-csrf-token'] !== req.auth.csrfToken) return next(new HttpError(403, 'Token CSRF inválido. Recarregue a página.'));
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) return next(new HttpError(401, 'Faça login para continuar.'));
  next();
}

export function requireSuperAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) return next(new HttpError(401, 'Faça login para continuar.'));
  if (!req.auth.isSuperAdmin) return next(new HttpError(403, 'Acesso restrito ao Master.'));
  next();
}
