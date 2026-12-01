/** v1.61.0 — Personalizar menu: salvo na organização, devolvido no /auth/me, só gestor altera. */
import { describe, it, expect, beforeAll } from 'vitest';
import { registerClient, Client } from '../helpers.js';

describe('Personalizar menu (v1.61.0)', () => {
  let owner: Client;
  beforeAll(async () => { owner = await registerClient(); });

  it('padrão vazio no /auth/me', async () => {
    expect((await owner.get('/api/auth/me')).body.org.layoutMenu).toEqual({ ocultar: {} });
  });
  it('salva, limpa lixo e devolve no /auth/me', async () => {
    const r = await owner.patch('/api/org', { layoutMenu: { ocultar: { 'app:bot': ['funcionarios'], 'erp:/erp/bi': ['gestores', 'funcionarios'], '<script>': ['gestores'] } } });
    expect(r.status).toBe(200);
    expect((await owner.get('/api/auth/me')).body.org.layoutMenu).toEqual({ ocultar: { 'app:bot': ['funcionarios'], 'erp:/erp/bi': ['gestores', 'funcionarios'] } });
  });
  it('recusa esconder todos os apps', async () => {
    const r = await owner.patch('/api/org', { layoutMenu: { ocultar: { 'app:erp': ['gestores'], 'app:rotas': ['gestores'], 'app:bot': ['gestores'], 'app:msg': ['gestores'] } } });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('pelo menos um app');
  });
  it('mostrar tudo zera', async () => {
    expect((await owner.patch('/api/org', { layoutMenu: { ocultar: {} } })).status).toBe(200);
    expect((await owner.get('/api/auth/me')).body.org.layoutMenu).toEqual({ ocultar: {} });
  });
});
