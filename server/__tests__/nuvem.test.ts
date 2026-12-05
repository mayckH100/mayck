import './env.js';
import { describe, it, expect } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../db.js';
import { Client, signup } from './helpers.js';

const app = createApp({ staticDir: null });
const backup = (n: number) => JSON.stringify({ app: 'minha-caixa-kofre', version: 2, bills: [{ id: 1, description: `Conta ${n}` }] });

describe('Dados na nuvem', () => {
  it('salva cifrado, lê de volta, recusa conflito e apaga', async () => {
    const { c } = await signup(app);
    expect((await c.get('/api/nuvem')).body.exists).toBe(false);
    const s1 = await c.put('/api/nuvem', { json: backup(1), baseRev: 0, deviceName: 'Celular' });
    expect(s1.status).toBe(200);
    expect(s1.body.rev).toBe(1);
    const row = await prisma.dadosNuvem.findFirstOrThrow({ where: { rev: 1, deviceName: 'Celular' }, orderBy: { createdAt: 'desc' } });
    expect(row.payload).not.toContain('Conta 1');
    const r = await c.get('/api/nuvem/dados');
    expect(JSON.parse(r.body.json).bills[0].description).toBe('Conta 1');
    // Outro aparelho com a rev antiga: conflito.
    expect((await c.put('/api/nuvem', { json: backup(2), baseRev: 0 })).status).toBe(409);
    expect((await c.put('/api/nuvem', { json: backup(2), baseRev: 1 })).body.rev).toBe(2);
    expect((await c.put('/api/nuvem', { json: '{"app":"outro"}', baseRev: 2 })).status).toBe(400);
    expect((await c.del('/api/nuvem')).body.exists).toBe(false);
    expect((await c.get('/api/nuvem/dados')).status).toBe(404);
  });

  it('só o dono vê e exige login', async () => {
    const a = await signup(app);
    const b = await signup(app);
    await a.c.put('/api/nuvem', { json: backup(9), baseRev: 0 });
    expect((await b.c.get('/api/nuvem')).body.exists).toBe(false);
    expect((await new Client(app).get('/api/nuvem')).status).toBe(401);
  });
});
