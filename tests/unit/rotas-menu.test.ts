import { describe, it, expect } from 'vitest';
import { moduloDaRota, modulosVisiveis, secaoDaRota, type Acesso } from '../../web/src/modulos';
import { limparLayout } from '../../server/lib/layoutMenu';
import { proximaData } from '../../web/src/rotas/comum';

// v1.62.0 — MCK ROTAS: cadastros só para proprietário/administrador; o funcionário vê só "Minhas rotas".
const papel = (role: 'OWNER' | 'ADMIN' | 'AGENT', mods = ['rotas']): Acesso => ({ can: (...r) => r.includes(role), hasModule: (m) => mods.includes(m), superAdmin: false, role });

describe('Menu do MCK ROTAS', () => {
  it('gestor vê Painel, Rotas e os cadastros', () => {
    const m = modulosVisiveis(papel('ADMIN')).find((x) => x.id === 'rotas')!;
    expect(m.label).toBe('MCK ROTAS');
    expect(m.home).toBe('/rotas');
    expect(m.items.map((i) => i.label)).toEqual(['Painel', 'Rotas', 'Veículos', 'Motoristas', 'Locais', 'Assinatura']); // v1.62.0: Assinatura do MCK ROTAS
  });
  it('funcionário vê só Minhas rotas', () => {
    const m = modulosVisiveis(papel('AGENT')).find((x) => x.id === 'rotas')!;
    expect(m.items.map((i) => i.to)).toEqual(['/rotas/minhas']);
  });
  it('sem o módulo "rotas", o app some', () => {
    expect(modulosVisiveis(papel('AGENT', ['inbox'])).map((x) => x.id)).not.toContain('rotas');
  });
  it('rota e seção no topo', () => {
    expect(moduloDaRota('/rotas').id).toBe('rotas');
    expect(moduloDaRota('/rotas/rotas/abc').id).toBe('rotas');
    expect(moduloDaRota('/relatorios', 'rotas')).toEqual({ id: 'rotas', comum: true });
    expect(secaoDaRota('/rotas')).toBe('Painel');
    expect(secaoDaRota('/rotas/rotas/abc')).toBe('Rotas');
    expect(secaoDaRota('/rotas/veiculos')).toBe('Veículos');
  });
  it('Personalizar menu aceita esconder o MCK ROTAS e seus itens', () => {
    const l = limparLayout({ ocultar: { 'app:rotas': ['funcionarios'], 'rotas:/rotas/locais': ['gestores'] } });
    expect(l.ocultar).toEqual({ 'app:rotas': ['funcionarios'], 'rotas:/rotas/locais': ['gestores'] });
    const dono = modulosVisiveis({ ...papel('OWNER'), layout: l });
    expect(dono.find((x) => x.id === 'rotas')!.items.some((i) => i.to === '/rotas/locais')).toBe(false);
    expect(modulosVisiveis({ ...papel('AGENT'), layout: l }).map((x) => x.id)).not.toContain('rotas');
  });
  it('próxima data do dia de pagamento', () => {
    expect(proximaData(20, new Date(2026, 10, 30)).toLocaleDateString('pt-BR')).toBe('20/12/2026');
    expect(proximaData(30, new Date(2026, 10, 30)).toLocaleDateString('pt-BR')).toBe('30/11/2026');
    expect(proximaData(31, new Date(2027, 1, 10)).getDate()).toBe(28); // fevereiro: último dia
  });
});
