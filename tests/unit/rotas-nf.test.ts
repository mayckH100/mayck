/** v1.63.0 — MCK ROTAS: leitura da NF e do canhoto por IA (respostas simuladas), chave de acesso e CNPJ. */
import { describe, it, expect, afterEach } from 'vitest';
import { dvChaveNfe, chaveNfeValida, partesDaChave, cnpjValido, valorEmCentavos, interpretarLeitura, lerFotoIa, leituraTeste, separarDataUrl, leituraIaPronta } from '../../server/rotas/leituraNf.js';

/** Chave de teste: SP(35) 2611 CNPJ 11222333000181 modelo 55 série 001 número 000012345 forma 1 código 12345678 + DV. */
const base = '35' + '2611' + '11222333000181' + '55' + '001' + '000012345' + '1' + '12345678';
const CHAVE = base + dvChaveNfe(base);
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('regras da NF (v1.63.0)', () => {
  it('chave de 44 dígitos com dígito verificador', () => {
    expect(CHAVE).toHaveLength(44);
    expect(chaveNfeValida(CHAVE)).toBe(true);
    expect(chaveNfeValida(CHAVE.replace(/.$/, (d) => String((Number(d) + 1) % 10)))).toBe(false);
    expect(chaveNfeValida(CHAVE.slice(1))).toBe(false);
    expect(chaveNfeValida(CHAVE.replace(/(\d{4})/g, '$1 '))).toBe(true); // com espaços, como na DANFE
    expect(partesDaChave(CHAVE)).toEqual({ cnpjEmitente: '11222333000181', modelo: '55', serie: '1', numero: '12345' });
  });
  it('CNPJ e valor', () => {
    expect(cnpjValido('11.222.333/0001-81')).toBe(true);
    expect(cnpjValido('11.222.333/0001-82')).toBe(false);
    expect(cnpjValido('00000000000000')).toBe(false);
    expect(valorEmCentavos('R$ 1.234,56')).toBe(123456);
    expect(valorEmCentavos('1234.56')).toBe(123456);
    expect(valorEmCentavos('1.234')).toBe(123400);
    expect(valorEmCentavos(99.9)).toBe(9990);
    expect(valorEmCentavos('abc')).toBeNull();
  });
});

describe('interpretar a resposta da IA (v1.63.0)', () => {
  it('NF: limpa campos, completa pela chave e confere o número', () => {
    const r = interpretarLeitura('```json\n' + JSON.stringify({ nfNumero: '000.012.345', nfSerie: '', nfChave: CHAVE.replace(/(\d{4})/g, '$1 '), nfEmitenteCnpj: '', nfEmitenteNome: 'Distribuidora X',
      nfDestinatarioCnpj: '11.222.333/0001-81', nfDestinatarioNome: 'Mercado Y', nfValorTotal: 'R$ 2.500,10', nfVolumes: '12', nfPesoKg: '150,5' }) + '\n```', 'NF');
    expect(r.campos).toMatchObject({ nfNumero: '12345', nfSerie: '1', nfChave: CHAVE, nfEmitenteCnpj: '11222333000181', nfEmitenteNome: 'Distribuidora X',
      nfDestinatarioCnpj: '11222333000181', nfDestinatarioNome: 'Mercado Y', nfValorCents: 250010, nfVolumes: 12, nfPesoKg: 150.5 });
    expect(r.avisos).toEqual([]);
  });
  it('NF: chave errada é descartada com aviso; CNPJ errado também; número diferente da chave avisa', () => {
    const r = interpretarLeitura(JSON.stringify({ nfNumero: '999', nfChave: '1234', nfDestinatarioCnpj: '11222333000182' }), 'NF');
    expect(r.campos.nfChave).toBe('');
    expect(r.campos.nfDestinatarioCnpj).toBe('');
    expect(r.avisos.join(' ')).toMatch(/chave de acesso lida não confere/);
    expect(r.avisos.join(' ')).toMatch(/CNPJ do destinatário lido não confere/);
    expect(interpretarLeitura(JSON.stringify({ nfNumero: '999', nfChave: CHAVE }), 'NF').avisos[0]).toMatch(/não bate com a chave \(12345\)/);
  });
  it('canhoto e resposta que não é JSON', () => {
    expect(interpretarLeitura('{"canhotoRecebedor":"Ana Souza","canhotoDocumento":"12.345.678-9","canhotoDataHora":"01/12/2026 10:30","canhotoAssinado":"sim","nfNumero":"12345"}', 'CANHOTO').campos)
      .toEqual({ canhotoRecebedor: 'Ana Souza', canhotoDocumento: '12.345.678-9', canhotoDataHora: '01/12/2026 10:30', canhotoAssinado: true, nfNumero: '12345' });
    expect(interpretarLeitura('{"canhotoAssinado":false}', 'CANHOTO').avisos[0]).toMatch(/sem assinatura/);
    const ruim = interpretarLeitura('não consegui ler', 'NF');
    expect(ruim.campos).toEqual({});
    expect(ruim.avisos[0]).toMatch(/à mão/);
  });
});

describe('lerFotoIa (v1.63.0)', () => {
  afterEach(() => { leituraTeste.responder = null; });
  it('sem chave de IA: aviso para preencher à mão; imagem inválida recusada', async () => {
    expect(leituraIaPronta({})).toBe(false);
    expect(leituraIaPronta({ MCK_IA_GEMINI_KEY: 'x' })).toBe(true);
    expect(await lerFotoIa(PNG, 'NF', {})).toMatchObject({ ok: false, motivo: 'sem_chave' });
    expect(await lerFotoIa('data:text/plain;base64,AAAA', 'NF')).toMatchObject({ ok: false, motivo: 'imagem' });
    expect(separarDataUrl(PNG)?.mime).toBe('image/png');
  });
  it('com resposta simulada: campos lidos; falha da IA não quebra', async () => {
    leituraTeste.responder = () => JSON.stringify({ nfNumero: '12345', nfChave: CHAVE });
    expect(await lerFotoIa(PNG, 'NF')).toMatchObject({ ok: true, campos: { nfNumero: '12345', nfChave: CHAVE } });
    leituraTeste.responder = () => { throw new Error('cota'); };
    expect(await lerFotoIa(PNG, 'NF')).toMatchObject({ ok: false, motivo: 'falhou' });
  });
});
