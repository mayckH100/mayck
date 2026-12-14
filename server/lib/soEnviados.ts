import type { z } from 'zod';

/**
 * v1.66.1: valida um PUT/PATCH parcial e devolve SÓ os campos que vieram no corpo.
 * No zod 4, `schema.partial()` aplica os `.default()` dos campos não enviados (ex.: kind → 'MEETING',
 * avisoDias → 30, valorCents → 0, textos → ''), e o update zerava o que o cliente não mandou.
 * `extras` mantém chaves que o handler quer sempre (ex.: um default próprio do PATCH).
 */
export function soEnviados<S extends z.ZodType>(schema: S, body: unknown, extras: readonly string[] = []): z.infer<S> {
  const enviado = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const parsed = schema.parse(enviado) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(parsed).filter(([k]) => k in enviado || extras.includes(k))) as z.infer<S>;
}
