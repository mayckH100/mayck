/**
 * v1.63.0 — MCK ROTAS: foto da NF (DANFE) e do canhoto, lidas por IA (MCK IA), com os campos editáveis antes de salvar.
 * A foto é comprimida no navegador (máx. 1600 px, JPEG) e fica com até 5 MB, como no módulo de documentos.
 * Sem IA configurada: aviso e preenchimento à mão.
 */
import { useState } from 'react';
import { post } from '../api';
import { useApi, Field, Modal } from '../ui';
import { chaveNfeValida, cnpjValido, valorEmCentavos } from '../../../server/rotas/nfRegras';
import type { Parada } from './comum';

export const FOTO_MAX_BYTES = 5 * 1024 * 1024;
const bytesDataUrl = (d: string) => Math.floor(((d.length - d.indexOf(',') - 1) * 3) / 4);

/** Reduz a foto no navegador (lado maior até 1600 px, JPEG 0,8; se passar de 5 MB, reduz mais). */
export async function comprimirFoto(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|heic|heif)$/i.test(file.type) && !file.type.startsWith('image/')) throw new Error('Use uma foto (JPG, PNG ou WEBP)');
  if (file.size > 25 * 1024 * 1024) throw new Error('Foto muito grande (máx. 25 MB antes de reduzir)');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, erro) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => erro(new Error('Não foi possível ler a foto')); i.src = url; });
    for (const [lado, q] of [[1600, 0.8], [1200, 0.7], [900, 0.6]] as const) {
      const k = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
      const ctx = c.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
      const out = c.toDataURL('image/jpeg', q);
      if (bytesDataUrl(out) <= FOTO_MAX_BYTES) return out;
    }
    throw new Error('Foto muito grande mesmo depois de reduzir: o máximo é 5 MB');
  } finally { URL.revokeObjectURL(url); }
}

export interface DadosNf {
  nfNumero: string; nfSerie: string; nfChave: string; nfEmitenteCnpj: string; nfEmitenteNome: string; nfDestinatarioCnpj: string; nfDestinatarioNome: string;
  valor: string; volumes: string; peso: string;
  canhotoRecebedor: string; canhotoDocumento: string; canhotoDataHora: string; canhotoAssinado: boolean | null;
  fotoNf?: string | null; fotoCanhoto?: string | null;
}
const reais = (c: number | null | undefined) => (c == null ? '' : (c / 100).toFixed(2).replace('.', ','));
export const dadosIniciais = (p: Parada): DadosNf => ({
  nfNumero: p.nfNumero ?? '', nfSerie: p.nfSerie ?? '', nfChave: p.nfChave ?? '', nfEmitenteCnpj: p.nfEmitenteCnpj ?? '', nfEmitenteNome: p.nfEmitenteNome ?? '',
  nfDestinatarioCnpj: p.nfDestinatarioCnpj ?? '', nfDestinatarioNome: p.nfDestinatarioNome ?? '',
  valor: reais(p.nfValorCents), volumes: p.nfVolumes != null ? String(p.nfVolumes) : '', peso: p.nfPesoKg != null ? String(p.nfPesoKg).replace('.', ',') : '',
  canhotoRecebedor: p.canhotoRecebedor ?? '', canhotoDocumento: p.canhotoDocumento ?? '', canhotoDataHora: p.canhotoDataHora ?? '', canhotoAssinado: p.canhotoAssinado ?? null,
});
const dig = (s: string) => s.replace(/\D/g, '');
export function problemasNf(d: DadosNf): string[] {
  const out: string[] = [];
  if (d.nfChave && !chaveNfeValida(d.nfChave)) out.push('Chave de acesso inválida (44 números)');
  for (const [k, n] of [['nfEmitenteCnpj', 'CNPJ do emitente'], ['nfDestinatarioCnpj', 'CNPJ do destinatário']] as const) {
    const c = dig(d[k]); if (c && !(c.length === 11 || cnpjValido(c))) out.push(`${n} inválido`);
  }
  if (d.valor && valorEmCentavos(d.valor) == null) out.push('Valor inválido');
  return out;
}
/** Corpo para o servidor: só manda NF/canhoto/fotos se algo foi preenchido. */
export function corpoNf(d: DadosNf, inicial: DadosNf) {
  const agora = corpoBase(d), ini = corpoBase(inicial);
  const mudou = (x: object, y: object) => JSON.stringify(x) !== JSON.stringify(y);
  return {
    ...(mudou(agora.nf, ini.nf) ? { nf: agora.nf } : {}), ...(mudou(agora.canhoto, ini.canhoto) ? { canhoto: agora.canhoto } : {}),
    ...(d.fotoNf ? { fotoNf: d.fotoNf } : {}), ...(d.fotoCanhoto ? { fotoCanhoto: d.fotoCanhoto } : {}),
  };
}
function corpoBase(d: DadosNf) {
  const num = (s: string) => (s ? Number(s.replace(/\./g, '').replace(',', '.')) : NaN);
  return {
    nf: { nfNumero: dig(d.nfNumero), nfSerie: dig(d.nfSerie), nfChave: dig(d.nfChave), nfEmitenteCnpj: dig(d.nfEmitenteCnpj), nfEmitenteNome: d.nfEmitenteNome.trim(),
      nfDestinatarioCnpj: dig(d.nfDestinatarioCnpj), nfDestinatarioNome: d.nfDestinatarioNome.trim(), nfValorCents: d.valor ? valorEmCentavos(d.valor) : null,
      nfVolumes: dig(d.volumes) ? Number(dig(d.volumes)) : null, nfPesoKg: Number.isFinite(num(d.peso)) ? num(d.peso) : null },
    canhoto: { canhotoRecebedor: d.canhotoRecebedor.trim(), canhotoDocumento: d.canhotoDocumento.trim(), canhotoDataHora: d.canhotoDataHora.trim(), canhotoAssinado: d.canhotoAssinado },
  };
}

