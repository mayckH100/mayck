/**
 * v1.62.0 — MCK ROTAS: lista de rotas por status e formulário de rota (motorista, veículo, data e paradas em ordem).
 * O gestor vê todas e cria/edita; o funcionário (motorista) vê só as dele ("Minhas rotas") e abre para executar.
 */
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { post, put } from '../api';
import { useAuth } from '../auth';
import { useApi, Async, Empty, Modal, Field, useAction } from '../ui';
import { brl, toCents, fromCents } from '../erp/format';
import { Cabecalho } from '../erp/pagina';
import { placaFormatada } from '../../../server/rotas/rotasRegras';
import { pareceEndereco } from '../../../server/rotas/rotasNavegacao';
import { LinhaRota } from './Painel';
import { NOME_TIPO_PARADA, hojeIso, intOuNull, nomeVeiculo, type Local, type Motorista, type Parada, type Rota, type Veiculo } from './comum';

const FILTROS: { id: string; label: string; status: Rota['status'][] }[] = [
  { id: 'abertas', label: 'A fazer', status: ['RASCUNHO', 'PLANEJADA', 'ATRIBUIDA'] },
  { id: 'rua', label: 'Na rua', status: ['EM_ANDAMENTO', 'PAUSADA'] },
  { id: 'fim', label: 'Concluídas', status: ['CONCLUIDA', 'OCORRENCIA'] },
  { id: 'canc', label: 'Canceladas', status: ['CANCELADA'] },
  { id: 'todas', label: 'Todas', status: [] },
];

export default function Rotas() {
  const { can } = useAuth();
  const gestor = can('OWNER', 'ADMIN');
  const [sp, setSp] = useSearchParams();
  const lista = useApi<Rota[]>('/rotas/rotas');
  const motoristas = useApi<{ motoristas: Motorista[] }>('/rotas/motoristas');
  const veiculos = useApi<Veiculo[]>('/rotas/veiculos');
  const [filtro, setFiltro] = useState(gestor ? 'abertas' : 'todas');
  const novo = gestor && sp.get('nova') === '1';
  const nav = useNavigate();
  const nomeM = (id: string | null) => motoristas.data?.motoristas.find((m) => m.id === id)?.nome;
  const placaV = (id: string | null) => { const v = veiculos.data?.find((x) => x.id === id); return v ? placaFormatada(v.placa) : undefined; };
  const f = FILTROS.find((x) => x.id === filtro)!;
  return (
    <div className="stack">
      <Cabecalho titulo={gestor ? 'Rotas' : 'Minhas rotas'}
        ajuda={gestor ? 'Monte a rota com motorista, veículo, data e as paradas na ordem. O motorista abre no celular, inicia, registra cada coleta ou entrega e conclui com o km.' : 'Suas rotas. Toque numa rota para iniciar, registrar cada parada e concluir.'}
        acao={gestor ? { label: '+ Nova rota', onClick: () => setSp({ nova: '1' }) } : undefined} />
      <div className="tabs" role="tablist">
        {FILTROS.map((x) => <button key={x.id} type="button" role="tab" aria-selected={filtro === x.id} className={filtro === x.id ? 'on' : ''} onClick={() => setFiltro(x.id)}>{x.label}</button>)}
      </div>
      <Async state={lista}>{(l) => {
        const vis = f.status.length ? l.filter((r) => f.status.includes(r.status)) : l;
        if (!l.length) return gestor
          ? <Empty title="Nenhuma rota ainda"><button className="btn primary" onClick={() => setSp({ nova: '1' })}>Criar a primeira rota</button></Empty>
          : <Empty title="Nenhuma rota para você">Quando o gestor atribuir uma rota a você, ela aparece aqui.</Empty>;
        if (!vis.length) return <div className="small muted">Nenhuma rota nesta lista.</div>;
        return <div className="stack" style={{ gap: 8 }}>{vis.map((r) => <LinhaRota key={r.id} r={r} motorista={gestor ? nomeM(r.motoristaId) : undefined} veiculo={placaV(r.veiculoId)} />)}</div>;
      }}</Async>
      {novo && <FormRota rota={null} onClose={() => setSp({})} onDone={(r) => { setSp({}); lista.reload(); nav(`/rotas/rotas/${r.id}`); }} />}
    </div>
  );
}

