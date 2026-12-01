/**
 * v1.62.0 — MCK ROTAS: abrir uma rota e executar (celular do motorista):
 * iniciar com o hodômetro, pausar/retomar, registrar cada parada (feita ou com pendência), concluir com o km final.
 * O gestor também edita (antes de iniciar), cancela com motivo ou exclui (se ainda não começou).
 */
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { post, del } from '../api';
import { useAuth } from '../auth';
import { useApi, Async, Modal, Field, useAction, fmtDate } from '../ui';
import { brl } from '../erp/format';
import { placaFormatada } from '../../../server/rotas/rotasRegras';
import { FormRota } from './Rotas';
import { BadgeParada, BadgeRota, NOME_STATUS_PARADA, NOME_TIPO_PARADA, dataBr, intOuNull, km, type Motorista, type Parada, type Rota, type StatusParada, type Veiculo } from './comum';

type Janela = null | 'iniciar' | 'concluir' | 'cancelar' | 'editar' | { parada: Parada };

export default function RotaDetalhe() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const gestor = can('OWNER', 'ADMIN');
  const rota = useApi<Rota>(`/rotas/rotas/${id}`, [id]);
  const motoristas = useApi<{ motoristas: Motorista[] }>('/rotas/motoristas');
  const veiculos = useApi<Veiculo[]>('/rotas/veiculos');
  const [janela, setJanela] = useState<Janela>(null);
  const { busy, run } = useAction();
  const nav = useNavigate();
  const atualizar = (r?: Rota) => { setJanela(null); if (r) rota.setData(r); else rota.reload(); };

  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <Link to={gestor ? '/rotas/rotas' : '/rotas/minhas'} className="small">‹ Voltar para {gestor ? 'Rotas' : 'Minhas rotas'}</Link>
      <Async state={rota}>{(r) => {
        const motorista = motoristas.data?.motoristas.find((m) => m.id === r.motoristaId);
        const veiculo = veiculos.data?.find((v) => v.id === r.veiculoId);
        const naoComecou = ['RASCUNHO', 'PLANEJADA', 'ATRIBUIDA'].includes(r.status);
        const encerrada = ['CONCLUIDA', 'CANCELADA', 'OCORRENCIA'].includes(r.status);
        const pendentes = r.paradas.filter((p) => p.status === 'PENDENTE').length;
        const pausar = async () => { const u = await run(() => post<Rota>(`/rotas/rotas/${r.id}/pausar`), 'Rota pausada'); if (u) atualizar(u); };
        const retomar = async () => { const u = await run(() => post<Rota>(`/rotas/rotas/${r.id}/iniciar`, {}), 'Rota retomada'); if (u) atualizar(u); };
        const excluir = async () => { if (!confirm(`Excluir a rota ${r.numero}?`)) return; if (await run(() => del(`/rotas/rotas/${r.id}`), 'Rota excluída')) nav('/rotas/rotas'); };
        return (
          <>
            <div className="card stack">
              <div className="row between"><h1 style={{ margin: 0, fontSize: 20 }}>Rota {r.numero}</h1><BadgeRota status={r.status} /></div>
              <div className="small" style={{ display: 'grid', gap: 2 }}>
                <span>📅 {dataBr(r.data)}{r.horaPrevista ? ` às ${r.horaPrevista}` : ''}</span>
                <span>👤 {motorista?.nome ?? 'Sem motorista'} · ⛟ {veiculo ? placaFormatada(veiculo.placa) : 'Sem veículo'}</span>
                {r.contratante && <span>Contratante: {r.contratante}</span>}
                <span>Km previsto: {km(r.kmPrevisto)}{r.kmLimite != null ? ` · limite ${km(r.kmLimite)}` : ''}{r.kmReal != null ? ` · rodado ${km(r.kmReal)}` : ''}</span>
                {(r.hodometroInicial != null || r.hodometroFinal != null) && <span>Hodômetro: {km(r.hodometroInicial)} → {km(r.hodometroFinal)}</span>}
                {r.inicioEm && <span>Início: {fmtDate(r.inicioEm)}{r.fimEm ? ` · Fim: ${fmtDate(r.fimEm)}` : ''}</span>}
                {gestor && r.freteCents > 0 && <span>Frete: {brl(r.freteCents)}</span>}
              </div>
              {r.alerta && <div className="alert err small">⚠ {r.alerta}</div>}
              {r.observacao && <div className="small muted" style={{ whiteSpace: 'pre-wrap' }}>{r.observacao}</div>}

              <div className="row" style={{ gap: 8 }}>
                {naoComecou && <button className="btn primary" disabled={busy} onClick={() => setJanela('iniciar')}>▶ Iniciar rota</button>}
                {r.status === 'PAUSADA' && <button className="btn primary" disabled={busy} onClick={retomar}>▶ Retomar</button>}
                {r.status === 'EM_ANDAMENTO' && <button className="btn" disabled={busy} onClick={pausar}>⏸ Pausar</button>}
                {(r.status === 'EM_ANDAMENTO' || r.status === 'PAUSADA') && <button className="btn primary" disabled={busy} onClick={() => setJanela('concluir')}>✓ Concluir</button>}
                {gestor && naoComecou && <button className="btn" disabled={busy} onClick={() => setJanela('editar')}>Editar</button>}
                {gestor && !encerrada && <button className="btn danger" disabled={busy} onClick={() => setJanela('cancelar')}>Cancelar rota</button>}
                {gestor && naoComecou && <button className="btn ghost danger" disabled={busy} onClick={excluir}>Excluir</button>}
              </div>
            </div>

            <section className="stack" aria-label="Paradas">
              <h2 style={{ margin: 0 }}>Paradas ({r.paradas.length}){r.paradas.length ? <span className="small muted"> · {r.paradas.length - pendentes} feita(s)</span> : null}</h2>
              {!r.paradas.length && <div className="small muted">Rota sem paradas.</div>}
              {r.paradas.map((p) => (
                <div key={p.id} className="card" style={{ padding: 12, display: 'grid', gap: 4 }} data-testid="parada">
                  <div className="row between"><strong>{p.seq}. {NOME_TIPO_PARADA[p.tipo]} · {p.nome || 'Sem nome'}</strong><BadgeParada status={p.status} /></div>
                  {p.endereco && <a className="small" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.endereco)}`} target="_blank" rel="noreferrer">📍 {p.endereco}</a>}
                  <div className="small muted">
                    {[p.quantidade != null && `Qtd.: ${p.quantidade}${p.unidade ? ` ${p.unidade}` : ''}`, p.quantidadeFeita != null && p.status !== 'PENDENTE' && `feita: ${p.quantidadeFeita}`, p.notaFiscal && `NF ${p.notaFiscal}`, p.recebedor && `recebeu: ${p.recebedor}`, p.feitaEm && fmtDate(p.feitaEm)].filter(Boolean).join(' · ')}
                  </div>
                  {p.ocorrencia && <div className="small" style={{ color: 'var(--danger)' }}>{p.ocorrencia}</div>}
                  {r.status === 'EM_ANDAMENTO' && <div className="row"><button className="btn sm primary" onClick={() => setJanela({ parada: p })}>{p.status === 'PENDENTE' ? 'Registrar' : 'Corrigir registro'}</button></div>}
                </div>
              ))}
              {r.status === 'PAUSADA' && pendentes > 0 && <div className="small muted">Retome a rota para registrar as paradas.</div>}
              {naoComecou && r.paradas.length > 0 && <div className="small muted">Inicie a rota para registrar as paradas.</div>}
            </section>

            {janela === 'iniciar' && <Hodometro titulo="Iniciar rota" rotulo="Hodômetro agora (km)" botao="Iniciar" inicial={veiculo?.hodometro} onClose={() => setJanela(null)}
              onSalvar={(h) => run(() => post<Rota>(`/rotas/rotas/${r.id}/iniciar`, { hodometro: h }), 'Rota iniciada').then((u) => { if (u) atualizar(u); })} />}
            {janela === 'concluir' && <Hodometro titulo="Concluir rota" rotulo="Hodômetro final (km)" botao="Concluir" minimo={r.hodometroInicial} comObs
              aviso={pendentes ? `${pendentes} parada(s) ainda pendente(s): a rota fica como "Com ocorrência".` : undefined} onClose={() => setJanela(null)}
              onSalvar={(h, obs) => run(() => post<Rota>(`/rotas/rotas/${r.id}/concluir`, { hodometro: h, ...(obs ? { observacao: obs } : {}) }), 'Rota concluída').then((u) => { if (u) atualizar(u); })} />}
            {janela === 'cancelar' && <Cancelar onClose={() => setJanela(null)}
              onSalvar={(motivo) => run(() => post<Rota>(`/rotas/rotas/${r.id}/cancelar`, { motivo }), 'Rota cancelada').then((u) => { if (u) atualizar(u); })} />}
            {janela === 'editar' && <FormRota rota={r} onClose={() => setJanela(null)} onDone={(u) => atualizar(u)} />}
            {janela && typeof janela === 'object' && <RegistrarParada p={janela.parada} onClose={() => setJanela(null)}
              onSalvar={(corpo) => run(() => post(`/rotas/rotas/${r.id}/paradas/${janela.parada.id}/registrar`, corpo), 'Parada registrada').then((u) => { if (u) atualizar(); })} />}
          </>
        );
      }}</Async>
    </div>
  );
}

function Hodometro({ titulo, rotulo, botao, inicial, minimo, aviso, comObs, onClose, onSalvar }: {
  titulo: string; rotulo: string; botao: string; inicial?: number | null; minimo?: number | null; aviso?: string; comObs?: boolean;
  onClose: () => void; onSalvar: (h: number, obs: string) => Promise<void>;
}) {
  const [v, setV] = useState(inicial != null ? String(inicial) : '');
  const [obs, setObs] = useState('');
  const [busy, setBusy] = useState(false);
  const h = intOuNull(v);
  const baixo = h != null && minimo != null && h < minimo;
  return (
    <Modal title={titulo} onClose={onClose}>
      <div className="stack">
        <Field label={rotulo} hint={baixo ? `Menor que o inicial (${km(minimo)})` : minimo != null ? `Inicial: ${km(minimo)}${h != null && !baixo ? ` · rodou ${km(h - minimo)}` : ''}` : undefined}>
          <input value={v} onChange={(e) => setV(e.target.value)} inputMode="numeric" autoFocus aria-invalid={baixo} />
        </Field>
        {comObs && <Field label="Observação (opcional)"><textarea value={obs} onChange={(e) => setObs(e.target.value)} rows={2} maxLength={500} /></Field>}
        {aviso && <div className="alert warn small">{aviso}</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Voltar</button>
          <button type="button" className="btn primary" disabled={busy || h == null || baixo} onClick={async () => { setBusy(true); await onSalvar(h!, obs.trim()); setBusy(false); }}>{botao}</button>
        </div>
      </div>
    </Modal>
  );
}

function Cancelar({ onClose, onSalvar }: { onClose: () => void; onSalvar: (motivo: string) => Promise<void> }) {
  const [motivo, setMotivo] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title="Cancelar rota" onClose={onClose}>
      <div className="stack">
        <Field label="Motivo do cancelamento"><textarea value={motivo} onChange={(e) => setMotivo(e.target.value)} rows={2} maxLength={300} autoFocus placeholder="Ex.: cliente adiou a entrega" /></Field>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Voltar</button>
          <button type="button" className="btn danger" disabled={busy || motivo.trim().length < 3} onClick={async () => { setBusy(true); await onSalvar(motivo.trim()); setBusy(false); }}>Cancelar rota</button>
        </div>
      </div>
    </Modal>
  );
}

const OPCOES: StatusParada[] = ['FEITA', 'PARCIAL', 'RECUSADA', 'FECHADO', 'AVARIA'];

function RegistrarParada({ p, onClose, onSalvar }: { p: Parada; onClose: () => void; onSalvar: (corpo: object) => Promise<void> }) {
  const [status, setStatus] = useState<StatusParada>(p.status === 'PENDENTE' ? 'FEITA' : p.status);
  const [qtd, setQtd] = useState(p.quantidadeFeita != null ? String(p.quantidadeFeita) : '');
  const [recebedor, setRecebedor] = useState(p.recebedor);
  const [ocorrencia, setOcorrencia] = useState(p.ocorrencia);
  const [busy, setBusy] = useState(false);
  const q = intOuNull(qtd);
  const parcialRuim = status === 'PARCIAL' && (q == null || (p.quantidade != null && q >= p.quantidade));
  const faltaOcorrencia = status !== 'FEITA' && !ocorrencia.trim();
  return (
    <Modal title={`${NOME_TIPO_PARADA[p.tipo]} · ${p.nome || `parada ${p.seq}`}`} onClose={onClose}>
      <div className="stack">
        <div className="row" role="radiogroup" aria-label="Como foi">
          {OPCOES.map((o) => <button key={o} type="button" role="radio" aria-checked={status === o} className={`btn sm ${status === o ? 'primary' : ''}`} onClick={() => setStatus(o)}>{o === 'FEITA' ? '✓ Feita' : NOME_STATUS_PARADA[o]}</button>)}
        </div>
        {(status === 'PARCIAL' || p.quantidade != null) && <Field label={`Quantidade feita${p.quantidade != null ? ` (prevista: ${p.quantidade}${p.unidade ? ` ${p.unidade}` : ''})` : ''}`} hint={parcialRuim ? 'Na entrega parcial, informe a quantidade feita, menor que a prevista' : undefined}>
          <input value={qtd} onChange={(e) => setQtd(e.target.value)} inputMode="numeric" placeholder={status === 'FEITA' && p.quantidade != null ? String(p.quantidade) : ''} />
        </Field>}
        <Field label="Quem recebeu / entregou"><input value={recebedor} onChange={(e) => setRecebedor(e.target.value)} maxLength={120} /></Field>
        <Field label={status === 'FEITA' ? 'Observação (opcional)' : 'O que aconteceu'}><textarea value={ocorrencia} onChange={(e) => setOcorrencia(e.target.value)} rows={2} maxLength={500} /></Field>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Voltar</button>
          <button type="button" className="btn primary" disabled={busy || parcialRuim || faltaOcorrencia}
            onClick={async () => { setBusy(true); await onSalvar({ status, quantidadeFeita: q, recebedor: recebedor.trim(), ocorrencia: ocorrencia.trim() }); setBusy(false); }}>Salvar</button>
        </div>
      </div>
    </Modal>
  );
}