type Leitura = { ok: true; campos: Record<string, unknown>; avisos: string[] } | { ok: false; motivo: string; mensagem: string };

/** Bloco "Nota fiscal e canhoto" do registro da parada. */
export function NotaFiscal({ rotaId, p, d, setD }: { rotaId: string; p: Parada; d: DadosNf; setD: (f: (x: DadosNf) => DadosNf) => void }) {
  const ia = useApi<{ disponivel: boolean }>('/rotas/leitura-ia');
  const [lendo, setLendo] = useState<null | 'NF' | 'CANHOTO'>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  const set = (x: Partial<DadosNf>) => setD((a) => ({ ...a, ...x }));

  async function foto(tipo: 'NF' | 'CANHOTO', file?: File) {
    if (!file) return;
    setAvisos([]);
    let dataUrl: string;
    try { dataUrl = await comprimirFoto(file); } catch (e) { setAvisos([(e as Error).message]); return; }
    set(tipo === 'NF' ? { fotoNf: dataUrl } : { fotoCanhoto: dataUrl });
    if (ia.data && !ia.data.disponivel) { setAvisos(['Leitura por IA não configurada: preencha os campos à mão. A foto fica guardada.']); return; }
    setLendo(tipo);
    try {
      const r = await post<Leitura>(`/rotas/rotas/${rotaId}/paradas/${p.id}/ler-foto`, { tipo, imagem: dataUrl }, { timeoutMs: 40_000, timeoutMessage: 'A leitura demorou demais. Preencha à mão.' });
      if (!r.ok) { setAvisos([r.mensagem]); return; }
      const c = r.campos as any;
      const preenche = (k: keyof DadosNf, v: unknown) => (v === undefined || v === null || v === '' ? {} : { [k]: String(v) });
      if (tipo === 'NF') {
        set({ ...preenche('nfNumero', c.nfNumero), ...preenche('nfSerie', c.nfSerie), ...preenche('nfChave', c.nfChave), ...preenche('nfEmitenteCnpj', c.nfEmitenteCnpj),
          ...preenche('nfEmitenteNome', c.nfEmitenteNome), ...preenche('nfDestinatarioCnpj', c.nfDestinatarioCnpj), ...preenche('nfDestinatarioNome', c.nfDestinatarioNome),
          ...(c.nfValorCents != null ? { valor: reais(c.nfValorCents) } : {}), ...(c.nfVolumes != null ? { volumes: String(c.nfVolumes) } : {}), ...(c.nfPesoKg != null ? { peso: String(c.nfPesoKg).replace('.', ',') } : {}) });
      } else {
        set({ ...preenche('canhotoRecebedor', c.canhotoRecebedor), ...preenche('canhotoDocumento', c.canhotoDocumento), ...preenche('canhotoDataHora', c.canhotoDataHora),
          ...(c.canhotoAssinado != null ? { canhotoAssinado: !!c.canhotoAssinado } : {}), ...(c.nfNumero ? { nfNumero: d.nfNumero || c.nfNumero } : {}) });
      }
      setAvisos(['Confira os campos lidos pela IA antes de salvar.', ...r.avisos]);
    } catch (e) { setAvisos([(e as Error).message]); } finally { setLendo(null); }
  }

  const probs = problemasNf(d);
  const botaoFoto = (tipo: 'NF' | 'CANHOTO', rotulo: string, tem: boolean) => (
    <label className={`btn sm ${tem ? 'primary' : ''}`} style={{ cursor: 'pointer' }}>
      {lendo === tipo ? 'Lendo…' : `${tem ? '✓ ' : '📷 '}${rotulo}`}
      <input type="file" accept="image/*" capture="environment" hidden disabled={!!lendo} onChange={(e) => { foto(tipo, e.target.files?.[0]); e.target.value = ''; }} />
    </label>
  );
  return (
    <details open={!!(d.nfNumero || d.fotoNf || d.fotoCanhoto)}>
      <summary className="small">📄 Nota fiscal e canhoto (foto lida por IA){d.nfNumero ? ` · NF ${d.nfNumero}` : ''}</summary>
      <div className="stack" style={{ marginTop: 8 }}>
        <div className="row" style={{ gap: 8 }}>
          {botaoFoto('NF', 'Foto da NF (DANFE)', !!d.fotoNf)}
          {botaoFoto('CANHOTO', 'Foto do canhoto', !!d.fotoCanhoto)}
        </div>
        {ia.data && !ia.data.disponivel && <div className="alert warn small">Leitura por IA não configurada: tire a foto e preencha os campos à mão.</div>}
        {avisos.map((a) => <div key={a} className="alert warn small">{a}</div>)}
        <div className="grid g2" style={{ gap: 8 }}>
          <Field label="Número da NF"><input value={d.nfNumero} onChange={(e) => set({ nfNumero: e.target.value })} inputMode="numeric" maxLength={12} /></Field>
          <Field label="Série"><input value={d.nfSerie} onChange={(e) => set({ nfSerie: e.target.value })} inputMode="numeric" maxLength={4} /></Field>
        </div>
        <Field label="Chave de acesso (44 números)" hint={d.nfChave && !chaveNfeValida(d.nfChave) ? 'Chave inválida: confira os números' : d.nfChave ? '✓ chave confere' : undefined}>
          <input value={d.nfChave} onChange={(e) => set({ nfChave: e.target.value })} inputMode="numeric" maxLength={60} aria-invalid={!!d.nfChave && !chaveNfeValida(d.nfChave)} />
        </Field>
        <div className="grid g2" style={{ gap: 8 }}>
          <Field label="Emitente (CNPJ)"><input value={d.nfEmitenteCnpj} onChange={(e) => set({ nfEmitenteCnpj: e.target.value })} inputMode="numeric" maxLength={20} /></Field>
          <Field label="Emitente (nome)"><input value={d.nfEmitenteNome} onChange={(e) => set({ nfEmitenteNome: e.target.value })} maxLength={120} /></Field>
          <Field label="Destinatário (CNPJ)" hint={p.tipo !== 'COLETA' ? 'Liga a parada ao cliente desse CNPJ' : undefined}><input value={d.nfDestinatarioCnpj} onChange={(e) => set({ nfDestinatarioCnpj: e.target.value })} inputMode="numeric" maxLength={20} /></Field>
          <Field label="Destinatário (nome)"><input value={d.nfDestinatarioNome} onChange={(e) => set({ nfDestinatarioNome: e.target.value })} maxLength={120} /></Field>
          <Field label="Valor total (R$)"><input value={d.valor} onChange={(e) => set({ valor: e.target.value })} inputMode="decimal" /></Field>
          <Field label="Volumes"><input value={d.volumes} onChange={(e) => set({ volumes: e.target.value })} inputMode="numeric" /></Field>
          <Field label="Peso (kg)"><input value={d.peso} onChange={(e) => set({ peso: e.target.value })} inputMode="decimal" /></Field>
        </div>
        <strong className="small">Canhoto</strong>
        <div className="grid g2" style={{ gap: 8 }}>
          <Field label="Recebido por"><input value={d.canhotoRecebedor} onChange={(e) => set({ canhotoRecebedor: e.target.value })} maxLength={120} /></Field>
          <Field label="Documento (RG/CPF)"><input value={d.canhotoDocumento} onChange={(e) => set({ canhotoDocumento: e.target.value })} maxLength={40} /></Field>
          <Field label="Data e hora do recebimento"><input value={d.canhotoDataHora} onChange={(e) => set({ canhotoDataHora: e.target.value })} maxLength={40} placeholder="dd/mm/aaaa hh:mm" /></Field>
        </div>
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={d.canhotoAssinado === true} onChange={(e) => set({ canhotoAssinado: e.target.checked })} /> Canhoto assinado</label>
        {probs.map((x) => <div key={x} className="small" style={{ color: 'var(--danger)' }}>{x}</div>)}
      </div>
    </details>
  );
}

/** Ver as fotos da NF e do canhoto de uma parada já registrada (carregadas só quando abre). */
export function VerFotos({ rotaId, paradaId, onClose }: { rotaId: string; paradaId: string; onClose: () => void }) {
  const f = useApi<{ fotoNf: string | null; fotoCanhoto: string | null }>(`/rotas/rotas/${rotaId}/paradas/${paradaId}/fotos`);
  return (
    <Modal title="Fotos da parada" onClose={onClose}>
      <div className="stack">
        {f.loading && <div className="small muted">Carregando…</div>}
        {f.data && !f.data.fotoNf && !f.data.fotoCanhoto && <div className="small muted">Sem fotos.</div>}
        {f.data?.fotoNf && <figure style={{ margin: 0 }}><figcaption className="small">Nota fiscal</figcaption><img src={f.data.fotoNf} alt="Foto da nota fiscal" style={{ maxWidth: '100%' }} /></figure>}
        {f.data?.fotoCanhoto && <figure style={{ margin: 0 }}><figcaption className="small">Canhoto</figcaption><img src={f.data.fotoCanhoto} alt="Foto do canhoto" style={{ maxWidth: '100%' }} /></figure>}
      </div>
    </Modal>
  );
}
