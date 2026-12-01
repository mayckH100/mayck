import { describe, it, expect } from 'vitest';
import { effectiveModules, accessOf } from '../../server/lib/permissions';

describe('MCK ROTAS só para funcionário liberado (v1.62.0)', () => {
  it('funcionário com acesso "tudo" não ganha o MCK ROTAS', () => {
    expect(effectiveModules('AGENT', accessOf('AGENT', { modules: null }))).not.toContain('rotas');
  });
  it('funcionário com rotas marcado em Equipe tem o MCK ROTAS', () => {
    expect(effectiveModules('AGENT', accessOf('AGENT', { modules: JSON.stringify(['inbox', 'rotas']) }))).toContain('rotas');
  });
  it('administrador continua com o MCK ROTAS', () => {
    expect(effectiveModules('ADMIN', accessOf('ADMIN', { modules: null }))).toContain('rotas');
  });
});
