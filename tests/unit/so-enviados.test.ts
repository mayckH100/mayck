/** v1.66.1 — soEnviados: PUT parcial devolve só os campos enviados (sem os .default() do zod 4). */
import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { soEnviados } from '../../server/lib/soEnviados.js';

const s = z.object({ kind: z.enum(['MEETING', 'TASK']).default('MEETING'), nome: z.string().default(''), avisoDias: z.number().default(30), ativo: z.boolean().default(true) });

describe('soEnviados', () => {
  it('o partial do zod 4 aplica os defaults (o bug) e soEnviados não', () => {
    expect(s.partial().parse({ nome: 'x' })).toMatchObject({ kind: 'MEETING', avisoDias: 30, ativo: true });
    expect(soEnviados(s.partial(), { nome: 'x' })).toEqual({ nome: 'x' });
  });
  it('mantém valores enviados, inclusive falsy, e as chaves extras pedidas', () => {
    expect(soEnviados(s.partial(), { ativo: false, avisoDias: 0, nome: '' })).toEqual({ ativo: false, avisoDias: 0, nome: '' });
    expect(soEnviados(s.partial().extend({ escopo: z.enum(['P']).default('P') }), {}, ['escopo'])).toEqual({ escopo: 'P' });
  });
  it('continua validando e aceita corpo vazio', () => {
    expect(() => soEnviados(s.partial(), { avisoDias: 'a' })).toThrow();
    expect(soEnviados(s.partial(), undefined)).toEqual({});
  });
});
