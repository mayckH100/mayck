import { describe, it, expect } from 'vitest';
import { erroDoLayout, grupoDoPapel, limparLayout, ocultoPara } from '../../server/lib/layoutMenu';
import { modulosVisiveis } from '../../web/src/modulos';

const tudo = { can: () => true, hasModule: () => true, superAdmin: false };

describe('Personalizar menu (v1.61.0)', () => {
  it('limpa chaves e grupos inválidos', () => {
    const l = limparLayout({ ocultar: { 'app:erp': ['funcionarios', 'funcionarios', 'x'], 'erp:/erp/bi': ['gestores'], 'app:master': ['gestores'], 'lixo': ['gestores'], 'bot:/kanban': [] } });
    expect(l).toEqual({ ocultar: { 'app:erp': ['funcionarios'], 'erp:/erp/bi': ['gestores'] } });
    expect(limparLayout('não é json')).toEqual({ ocultar: {} });
    expect(limparLayout(null)).toEqual({ ocultar: {} });
  });
  it('grupo pelo papel', () => {
    expect(grupoDoPapel('OWNER')).toBe('gestores');
    expect(grupoDoPapel('ADMIN')).toBe('gestores');
    expect(grupoDoPapel('AGENT')).toBe('funcionarios');
    expect(ocultoPara({ ocultar: { 'app:bot': ['funcionarios'] } }, 'app:bot', 'gestores')).toBe(false);
  });
  it('não deixa esconder todos os apps de um grupo', () => {
    expect(erroDoLayout({ ocultar: { 'app:erp': ['funcionarios'], 'app:rotas': ['funcionarios'], 'app:bot': ['funcionarios'], 'app:msg': ['funcionarios'] } })).toContain('funcionários');
    // v1.62.0: com o MCK ROTAS à mostra, ainda sobra um app
    expect(erroDoLayout({ ocultar: { 'app:erp': ['funcionarios'], 'app:bot': ['funcionarios'], 'app:msg': ['funcionarios'] } })).toBeNull();
    expect(erroDoLayout({ ocultar: { 'app:erp': ['funcionarios'], 'app:bot': ['funcionarios'] } })).toBeNull();
  });
  it('o menu respeita o layout por grupo', () => {
    const layout = { ocultar: { 'app:bot': ['funcionarios' as const], 'erp:/erp/bi': ['gestores' as const, 'funcionarios' as const] } };
    const dono = modulosVisiveis({ ...tudo, layout, role: 'OWNER' });
    expect(dono.map((m) => m.id)).toContain('bot');
    expect(dono.find((m) => m.id === 'erp')!.items.some((i) => i.to === '/erp/bi')).toBe(false);
    const func = modulosVisiveis({ ...tudo, layout, role: 'AGENT' });
    expect(func.map((m) => m.id)).not.toContain('bot');
    expect(modulosVisiveis(tudo).find((m) => m.id === 'erp')!.items.some((i) => i.to === '/erp/bi')).toBe(true);
  });
});
