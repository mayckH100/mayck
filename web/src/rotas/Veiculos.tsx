/**
 * v1.62.0 — MCK ROTAS: Veículos (lista + cadastro/edição). Placa antiga (ABC-1234) ou Mercosul (ABC1D23).
 * Só proprietário/administrador.
 */
import { useState } from 'react';
import { post, put, del } from '../api';
import { useAuth } from '../auth';
import { useApi, Async, Empty, Modal, Field, useAction } from '../ui';
import { Cabecalho } from '../erp/pagina';
import { COMBUSTIVEIS, NOME_TIPO_VEICULO, TIPOS_VEICULO, normalizarPlaca, placaFormatada, placaValida } from '../../../server/rotas/rotasRegras';
import { NOME_COMBUSTIVEL, NOME_STATUS_VEICULO, dataBr, intOuNull, km, type Veiculo } from './comum';

export default function Veiculos() {
  const { can } = useAuth();
  const lista = useApi<Veiculo[]>(can('OWNER', 'ADMIN') ? '/rotas/veiculos' : null);
  const [editando, setEditando] = useState<Veiculo | 'novo' | null>(null);
  const [busca, setBusca] = useState('');
  if (!can('OWNER', 'ADMIN')) return <div className="card small">Só o proprietário ou um administrador vê os cadastros do MCK ROTAS.</div>;
  const filtro = busca.trim().toUpperCase();
  return (
    <div className="stack">
      <Cabecalho titulo="Veículos" ajuda="Cadastre a frota: placa, tipo, hodômetro e quando vencem o licenciamento e o seguro (o Painel avisa 30 dias antes)."
        acao={{ label: '+ Novo veículo', onClick: () => setEditando('novo') }}>
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar placa ou modelo" aria-label="Buscar veículo" style={{ maxWidth: 220 }} />
      </Cabecalho>
      <Async state={lista}>{(l) => {
        const vis = l.filter((v) => !filtro || v.placa.includes(normalizarPlaca(filtro)) || `${v.marca} ${v.modelo}`.toUpperCase().includes(filtro));
        if (!l.length) return <Empty title="Nenhum veículo cadastrado"><button className="btn primary" onClick={() => setEditando('novo')}>Cadastrar o primeiro</button></Empty>;
        return (
          <div className="stack" style={{ gap: 8 }}>
            {vis.map((v) => (
              <button key={v.id} type="button" className="card" onClick={() => setEditando(v)} style={{ padding: 12, textAlign: 'left', display: 'grid', gap: 4, cursor: 'pointer', font: 'inherit', color: 'inherit' }}>
                <div className="row between">
                  <strong>{placaFormatada(v.placa)}</strong>
                  <span className={`badge ${v.status === 'ATIVO' ? 'green' : v.status === 'MANUTENCAO' ? 'amber' : ''}`}>{NOME_STATUS_VEICULO[v.status]}</span>
                </div>
                <div className="small muted">{[NOME_TIPO_VEICULO[v.tipo] ?? v.tipo, [v.marca, v.modelo, v.ano].filter(Boolean).join(' '), km(v.hodometro)].filter(Boolean).join(' · ')}</div>
                {(v.licenciamentoVence || v.seguroVence) && <div className="small muted">
                  {v.licenciamentoVence && `Licenciamento: ${dataBr(v.licenciamentoVence)}`}{v.licenciamentoVence && v.seguroVence && ' · '}{v.seguroVence && `Seguro: ${dataBr(v.seguroVence)}`}
                </div>}
              </button>
            ))}
            {!vis.length && <div className="small muted">Nenhum veículo com “{busca}”.</div>}
          </div>
        );
      }}</Async>
      {editando && <FormVeiculo v={editando === 'novo' ? null : editando} onClose={() => setEditando(null)} onDone={() => { setEditando(null); lista.reload(); }} />}
    </div>
  );
}

