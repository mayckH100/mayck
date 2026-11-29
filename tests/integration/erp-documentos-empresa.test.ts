/** v1.60.0 — Documentos da empresa: cadastro, arquivo, vencimento, permissões e avisos. */
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { registerClient, Client, prisma } from '../helpers.js';
import { tickDocumentosEmpresa } from '../../server/erp/empresa/documentos.routes.js';

const pdf = 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n% teste de documento\n%%EOF').toString('base64');
const BASE = '/api/erp/empresa/documentos';
const isoMais = (d: number) => { const x = new Date(); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };

describe('ERP · Documentos da empresa (v1.60.0)', () => {
  let owner: Client;
  beforeAll(async () => { owner = await registerClient(); });

  it('lista os tipos sugeridos', async () => {
    const r = await owner.get(`${BASE}/tipos`);
    expect(r.status).toBe(200);
    expect(r.body.map((t: any) => t.id)).toEqual(expect.arrayContaining(['CNPJ', 'IE', 'AVCB', 'ALVARA', 'CERT_DIGITAL']));
  });

  it('cadastra com arquivo e vencimento, baixa o arquivo e mostra o status', async () => {
    const c = await owner.post(BASE, { tipo: 'AVCB', numero: '123/2026', vencimento: isoMais(10), arquivo: pdf, arquivoNome: 'avcb.pdf' });
    expect(c.status).toBe(201);
    expect(c.body).toMatchObject({ nome: 'AVCB / Certificado dos Bombeiros', status: 'VENCENDO', temArquivo: true, arquivoTipo: 'application/pdf' });
    expect(c.body.arquivo).toBeUndefined();
    const a = await owner.get(`${BASE}/${c.body.id}/arquivo`);
    expect(a.status).toBe(200);
    expect(a.headers['content-type']).toContain('application/pdf');
    const l = await owner.get(BASE);
    expect(l.body.documentos[0].id).toBe(c.body.id);
    expect(JSON.stringify(l.body)).not.toContain('base64');
  });

  it('cartão CNPJ sem vencimento; recusa arquivo disfarçado e data inválida', async () => {
    const c = await owner.post(BASE, { tipo: 'CNPJ', vencimento: '' });
    expect(c.status).toBe(201);
    expect(c.body.status).toBe('SEM_VENCIMENTO');
    const falso = 'data:application/pdf;base64,' + Buffer.from('<script>alert(1)</script> nada de pdf').toString('base64');
    expect((await owner.post(BASE, { tipo: 'OUTRO', arquivo: falso })).status).toBe(400);
    expect((await owner.post(BASE, { tipo: 'OUTRO', vencimento: '2026-02-30' })).status).toBe(400);
    expect((await owner.post(BASE, { tipo: 'INVENTADO' })).status).toBe(400);
  });

  it('aceita arquivo de 4 MB e recusa acima de 5 MB', async () => {
    const grande = (n: number) => 'data:application/pdf;base64,' + Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(n)]).toString('base64');
    expect((await owner.post(BASE, { tipo: 'OUTRO', arquivo: grande(4 * 1024 * 1024) })).status).toBe(201);
    expect((await owner.post(BASE, { tipo: 'OUTRO', arquivo: grande(5 * 1024 * 1024 + 10) })).status).toBe(400);
  });

  it('trocar a data zera os avisos; aviso sai uma vez por faixa', async () => {
    const outra = await registerClient();
    const d = (await outra.post(BASE, { tipo: 'ALVARA', vencimento: isoMais(5) })).body;
    const avisos: string[] = [];
    const avisar = vi.fn(async (_o: string, _a: string, t: string) => { avisos.push(t); });
    const meioDia = new Date(); meioDia.setUTCHours(15, 0, 0, 0); // 12h em São Paulo
    await tickDocumentosEmpresa(meioDia, avisar as any);
    const meus = avisos.filter((t) => t.includes('Alvará'));
    expect(meus.length).toBe(1);
    expect(meus[0]).toContain('vence em 5 dias');
    await tickDocumentosEmpresa(meioDia, avisar as any);
    expect(avisos.filter((t) => t.includes('Alvará')).length).toBe(1); // mesma faixa: não repete
    const r = await outra.put(`${BASE}/${d.id}`, { vencimento: isoMais(400) });
    expect(r.body.status).toBe('EM_DIA');
    expect((await prisma.erpDocumentoEmpresa.findUnique({ where: { id: d.id } }))!.ultimoAvisoFaixa).toBeNull();
    const noite = new Date(meioDia); noite.setUTCHours(1, 0, 0, 0); // 22h em São Paulo
    await outra.put(`${BASE}/${d.id}`, { vencimento: isoMais(-1) });
    await tickDocumentosEmpresa(noite, avisar as any);
    expect(avisos.filter((t) => t.includes('Alvará')).length).toBe(1); // à noite não manda
  });

  it('remove o arquivo, exclui e isola entre empresas', async () => {
    const d = (await owner.post(BASE, { tipo: 'IE', numero: '111', arquivo: pdf })).body;
    const outra = await registerClient();
    expect((await outra.get(`${BASE}/${d.id}/arquivo`)).status).toBe(404);
    expect((await outra.put(`${BASE}/${d.id}`, { numero: 'x' })).status).toBe(404);
    expect((await outra.del(`${BASE}/${d.id}`)).status).toBe(404);
    expect((await owner.put(`${BASE}/${d.id}`, { arquivo: null })).body.temArquivo).toBe(false);
    expect((await owner.del(`${BASE}/${d.id}`)).status).toBe(200);
  });
});
