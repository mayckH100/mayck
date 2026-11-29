import './env.js';
import { describe, it, expect } from 'vitest';
import { createApp } from '../app.js';
import { outbox } from '../lib/mailer.js';
import { Client, signup } from './helpers.js';

const app = createApp({ staticDir: null });
// JPEG mínimo (cabeçalho FFD8FF) — o servidor confere os bytes, não a extensão.
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);

describe('Perfil', () => {
  it('edita o nome', async () => {
    const { c } = await signup(app);
    const r = await c.put('/api/perfil', { name: 'Nome Novo' });
    expect(r.body.user.name).toBe('Nome Novo');
    expect((await c.put('/api/perfil', { name: 'a' })).status).toBe(400);
  });

  it('troca a senha pedindo a atual e encerra as outras sessões', async () => {
    const { c, email } = await signup(app, { password: 'senha-antiga-1' });
    const other = new Client(app);
    const lr = await other.post('/api/auth/login', { identifier: email, password: 'senha-antiga-1' });
    other.csrf = lr.body.csrfToken;
    expect((await c.post('/api/perfil/senha', { atual: 'errada-xx', nova: 'senha-nova-123' })).status).toBe(400);
    expect((await c.post('/api/perfil/senha', { atual: 'senha-antiga-1', nova: 'curta' })).status).toBe(400);
    expect((await c.post('/api/perfil/senha', { atual: 'senha-antiga-1', nova: 'senha-nova-123' })).status).toBe(200);
    expect((await c.get('/api/auth/me')).status).toBe(200);
    expect((await other.get('/api/auth/me')).status).toBe(401);
    expect((await new Client(app).post('/api/auth/login', { identifier: email, password: 'senha-nova-123' })).status).toBe(200);
    expect(outbox.some((m) => m.kind === 'password_changed' && m.to === email)).toBe(true);
  });

  it('foto: aceita imagem pequena, recusa grande ou que não é imagem, só o dono vê', async () => {
    const { c } = await signup(app);
    const ok = await c.put('/api/perfil/foto', { dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}` });
    expect(ok.status).toBe(200);
    expect(ok.body.user.avatarUrl).toMatch(/^\/api\/perfil\/foto\?v=\d+/);
    const img = await c.get('/api/perfil/foto');
    expect(img.headers['content-type']).toBe('image/jpeg');
    expect(Buffer.from(img.body).subarray(0, 3)).toEqual(jpeg.subarray(0, 3));
    expect((await new Client(app).get('/api/perfil/foto')).status).toBe(401);
    const big = Buffer.concat([jpeg, Buffer.alloc(310 * 1024)]);
    expect((await c.put('/api/perfil/foto', { dataUrl: `data:image/jpeg;base64,${big.toString('base64')}` })).status).toBe(413);
    expect((await c.put('/api/perfil/foto', { dataUrl: `data:image/png;base64,${Buffer.from('não sou png').toString('base64')}` })).status).toBe(400);
    const del = await c.agent.delete('/api/perfil/foto').set({ 'X-Requested-With': 'kofre', 'X-CSRF-Token': c.csrf });
    expect(del.body.user.avatarUrl).toBeNull();
  });
});