function FormVeiculo({ v, onClose, onDone }: { v: Veiculo | null; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({
    placa: v ? placaFormatada(v.placa) : '', marca: v?.marca ?? '', modelo: v?.modelo ?? '', ano: v?.ano ? String(v.ano) : '', tipo: v?.tipo ?? 'CARRO',
    capacidade: v?.capacidade ?? '', combustivel: v?.combustivel ?? 'FLEX', hodometro: v ? String(v.hodometro) : '0', status: v?.status ?? 'ATIVO',
    licenciamentoVence: v?.licenciamentoVence ?? '', seguroVence: v?.seguroVence ?? '', observacao: v?.observacao ?? '',
  });
  const { busy, run } = useAction();
  const placa = normalizarPlaca(f.placa);
  const placaOk = placaValida(placa);
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  async function salvar() {
    const corpo = {
      placa, marca: f.marca, modelo: f.modelo, ano: intOuNull(f.ano), tipo: f.tipo, capacidade: f.capacidade, combustivel: f.combustivel,
      hodometro: intOuNull(f.hodometro) ?? 0, status: f.status, licenciamentoVence: f.licenciamentoVence || null, seguroVence: f.seguroVence || null, observacao: f.observacao,
    };
    if (await run(() => (v ? put(`/rotas/veiculos/${v.id}`, corpo) : post('/rotas/veiculos', corpo)), v ? 'Veículo atualizado' : 'Veículo cadastrado')) onDone();
  }
  async function excluir() {
    if (!v || !confirm(`Excluir o veículo ${placaFormatada(v.placa)}?`)) return;
    if (await run(() => del(`/rotas/veiculos/${v.id}`), 'Veículo excluído')) onDone();
  }
  return (
    <Modal title={v ? `Veículo ${placaFormatada(v.placa)}` : 'Novo veículo'} onClose={onClose}>
      <div className="stack">
        <Field label="Placa" hint={f.placa && !placaOk ? 'Placa inválida. Ex.: ABC1D23 ou ABC-1234' : 'Antiga (ABC-1234) ou Mercosul (ABC1D23)'}>
          <input value={f.placa} onChange={(e) => set({ placa: e.target.value.toUpperCase() })} maxLength={8} autoCapitalize="characters" placeholder="ABC1D23" aria-invalid={!!f.placa && !placaOk} />
        </Field>
        <div className="grid g2" style={{ gap: 12 }}>
          <Field label="Tipo"><select value={f.tipo} onChange={(e) => set({ tipo: e.target.value as Veiculo['tipo'] })}>{TIPOS_VEICULO.map((t) => <option key={t} value={t}>{NOME_TIPO_VEICULO[t]}</option>)}</select></Field>
          <Field label="Situação"><select value={f.status} onChange={(e) => set({ status: e.target.value as Veiculo['status'] })}>{Object.entries(NOME_STATUS_VEICULO).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
          <Field label="Marca"><input value={f.marca} onChange={(e) => set({ marca: e.target.value })} placeholder="Ex.: Fiat" /></Field>
          <Field label="Modelo"><input value={f.modelo} onChange={(e) => set({ modelo: e.target.value })} placeholder="Ex.: Fiorino" /></Field>
          <Field label="Ano"><input value={f.ano} onChange={(e) => set({ ano: e.target.value })} inputMode="numeric" maxLength={4} /></Field>
          <Field label="Combustível"><select value={f.combustivel} onChange={(e) => set({ combustivel: e.target.value })}>{COMBUSTIVEIS.map((c) => <option key={c} value={c}>{NOME_COMBUSTIVEL[c]}</option>)}</select></Field>
          <Field label="Hodômetro (km)"><input value={f.hodometro} onChange={(e) => set({ hodometro: e.target.value })} inputMode="numeric" /></Field>
          <Field label="Capacidade"><input value={f.capacidade} onChange={(e) => set({ capacidade: e.target.value })} placeholder="Ex.: 650 kg" /></Field>
          <Field label="Licenciamento vence"><input type="date" value={f.licenciamentoVence} onChange={(e) => set({ licenciamentoVence: e.target.value })} /></Field>
          <Field label="Seguro vence"><input type="date" value={f.seguroVence} onChange={(e) => set({ seguroVence: e.target.value })} /></Field>
        </div>
        <Field label="Observação"><textarea value={f.observacao} onChange={(e) => set({ observacao: e.target.value })} rows={2} maxLength={500} /></Field>
        <div className="row between">
          {v ? <button type="button" className="btn danger" disabled={busy} onClick={excluir}>Excluir</button> : <span />}
          <button type="button" className="btn primary" disabled={busy || !placaOk} onClick={salvar}>Salvar</button>
        </div>
      </div>
    </Modal>
  );
}