// v1.63.1: cidade, UF, CEP e observação seguem junto (editados em "Editar parada"), para não se perderem ao salvar a rota
type LinhaParada = { tipo: Parada['tipo']; localId: string; nome: string; endereco: string; quantidade: string; unidade: string; notaFiscal: string; cidade: string; uf: string; cep: string; observacao: string };
const paradaVazia = (tipo: Parada['tipo'] = 'ENTREGA'): LinhaParada => ({ tipo, localId: '', nome: '', endereco: '', quantidade: '', unidade: '', notaFiscal: '', cidade: '', uf: '', cep: '', observacao: '' });

/** Criar ou editar (antes de iniciar) uma rota. */
export function FormRota({ rota, onClose, onDone }: { rota: Rota | null; onClose: () => void; onDone: (r: Rota) => void }) {
  const motoristas = useApi<{ motoristas: Motorista[] }>('/rotas/motoristas');
  const veiculos = useApi<Veiculo[]>('/rotas/veiculos');
  const locais = useApi<Local[]>('/rotas/locais');
  const [f, setF] = useState({
    data: rota?.data ?? hojeIso(), horaPrevista: rota?.horaPrevista ?? '', motoristaId: rota?.motoristaId ?? '', veiculoId: rota?.veiculoId ?? '',
    contratante: rota?.contratante ?? '', kmPrevisto: rota?.kmPrevisto != null ? String(rota.kmPrevisto) : '', kmLimite: rota?.kmLimite != null ? String(rota.kmLimite) : '',
    frete: rota?.freteCents ? fromCents(rota.freteCents) : '', observacao: rota?.observacao ?? '',
    ...custosIniciais(rota),
  });
  const [paradas, setParadas] = useState<LinhaParada[]>(() => rota?.paradas.length
    ? rota.paradas.map((p) => ({ tipo: p.tipo, localId: p.localId ?? '', nome: p.localId ? '' : p.nome, endereco: p.localId ? '' : p.endereco, quantidade: p.quantidade != null ? String(p.quantidade) : '', unidade: p.unidade, notaFiscal: p.notaFiscal, cidade: p.localId ? '' : p.cidade ?? '', uf: p.localId ? '' : p.uf ?? '', cep: p.localId ? '' : p.cep ?? '', observacao: p.observacao ?? '' }))
    : [paradaVazia('COLETA'), paradaVazia('ENTREGA')]);
  const { busy, run } = useAction();
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const mudar = (i: number, p: Partial<LinhaParada>) => setParadas(paradas.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const mover = (i: number, d: -1 | 1) => { const n = [...paradas]; const j = i + d; if (j < 0 || j >= n.length) return; [n[i], n[j]] = [n[j], n[i]]; setParadas(n); };
  const vazia = (p: LinhaParada) => !p.localId && !p.nome.trim() && !p.endereco.trim();
  const usadas = paradas.filter((p) => !vazia(p));
  const ativos = (motoristas.data?.motoristas ?? []).filter((m) => m.status === 'ATIVO' || m.id === f.motoristaId);
  const vAtivos = (veiculos.data ?? []).filter((v) => v.status !== 'INATIVO' || v.id === f.veiculoId);

  async function salvar() {
    const corpo = {
      data: f.data, horaPrevista: f.horaPrevista, motoristaId: f.motoristaId || null, veiculoId: f.veiculoId || null, contratante: f.contratante.trim(),
      kmPrevisto: intOuNull(f.kmPrevisto), kmLimite: intOuNull(f.kmLimite), freteCents: toCents(f.frete), observacao: f.observacao, ...corpoCustos(f),
      // v1.63.1: nome que é, na verdade, um endereço ("Rua Itapetininga 144") e sem endereço → vai para o campo Endereço
      paradas: usadas.map((p) => { const nomeEnd = !p.localId && !p.endereco.trim() && pareceEndereco(p.nome); return { tipo: p.tipo, localId: p.localId || null, nome: p.localId || nomeEnd ? '' : p.nome.trim(), endereco: p.localId ? '' : nomeEnd ? p.nome.trim() : p.endereco.trim(), cidade: p.localId ? '' : p.cidade, uf: p.localId ? '' : p.uf, cep: p.localId ? '' : p.cep, observacao: p.observacao, quantidade: intOuNull(p.quantidade), unidade: p.unidade.trim(), notaFiscal: p.notaFiscal.trim() }; }),
    };
    const r = await run(() => (rota ? put<Rota>(`/rotas/rotas/${rota.id}`, corpo) : post<Rota>('/rotas/rotas', corpo)), rota ? 'Rota atualizada' : 'Rota criada');
    if (r) onDone(r);
  }

  return (
    <Modal title={rota ? `Editar rota ${rota.numero}` : 'Nova rota'} onClose={onClose}>
      <div className="stack">
        <div className="grid g2" style={{ gap: 12 }}>
          <Field label="Data"><input type="date" value={f.data} onChange={(e) => set({ data: e.target.value })} /></Field>
          <Field label="Hora prevista"><input type="time" value={f.horaPrevista} onChange={(e) => set({ horaPrevista: e.target.value })} /></Field>
          <Field label="Motorista">
            <select value={f.motoristaId} onChange={(e) => { const id = e.target.value; const m = ativos.find((x) => x.id === id); set({ motoristaId: id, veiculoId: f.veiculoId || m?.veiculoId || '' }); }}>
              <option value="">Sem motorista (planejada)</option>
              {ativos.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
            </select>
          </Field>
          <Field label="Veículo">
            <select value={f.veiculoId} onChange={(e) => set({ veiculoId: e.target.value })}>
              <option value="">Sem veículo</option>
              {vAtivos.map((v) => <option key={v.id} value={v.id}>{nomeVeiculo(v)}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Contratante (opcional)"><input value={f.contratante} onChange={(e) => set({ contratante: e.target.value })} placeholder="Quem pagou o frete" /></Field>
        <div className="grid g2" style={{ gap: 12 }}>
          <Field label="Km previsto"><input value={f.kmPrevisto} onChange={(e) => set({ kmPrevisto: e.target.value })} inputMode="numeric" /></Field>
          <Field label="Km limite" hint="Avisa se rodar mais que isso"><input value={f.kmLimite} onChange={(e) => set({ kmLimite: e.target.value })} inputMode="numeric" /></Field>
          <Field label="Frete (R$)"><input value={f.frete} onChange={(e) => set({ frete: e.target.value })} inputMode="decimal" placeholder="0,00" /></Field>
        </div>
        <CamposCustos f={f} set={set} />

        <div className="card stack" style={{ padding: 10 }}>
          <div className="row between"><strong className="small">Paradas em ordem ({usadas.length})</strong></div>
          {paradas.map((p, i) => (
            <div key={i} className="stack" style={{ gap: 6, borderTop: i ? '1px solid var(--line)' : undefined, paddingTop: i ? 8 : 0 }} aria-label={`Parada ${i + 1}`}>
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <strong className="small" style={{ minWidth: 22 }}>{i + 1}.</strong>
                <select value={p.tipo} onChange={(e) => mudar(i, { tipo: e.target.value as Parada['tipo'] })} aria-label={`Tipo da parada ${i + 1}`} style={{ flex: '1 1 0', minWidth: 0 }}>
                  {Object.entries(NOME_TIPO_PARADA).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
                </select>
                <button type="button" className="btn sm" aria-label="Subir" disabled={i === 0} onClick={() => mover(i, -1)}>↑</button>
                <button type="button" className="btn sm" aria-label="Descer" disabled={i === paradas.length - 1} onClick={() => mover(i, 1)}>↓</button>
                <button type="button" className="btn sm danger" aria-label={`Tirar a parada ${i + 1}`} onClick={() => setParadas(paradas.filter((_, j) => j !== i))}>✕</button>
              </div>
              <select value={p.localId} onChange={(e) => mudar(i, { localId: e.target.value })} aria-label={`Local da parada ${i + 1}`}>
                <option value="">Digitar endereço…</option>
                {(locais.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.nome}{l.cidade ? ` · ${l.cidade}` : ''}</option>)}
              </select>
              {!p.localId && <div className="grid g2" style={{ gap: 6 }}>
                <label className="small" style={{ display: 'grid', gap: 2 }}>Nome do cliente
                  <input value={p.nome} onChange={(e) => mudar(i, { nome: e.target.value })} placeholder="Ex.: Mercado Y" aria-label={`Nome da parada ${i + 1}`} /></label>
                <label className="small" style={{ display: 'grid', gap: 2 }}>Endereço (rua, número, cidade)
                  <input value={p.endereco} onChange={(e) => mudar(i, { endereco: e.target.value })} placeholder="Ex.: Rua Itapetininga, 144, São Paulo" aria-label={`Endereço da parada ${i + 1}`} /></label>
                {!p.endereco.trim() && pareceEndereco(p.nome) && <span className="small muted" style={{ gridColumn: '1 / -1' }}>Isso parece um endereço: ao salvar, vai para o campo Endereço.</span>}
              </div>}
              <div className="row" style={{ flexWrap: 'nowrap' }}>
                <input value={p.quantidade} onChange={(e) => mudar(i, { quantidade: e.target.value })} inputMode="numeric" placeholder="Qtd." aria-label={`Quantidade da parada ${i + 1}`} style={{ flex: '1 1 0', minWidth: 0 }} />
                <input value={p.unidade} onChange={(e) => mudar(i, { unidade: e.target.value })} placeholder="Unid. (cx)" aria-label={`Unidade da parada ${i + 1}`} style={{ flex: '1 1 0', minWidth: 0 }} />
                <input value={p.notaFiscal} onChange={(e) => mudar(i, { notaFiscal: e.target.value })} placeholder="Nota fiscal" aria-label={`Nota fiscal da parada ${i + 1}`} style={{ flex: '1 1 0', minWidth: 0 }} />
              </div>
            </div>
          ))}
          <button type="button" className="btn sm" onClick={() => setParadas([...paradas, paradaVazia()])} disabled={paradas.length >= 60}>+ Adicionar parada</button>
        </div>

        <Field label="Observação"><textarea value={f.observacao} onChange={(e) => set({ observacao: e.target.value })} rows={2} maxLength={1000} /></Field>
        <div className="row between">
          <span className="small muted">{f.frete ? `Frete ${brl(toCents(f.frete))}` : ''}</span>
          <button type="button" className="btn primary" disabled={busy || !f.data} onClick={salvar}>{rota ? 'Salvar' : 'Criar rota'}</button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------- v1.66.0: custos da rota (combustível, pedágio, outros) e o lucro ----------------
export interface FormCustos { frete: string; combustivel: string; pedagio: string; outros: string; outrosDescricao: string }
export const custosIniciais = (r?: Rota | null) => ({
  combustivel: r?.combustivelCents ? fromCents(r.combustivelCents) : '', pedagio: r?.pedagioCents ? fromCents(r.pedagioCents) : '',
  outros: r?.outrosCustosCents ? fromCents(r.outrosCustosCents) : '', outrosDescricao: r?.outrosCustosDescricao ?? '',
});
export const corpoCustos = (f: FormCustos) => ({
  combustivelCents: toCents(f.combustivel), pedagioCents: toCents(f.pedagio), outrosCustosCents: toCents(f.outros), outrosCustosDescricao: f.outrosDescricao.trim(),
});
/** Campos de custos com o lucro calculado na hora (frete − custos). */
export function CamposCustos<T extends FormCustos>({ f, set }: { f: T; set: (p: Partial<FormCustos>) => void }) {
  const c = corpoCustos(f);
  const custos = c.combustivelCents + c.pedagioCents + c.outrosCustosCents;
  const lucro = toCents(f.frete) - custos;
  return (
    <div className="card stack" style={{ padding: 10, gap: 8 }} aria-label="Custos da rota">
      <strong className="small">Custos da rota</strong>
      <div className="grid g2" style={{ gap: 12 }}>
        <Field label="Combustível (R$)"><input value={f.combustivel} onChange={(e) => set({ combustivel: e.target.value })} inputMode="decimal" placeholder="0,00" aria-label="Combustível" /></Field>
        <Field label="Pedágio (R$)"><input value={f.pedagio} onChange={(e) => set({ pedagio: e.target.value })} inputMode="decimal" placeholder="0,00" aria-label="Pedágio" /></Field>
        <Field label="Outros (R$)"><input value={f.outros} onChange={(e) => set({ outros: e.target.value })} inputMode="decimal" placeholder="0,00" aria-label="Outros custos" /></Field>
        <Field label="Descrição de outros (opcional)"><input value={f.outrosDescricao} onChange={(e) => set({ outrosDescricao: e.target.value })} maxLength={200} placeholder="Ex.: estacionamento, chapa" /></Field>
      </div>
      <div className="small">Custos: <strong>{brl(custos)}</strong> · Lucro: <strong style={{ color: lucro < 0 ? 'var(--danger)' : undefined }}>{brl(lucro)}</strong></div>
    </div>
  );
}
