/**
 * v1.60.0 — MCK ERP › Documentos da empresa (só Proprietário/Administrador).
 * Guarda cartão CNPJ, inscrições, alvará, AVCB (bombeiros), licenças, certificado digital... com o arquivo e o vencimento.
 * Avisa por WhatsApp e e-mail ao proprietário: N dias antes (padrão 30), com 15, 7 e 1 dia, no dia e quando vence.
 */
import { useState } from 'react';
import { del, post, put } from '../../api';
import { useAuth } from '../../auth';
import { Async, Empty, Field, Modal, useAction, useApi, useToast } from '../../ui';
import { ARQUIVO_MAX_BYTES, TIPOS_DOCUMENTO, nomeDoTipo, type StatusDocumento } from '../../../../server/erp/empresa/documentosEmpresa';

type Doc = {
  id: string; tipo: string; nome: string; numero: string; orgao: string; emissao: string | null; vencimento: string | null;
  avisoDias: number; observacao: string; arquivoNome: string | null; arquivoTipo: string | null; arquivoBytes: number | null;
  status: StatusDocumento; dias: number | null; temArquivo: boolean;
};
const BASE = '/erp/empresa/documentos';
const br = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '—');

function Selo({ d }: { d: Doc }) {
  const m: Record<StatusDocumento, [string, string]> = {
    VENCIDO: ['red', `Vencido há ${-(d.dias ?? 0)} dia${d.dias === -1 ? '' : 's'}`],
    VENCE_HOJE: ['red', 'Vence hoje'],
    VENCENDO: ['amber', `Vence em ${d.dias} dia${d.dias === 1 ? '' : 's'}`],
    EM_DIA: ['green', `Em dia · ${d.dias} dias`],
    SEM_VENCIMENTO: ['', 'Sem vencimento'],
  };
  const [cor, txt] = m[d.status];
  return <span className={`badge ${cor}`}>{txt}</span>;
}

