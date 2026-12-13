/**
 * v1.62.0 — MCK ROTAS: Locais (clientes e endereços de coleta e entrega). Usados nas paradas das rotas.
 * Só proprietário/administrador.
 */
import { useState } from 'react';
import { post, put, del } from '../api';
import { useAuth } from '../auth';
import { useApi, Async, Empty, Modal, Field, useAction } from '../ui';
import { Cabecalho } from '../erp/pagina';
import { NOME_PAPEL_LOCAL, type Local } from './comum';
import { localNaAba as naAba, type AbaLocal as Aba } from '../../../server/rotas/rotasRegras';
import { DIAS_SEMANA, NOME_DIA, textoJanela } from '../../../server/rotas/rotasJanela';

export default function Locais() {
  const { can } = useAuth();
  const lista = useApi<Local[]>(can('OWNER', 'ADMIN') ? '/rotas/locais' : null);
  const [editando, setEditando] = useState<Local | 'novo' | null>(null);
  const [busca, setBusca] = useState('');
  // v1.66.0: locais separados em Coleta (origem) e Entrega (destino); "Coleta e entrega" aparece nas duas
  const [aba, setAba] = useState<Aba>('COLETA');
  if (!can('OWNER', 'ADMIN')) return <div className="card small">Só o proprietário ou um administrador vê os cadastros do MCK ROTAS.</div>;
  const q = busca.trim().toLowerCase();
  return (
    <div className="stack">
      <Cabecalho titulo="Locais" ajuda="Clientes e endereços onde o motorista coleta ou entrega. Cadastre uma vez e escolha na hora de montar a rota."
        acao={{ label: aba === 'COLETA' ? '+ Novo local de coleta' : '+ Novo local de entrega', onClick: () => setEditando('novo') }}>
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar nome ou cidade" aria-label="Buscar local" style={{ maxWidth: 220 }} />
      </Cabecalho>
      <Async state={lista}>{(l) => {
        if (!l.length) return <Empty title="Nenhum local cadastrado"><button className="btn primary" onClick={() => setEditando('novo')}>Cadastrar o primeiro</button></Empty>;
        const daAba = l.filter((x) => naAba(x, aba));
        const vis = daAba.filter((x) => !q || `${x.nome} ${x.cidade} ${x.endereco}`.toLowerCase().includes(q));
        return (
          <div className="stack" style={{ gap: 8 }}>
            <div className="row" role="tablist" aria-label="Tipo de local" style={{ gap: 6 }}>
              {(['COLETA', 'ENTREGA'] as const).map((a) => (
                <button key={a} type="button" role="tab" aria-selected={aba === a} className={`btn sm ${aba === a ? 'primary' : ''}`} onClick={() => setAba(a)}>
                  {a === 'COLETA' ? 'Coleta' : 'Entrega'} ({l.filter((x) => naAba(x, a)).length})
                </button>
              ))}
            </div>
            {!daAba.length && <div className="small muted">Nenhum local de {aba === 'COLETA' ? 'coleta' : 'entrega'} cadastrado.</div>}
            {vis.map((x) => (
              <button key={x.id} type="button" className="card" onClick={() => setEditando(x)} style={{ padding: 12, textAlign: 'left', display: 'grid', gap: 4, cursor: 'pointer', font: 'inherit', color: 'inherit' }}>
                <div className="row between"><strong>{x.nome}</strong><span className="badge">{NOME_PAPEL_LOCAL[x.papel]}</span></div>
                <div className="small muted">{[x.endereco, x.cidade && `${x.cidade}${x.uf ? `/${x.uf}` : ''}`, x.contato, x.telefone].filter(Boolean).join(' · ') || 'Sem endereço'}</div>
                {textoJanela(x) && <div className="small">🕒 {textoJanela(x)}</div>}
              </button>
            ))}
            {!!daAba.length && !vis.length && <div className="small muted">Nenhum local com “{busca}”.</div>}
          </div>
        );
      }}</Async>
      {editando && <FormLocal l={editando === 'novo' ? null : editando} papelNovo={aba === 'COLETA' ? 'ORIGEM' : 'DESTINO'} onClose={() => setEditando(null)} onDone={() => { setEditando(null); lista.reload(); }} />}
    </div>
  );
}