export default function DocumentosEmpresa() {
  const { can } = useAuth();
  const st = useApi<{ hoje: string; documentos: Doc[] }>(can('OWNER', 'ADMIN') ? BASE : null);
  const [edit, setEdit] = useState<Doc | 'novo' | null>(null);
  if (!can('OWNER', 'ADMIN')) return <div className="page"><h1>Documentos da empresa</h1><div className="card small">Só o proprietário ou um administrador vê e altera os documentos da empresa.</div></div>;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Documentos da empresa</h1>
          <p className="muted">Cartão CNPJ, inscrições, alvará, AVCB dos bombeiros, licenças e certificado digital num lugar só. Quando algo estiver vencendo, você recebe aviso no WhatsApp e no e-mail.</p>
        </div>
        <button className="btn primary" onClick={() => setEdit('novo')}>+ Documento</button>
      </div>
      <Async state={st}>{(d) => (
        <>
          {d.documentos.some((x) => x.status === 'VENCIDO' || x.status === 'VENCE_HOJE') && <div className="card small" style={{ borderLeft: '4px solid var(--st-problema)', marginBottom: 10 }}>Há documento vencido. Renove e atualize a data aqui.</div>}
          {!d.documentos.length ? <Empty title="Nenhum documento ainda">Comece pelo cartão CNPJ e pelos que vencem, como o AVCB e o alvará.</Empty> : (
            <div className="grid g2">
              {d.documentos.map((x) => (
                <div key={x.id} className="card" style={{ cursor: 'pointer' }} onClick={() => setEdit(x)}>
                  <div className="row" style={{ justifyContent: 'space-between', gap: 8, alignItems: 'start' }}>
                    <div style={{ minWidth: 0 }}>
                      <strong>{x.nome}</strong>
                      {x.nome !== nomeDoTipo(x.tipo) && <div className="small muted">{nomeDoTipo(x.tipo)}</div>}
                    </div>
                    <Selo d={x} />
                  </div>
                  <div className="small muted" style={{ marginTop: 6 }}>
                    {x.numero && <>Nº {x.numero} · </>}Vencimento: {br(x.vencimento)}{x.vencimento && <> · aviso {x.avisoDias} dias antes</>}
                  </div>
                  <div className="row" style={{ gap: 8, marginTop: 8 }} onClick={(e) => e.stopPropagation()}>
                    {x.temArquivo ? <a className="btn sm" href={`/api${BASE}/${x.id}/arquivo`} target="_blank" rel="noopener">📄 Ver arquivo</a> : <span className="small muted">Sem arquivo</span>}
                    <button className="btn sm ghost" onClick={() => setEdit(x)}>Editar</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}</Async>
      {edit && <Editor doc={edit === 'novo' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); st.reload(); }} />}
    </div>
  );
}

function lerComoDataUrl(f: File) {
  return new Promise<string>((ok, erro) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => erro(new Error('Não foi possível ler o arquivo')); r.readAsDataURL(f); });
}

function Editor({ doc, onClose, onSaved }: { doc: Doc | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    tipo: doc?.tipo ?? 'CNPJ', nome: doc?.nome ?? '', numero: doc?.numero ?? '', orgao: doc?.orgao ?? '',
    emissao: doc?.emissao ?? '', vencimento: doc?.vencimento ?? '', avisoDias: doc?.avisoDias ?? 30, observacao: doc?.observacao ?? '',
  });
  const [arquivo, setArquivo] = useState<{ dataUrl: string | null; nome?: string } | undefined>(undefined); // undefined = mantém
  const { busy, run } = useAction(); const toast = useToast();
  const tipo = TIPOS_DOCUMENTO.find((t) => t.id === f.tipo);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  async function escolher(file?: File) {
    if (!file) return;
    if (file.size > ARQUIVO_MAX_BYTES) { toast('Arquivo muito grande: o máximo é 5 MB', 'err'); return; }
    if (!/\.(pdf|jpe?g|png|webp)$/i.test(file.name) && !/^(application\/pdf|image\/(png|jpeg|webp))$/.test(file.type)) { toast('Envie PDF, JPG, PNG ou WEBP', 'err'); return; }
    try { setArquivo({ dataUrl: await lerComoDataUrl(file), nome: file.name }); } catch (e) { toast((e as Error).message, 'err'); }
  }
  async function salvar() {
    if (tipo?.vence && !f.vencimento && !confirm('Esse tipo de documento costuma ter vencimento. Salvar sem data (sem aviso)?')) return;
    const corpo: Record<string, unknown> = { ...f, nome: f.nome.trim(), avisoDias: Number(f.avisoDias) || 30 };
    if (arquivo !== undefined) { corpo.arquivo = arquivo.dataUrl; if (arquivo.nome) corpo.arquivoNome = arquivo.nome; }
    const r = await run(() => (doc ? put(`${BASE}/${doc.id}`, corpo) : post(BASE, corpo)), doc ? 'Documento atualizado' : 'Documento salvo');
    if (r) onSaved();
  }
  async function excluir() {
    if (!doc || !confirm(`Excluir "${doc.nome}"? O arquivo também será apagado.`)) return;
    const r = await run(() => del(`${BASE}/${doc.id}`), 'Documento excluído');
    if (r) onSaved();
  }
  const temArquivo = arquivo === undefined ? !!doc?.temArquivo : !!arquivo.dataUrl;
  return (
    <Modal title={doc ? 'Editar documento' : 'Novo documento'} onClose={onClose}>
      <Field label="Tipo">
        <select value={f.tipo} onChange={set('tipo')}>
          {TIPOS_DOCUMENTO.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
        </select>
      </Field>
      <Field label="Nome (opcional)" hint={`Em branco fica "${tipo?.nome}"`}><input value={f.nome} onChange={set('nome')} maxLength={120} /></Field>
      <div className="grid g2">
        <Field label="Número"><input value={f.numero} onChange={set('numero')} maxLength={60} /></Field>
        <Field label="Órgão emissor"><input value={f.orgao} onChange={set('orgao')} maxLength={120} placeholder="Ex.: Corpo de Bombeiros" /></Field>
        <Field label="Emissão"><input type="date" value={f.emissao} onChange={set('emissao')} /></Field>
        <Field label="Vencimento" hint="Em branco = não vence"><input type="date" value={f.vencimento} onChange={set('vencimento')} /></Field>
      </div>
      {f.vencimento && (
        <Field label="Avisar quantos dias antes?" hint="Você recebe no WhatsApp e no e-mail nesse dia, com 15, 7 e 1 dia, no dia do vencimento e depois de vencido.">
          <input type="number" min={1} max={365} value={f.avisoDias} onChange={(e) => setF({ ...f, avisoDias: Number(e.target.value) })} inputMode="numeric" />
        </Field>
      )}
      <Field label="Arquivo" hint="PDF, JPG, PNG ou WEBP, até 5 MB">
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <span className="small">{arquivo?.nome ?? (temArquivo ? doc?.arquivoNome ?? 'Arquivo salvo' : 'Nenhum arquivo')}</span>
          <label className="btn sm">{temArquivo ? 'Trocar arquivo' : 'Anexar arquivo'}<input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" hidden onChange={(e) => { escolher(e.target.files?.[0]); e.target.value = ''; }} /></label>
          {temArquivo && <button className="btn sm ghost" onClick={() => setArquivo({ dataUrl: null })}>Remover</button>}
        </div>
      </Field>
      <Field label="Observação"><textarea value={f.observacao} onChange={set('observacao')} maxLength={500} rows={2} /></Field>
      <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
        {doc ? <button className="btn ghost" disabled={busy} onClick={excluir}>Excluir</button> : <span />}
        <button className="btn primary" disabled={busy} onClick={salvar}>Salvar</button>
      </div>
    </Modal>
  );
}