function FormLocal({ l, papelNovo, onClose, onDone }: { l: Local | null; papelNovo: Local['papel']; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({
    nome: l?.nome ?? '', papel: l?.papel ?? papelNovo, cnpj: l?.cnpj ?? '', endereco: l?.endereco ?? '', cidade: l?.cidade ?? '', uf: l?.uf ?? '',
    cep: l?.cep ?? '', contato: l?.contato ?? '', telefone: l?.telefone ?? '', instrucoes: l?.instrucoes ?? '',
    recebeInicio: l?.recebeInicio ?? '', recebeFim: l?.recebeFim ?? '', recebeDias: l?.recebeDias ?? '', recebeObs: l?.recebeObs ?? '',
  });
  const dias = f.recebeDias ? f.recebeDias.split(',') : [];
  const alternarDia = (d: string) => set({ recebeDias: DIAS_SEMANA.filter((x) => (x === d ? !dias.includes(x) : dias.includes(x))).join(',') });
  const { busy, run } = useAction();
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  async function salvar() {
    const corpo = { ...f, nome: f.nome.trim(), uf: f.uf.trim().toUpperCase() };
    if (await run(() => (l ? put(`/rotas/locais/${l.id}`, corpo) : post('/rotas/locais', corpo)), l ? 'Local atualizado' : 'Local cadastrado')) onDone();
  }
  async function excluir() {
    if (!l || !confirm(`Excluir o local ${l.nome}?`)) return;
    if (await run(() => del(`/rotas/locais/${l.id}`), 'Local excluído')) onDone();
  }
  return (
    <Modal title={l ? l.nome : 'Novo local'} onClose={onClose}>
      <div className="stack">
        <Field label="Nome"><input value={f.nome} onChange={(e) => set({ nome: e.target.value })} placeholder="Ex.: Mercado Bom Preço" /></Field>
        <Field label="Usado para"><select value={f.papel} onChange={(e) => set({ papel: e.target.value as Local['papel'] })}>{Object.entries(NOME_PAPEL_LOCAL).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
        <Field label="Endereço"><input value={f.endereco} onChange={(e) => set({ endereco: e.target.value })} placeholder="Rua, número, bairro" /></Field>
        <div className="grid g2" style={{ gap: 12 }}>
          <Field label="Cidade"><input value={f.cidade} onChange={(e) => set({ cidade: e.target.value })} /></Field>
          <Field label="UF"><input value={f.uf} onChange={(e) => set({ uf: e.target.value.toUpperCase() })} maxLength={2} /></Field>
          <Field label="CEP"><input value={f.cep} onChange={(e) => set({ cep: e.target.value })} inputMode="numeric" maxLength={10} /></Field>
          <Field label="CNPJ"><input value={f.cnpj} onChange={(e) => set({ cnpj: e.target.value })} inputMode="numeric" maxLength={20} /></Field>
          <Field label="Contato"><input value={f.contato} onChange={(e) => set({ contato: e.target.value })} /></Field>
          <Field label="Telefone"><input value={f.telefone} onChange={(e) => set({ telefone: e.target.value })} inputMode="tel" /></Field>
        </div>
        <div className="grid g2" style={{ gap: 12 }}>
          <Field label="Recebe a partir de"><input type="time" value={f.recebeInicio} onChange={(e) => set({ recebeInicio: e.target.value })} /></Field>
          <Field label="Recebe até"><input type="time" value={f.recebeFim} onChange={(e) => set({ recebeFim: e.target.value })} /></Field>
        </div>
        <div className="row" style={{ gap: 4 }} aria-label="Dias que recebe">
          {DIAS_SEMANA.map((d) => <button key={d} type="button" aria-pressed={dias.includes(d)} className={`btn sm ${dias.includes(d) ? 'primary' : ''}`} onClick={() => alternarDia(d)}>{NOME_DIA[d]}</button>)}
        </div>
        <Field label="Observação do recebimento"><input value={f.recebeObs} onChange={(e) => set({ recebeObs: e.target.value })} maxLength={200} placeholder="Ex.: só pela doca 2" /></Field>
        <Field label="Instruções para o motorista" hint="Ex.: entrega pelos fundos"><textarea value={f.instrucoes} onChange={(e) => set({ instrucoes: e.target.value })} rows={2} maxLength={500} /></Field>
        <div className="row between">
          {l ? <button type="button" className="btn danger" disabled={busy} onClick={excluir}>Excluir</button> : <span />}
          <button type="button" className="btn primary" disabled={busy || f.nome.trim().length < 2} onClick={salvar}>Salvar</button>
        </div>
      </div>
    </Modal>
  );
}
