/**
 * v1.62.0 — MCK ROTAS: abrir uma rota e executar (celular do motorista):
 * iniciar com o hodômetro, pausar/retomar, registrar cada parada (feita ou com pendência), concluir com o km final.
 * O gestor também edita (antes de iniciar), cancela com motivo ou exclui (se ainda não começou).
 */
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { post, put, del } from '../api';
import { useAuth } from '../auth';
import { useApi, Async, Modal, Field, useAction, fmtDate } from '../ui';
import { brl, fromCents, toCents } from '../erp/format';
import { placaFormatada } from '../../../server/rotas/rotasRegras';
import { enderecoParada, linkGoogleMaps, linkRotaCompleta, linkWaze, nomeParada, pareceEndereco, pontoParada } from '../../../server/rotas/rotasNavegacao';
import { haversineKm, ordenarMaisProxima, temCoord, type Coord } from '../../../server/rotas/rotasGeo';
import { DIAS_SEMANA, NOME_DIA, avisoJanela, diaDaSemana, fechaEm, hhmm, minutos, normalizarDias, previsaoChegadas, temJanela, textoJanela } from '../../../server/rotas/rotasJanela';
import { FormRota, CamposCustos, corpoCustos, custosIniciais } from './Rotas';
import { NotaFiscal, VerFotos, corpoNf, dadosIniciais, problemasNf, type DadosNf } from './NotaFiscal';
import { BadgeParada, BadgeRota, NOME_STATUS_PARADA, NOME_TIPO_PARADA, dataBr, intOuNull, km, type Local, type Motorista, type Parada, type Rota, type StatusParada, type Veiculo } from './comum';

type Janela = null | 'iniciar' | 'concluir' | 'cancelar' | 'editar' | 'novaParada' | 'custos' | 'editarConcluida' | { parada: Parada } | { fotos: string } | { editarParada: Parada };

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
        // v1.63.1: com a rota em andamento/pausada, paradas pendentes podem ser corrigidas (gestor e motorista); o gestor também adiciona, remove e reordena
        const emCurso = r.status === 'EM_ANDAMENTO' || r.status === 'PAUSADA';
        const podeOrdenar = naoComecou || (gestor && emCurso);
        // v1.63.0: previsão de chegada (30 km/h em linha reta + 15 min por parada) só das pendentes, na ordem
        const listaPend = r.paradas.filter((p) => p.status === 'PENDENTE');
        const agora = new Date();
        const saida = ['EM_ANDAMENTO', 'PAUSADA'].includes(r.status) ? agora.getHours() * 60 + agora.getMinutes() : (minutos(r.horaPrevista) ?? agora.getHours() * 60 + agora.getMinutes());
        const chegadas = previsaoChegadas(listaPend, saida, { distancia: haversineKm });
        const previsao = new Map(listaPend.map((p, i) => [p.id, chegadas[i]]));
        const dia = /^\d{4}-\d{2}-\d{2}$/.test(r.data) ? diaDaSemana(r.data) : undefined;
        const pausar = async () => { const u = await run(() => post<Rota>(`/rotas/rotas/${r.id}/pausar`), 'Rota pausada'); if (u) atualizar(u); };
        const retomar = async () => { const u = await run(() => post<Rota>(`/rotas/rotas/${r.id}/iniciar`, {}), 'Rota retomada'); if (u) atualizar(u); };
        // v1.63.0: ordena as paradas pela mais próxima (a partir do celular ou da primeira parada) e grava a nova ordem
        const ordenar = async () => {
          const aqui = await posicaoAtual();
          const g = await run(() => post<Rota>(`/rotas/rotas/${r.id}/geocodificar`, {}));
          if (!g) return;
          const alvo = naoComecou ? g.paradas : g.paradas.filter((p) => p.status === 'PENDENTE'); // em andamento: só as pendentes
          const nova = ordenarMaisProxima(alvo, aqui, (p) => fechaEm(p.janela)); // empate: vai antes quem fecha antes
          const sem = alvo.filter((p) => !temCoord(p)).length;
          const msg = `${naoComecou ? 'Paradas' : 'Paradas pendentes'} ordenadas pela mais próxima${aqui ? ' a partir de onde você está' : ''}${sem ? ` · ${sem} sem localização ficaram no fim` : ''}`;
          const u = await run(() => post<Rota>(`/rotas/rotas/${r.id}/ordem`, { ids: nova.map((p) => p.id) }), msg);
          if (u) atualizar(u);
        };
        // v1.63.1: subir/descer uma parada pendente (as já registradas ficam onde estão)
        const listaPendIds = listaPend.map((p) => p.id);
        const mover = async (pid: string, d: -1 | 1) => {
          const ids = [...listaPendIds]; const i = ids.indexOf(pid); const j = i + d;
          if (i < 0 || j < 0 || j >= ids.length) return;
          [ids[i], ids[j]] = [ids[j], ids[i]];
          const u = await run(() => post<Rota>(`/rotas/rotas/${r.id}/ordem`, { ids }), 'Ordem atualizada'); if (u) atualizar(u);
        };
        const remover = async (p: Parada) => {
          if (!confirm(`Remover a parada ${p.seq} (${nomeParada(p) || enderecoParada(p) || 'sem nome'})?`)) return;
          const u = await run(() => del<Rota>(`/rotas/rotas/${r.id}/paradas/${p.id}`), 'Parada removida'); if (u) atualizar(u);
        };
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
                {gestor && (r.freteCents > 0 || (r.custosCents ?? 0) > 0) && <span>Frete: {brl(r.freteCents)}</span>}
                {gestor && (r.custosCents ?? 0) > 0 && <span>Custos: {brl(r.custosCents)} ({[r.combustivelCents && `combustível ${brl(r.combustivelCents)}`, r.pedagioCents && `pedágio ${brl(r.pedagioCents)}`, r.outrosCustosCents && `outros ${brl(r.outrosCustosCents)}${r.outrosCustosDescricao ? ` — ${r.outrosCustosDescricao}` : ''}`].filter(Boolean).join(' · ')})</span>}
                {gestor && (r.freteCents > 0 || (r.custosCents ?? 0) > 0) && <span data-testid="lucro-rota">Lucro: <strong style={{ color: (r.lucroCents ?? 0) < 0 ? 'var(--danger)' : undefined }}>{brl(r.lucroCents ?? r.freteCents)}</strong></span>}
              </div>
              {r.alerta && <div className="alert err small">⚠ {r.alerta}</div>}
              {r.observacao && <div className="small muted" style={{ whiteSpace: 'pre-wrap' }}>{r.observacao}</div>}

              <div className="row" style={{ gap: 8 }}>
                {naoComecou && <button className="btn primary" disabled={busy} onClick={() => setJanela('iniciar')}>▶ Iniciar rota</button>}
                {r.status === 'PAUSADA' && <button className="btn primary" disabled={busy} onClick={retomar}>▶ Retomar</button>}
                {r.status === 'EM_ANDAMENTO' && <button className="btn" disabled={busy} onClick={pausar}>⏸ Pausar</button>}
                {(r.status === 'EM_ANDAMENTO' || r.status === 'PAUSADA') && <button className="btn primary" disabled={busy} onClick={() => setJanela('concluir')}>✓ Concluir</button>}
                {podeOrdenar && (naoComecou ? r.paradas.length : pendentes) > 1 && <button className="btn" disabled={busy} onClick={ordenar} title="Usa a localização do celular (se liberada) e as coordenadas dos endereços">📍 Ordenar pela mais próxima</button>}
                {gestor && naoComecou && <button className="btn" disabled={busy} onClick={() => setJanela('editar')}>Editar</button>}
                {gestor && emCurso && <button className="btn" disabled={busy} onClick={() => setJanela('custos')}>💰 Frete e custos</button>}
                {gestor && (r.status === 'CONCLUIDA' || r.status === 'OCORRENCIA') && <button className="btn" disabled={busy} onClick={() => setJanela('editarConcluida')}>✎ Editar</button>}
                {gestor && emCurso && r.paradas.length < 60 && <button className="btn" disabled={busy} onClick={() => setJanela('novaParada')}>+ Adicionar parada</button>}
                {gestor && !encerrada && <button className="btn danger" disabled={busy} onClick={() => setJanela('cancelar')}>Cancelar rota</button>}
                {gestor && naoComecou && <button className="btn ghost danger" disabled={busy} onClick={excluir}>Excluir</button>}
              </div>
            </div>

            <section className="stack" aria-label="Paradas">
              <h2 style={{ margin: 0 }}>Paradas ({r.paradas.length}){r.paradas.length ? <span className="small muted"> · {r.paradas.length - pendentes} feita(s)</span> : null}</h2>
              {!r.paradas.length && <div className="small muted">Rota sem paradas.</div>}
              <RotaCompleta paradas={r.paradas.filter((p) => p.status === 'PENDENTE')} />
              {r.paradas.map((p) => (
                <div key={p.id} className="card" style={{ padding: 12, display: 'grid', gap: 4 }} data-testid="parada">
                  <div className="row between"><strong>{p.seq}. {NOME_TIPO_PARADA[p.tipo]} · {nomeParada(p) || 'Sem nome'}</strong><BadgeParada status={p.status} /></div>
                  {enderecoParada(p) ? <span className="small">📍 {enderecoParada(p)}</span> : <span className="small" style={{ color: 'var(--danger)' }}>📍 Sem endereço</span>}
                  {p.observacao && <span className="small muted">📝 {p.observacao}</span>}
                  {temJanela(p.janela) && <span className="small">🕒 {textoJanela(p.janela)}</span>}
                  {previsao.has(p.id) && !encerrada && <span className="small muted">Previsão de chegada: ~{hhmm(previsao.get(p.id)!)}</span>}
                  {previsao.has(p.id) && !encerrada && avisoJanela(previsao.get(p.id)!, p.janela, dia) && <span className="small" style={{ color: 'var(--danger)' }}>⚠ {avisoJanela(previsao.get(p.id)!, p.janela, dia)}</span>}
                  <Navegar p={p} />
                  <div className="small muted">
                    {[p.quantidade != null && `Qtd.: ${p.quantidade}${p.unidade ? ` ${p.unidade}` : ''}`, p.quantidadeFeita != null && p.status !== 'PENDENTE' && `feita: ${p.quantidadeFeita}`, p.notaFiscal && `NF ${p.notaFiscal}`, p.recebedor && `recebeu: ${p.recebedor}`, p.feitaEm && fmtDate(p.feitaEm)].filter(Boolean).join(' · ')}
                  </div>
                  {p.ocorrencia && <div className="small" style={{ color: 'var(--danger)' }}>{p.ocorrencia}</div>}
                  {(p.nfNumero || p.canhotoRecebedor || p.canhotoAssinado != null) && <div className="small muted">{[p.nfNumero && `NF ${p.nfNumero}${p.nfSerie ? `-${p.nfSerie}` : ''}`, p.nfDestinatarioNome, p.nfValorCents != null && brl(p.nfValorCents), p.canhotoRecebedor && `canhoto: ${p.canhotoRecebedor}`, p.canhotoAssinado === true && 'assinado', p.canhotoAssinado === false && 'sem assinatura'].filter(Boolean).join(' · ')}</div>}
                  {p.status !== 'PENDENTE' && <div><button type="button" className="btn sm ghost" onClick={() => setJanela({ fotos: p.id })}>📷 Ver fotos</button></div>}
                  {(r.status === 'EM_ANDAMENTO' || (emCurso && p.status === 'PENDENTE')) && <div className="row" style={{ gap: 6 }}>
                    {r.status === 'EM_ANDAMENTO' && <button className="btn sm primary" onClick={() => setJanela({ parada: p })}>{p.status === 'PENDENTE' ? 'Registrar' : 'Corrigir registro'}</button>}
                    {emCurso && p.status === 'PENDENTE' && <button className="btn sm" disabled={busy} onClick={() => setJanela({ editarParada: p })}>✎ Editar parada</button>}
                    {gestor && emCurso && p.status === 'PENDENTE' && <>
                      <button className="btn sm" aria-label={`Subir a parada ${p.seq}`} disabled={busy || listaPendIds[0] === p.id} onClick={() => mover(p.id, -1)}>↑</button>
                      <button className="btn sm" aria-label={`Descer a parada ${p.seq}`} disabled={busy || listaPendIds[listaPendIds.length - 1] === p.id} onClick={() => mover(p.id, 1)}>↓</button>
                      <button className="btn sm ghost danger" disabled={busy} onClick={() => remover(p)}>Remover</button>
                    </>}
                  </div>}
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
            {janela === 'custos' && <EditarValores r={r} onClose={() => setJanela(null)}
              onSalvar={(corpo) => run(() => put<Rota>(`/rotas/rotas/${r.id}`, corpo), 'Frete e custos salvos').then((u) => { if (u) atualizar(u); })} />}
            {janela === 'editarConcluida' && <EditarValores r={r} concluida onClose={() => setJanela(null)}
              onSalvar={(corpo) => run(() => put<Rota>(`/rotas/rotas/${r.id}/finalizada`, corpo), 'Rota concluída atualizada').then((u) => { if (u) atualizar(u); })} />}
            {janela === 'novaParada' && <FormParada titulo="Adicionar parada" gestor={gestor} onClose={() => setJanela(null)}
              onSalvar={(corpo) => run(() => post<Rota>(`/rotas/rotas/${r.id}/paradas`, corpo), 'Parada adicionada no fim da rota').then((u) => { if (u) atualizar(u); })} />}
            {janela && typeof janela === 'object' && 'editarParada' in janela && <FormParada titulo={`Editar parada ${janela.editarParada.seq}`} p={janela.editarParada} gestor={gestor} onClose={() => setJanela(null)}
              onSalvar={(corpo) => run(() => put<Rota>(`/rotas/rotas/${r.id}/paradas/${janela.editarParada.id}`, corpo), 'Parada atualizada').then((u) => { if (u) atualizar(u); })} />}
            {janela && typeof janela === 'object' && 'fotos' in janela && <VerFotos rotaId={r.id} paradaId={janela.fotos} onClose={() => setJanela(null)} />}
            {janela && typeof janela === 'object' && 'parada' in janela && <RegistrarParada rotaId={r.id} p={janela.parada} onClose={() => setJanela(null)}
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

function RegistrarParada({ rotaId, p, onClose, onSalvar }: { rotaId: string; p: Parada; onClose: () => void; onSalvar: (corpo: object) => Promise<void> }) {
  // v1.63.0: NF e canhoto (foto lida por IA, campos editáveis)
  const [nfIni] = useState<DadosNf>(() => dadosIniciais(p));
  const [nf, setNf] = useState<DadosNf>(nfIni);
  const nfRuim = problemasNf(nf).length > 0;
  const [status, setStatus] = useState<StatusParada>(p.status === 'PENDENTE' ? 'FEITA' : p.status);
  const [qtd, setQtd] = useState(p.quantidadeFeita != null ? String(p.quantidadeFeita) : '');
  const [recebedor, setRecebedor] = useState(p.recebedor);
  const [ocorrencia, setOcorrencia] = useState(p.ocorrencia);
  const [busy, setBusy] = useState(false);
  // v1.63.0: horário de recebimento do CNPJ (fica gravado no Local e aparece nas próximas rotas)
  const [ini, setIni] = useState(p.janela?.recebeInicio ?? '');
  const [fim, setFim] = useState(p.janela?.recebeFim ?? '');
  const [dias, setDias] = useState<string[]>(p.janela?.recebeDias ? p.janela.recebeDias.split(',') : []);
  const [obsJ, setObsJ] = useState(p.janela?.recebeObs ?? '');
  const [cnpj, setCnpj] = useState('');
  const horaRuim = (h: string) => !!h && minutos(h) == null;
  const janela = { recebeInicio: ini.trim(), recebeFim: fim.trim(), recebeDias: normalizarDias(dias.join(',')), recebeObs: obsJ.trim() };
  const mudouJanela = JSON.stringify(janela) !== JSON.stringify({ recebeInicio: p.janela?.recebeInicio ?? '', recebeFim: p.janela?.recebeFim ?? '', recebeDias: p.janela?.recebeDias ?? '', recebeObs: p.janela?.recebeObs ?? '' });
  const cnpjDig = cnpj.replace(/\D/g, '');
  const cnpjRuim = !!cnpjDig && cnpjDig.length !== 14;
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
        <NotaFiscal rotaId={rotaId} p={p} d={nf} setD={setNf} />
        <details open={!temJanela(p.janela)}>
          <summary className="small">🕒 Horário de recebimento {p.localCnpj ? `do CNPJ ${p.localCnpj}` : 'deste local'}{temJanela(p.janela) ? ` · ${textoJanela(p.janela)}` : ' (opcional)'}</summary>
          <div className="stack" style={{ marginTop: 8 }}>
            {!p.localCnpj && <Field label="CNPJ do local (opcional)" hint={cnpjRuim ? 'Informe os 14 dígitos' : 'Com o CNPJ, o horário vale para todas as rotas que passam nesse cliente'}><input value={cnpj} onChange={(e) => setCnpj(e.target.value)} inputMode="numeric" maxLength={18} aria-invalid={cnpjRuim} /></Field>}
            <div className="row" style={{ gap: 8 }}>
              <Field label="Recebe a partir de" hint={horaRuim(ini) ? 'Use HH:MM' : undefined}><input type="time" value={ini} onChange={(e) => setIni(e.target.value)} /></Field>
              <Field label="Até" hint={horaRuim(fim) ? 'Use HH:MM' : undefined}><input type="time" value={fim} onChange={(e) => setFim(e.target.value)} /></Field>
            </div>
            <div className="row" style={{ gap: 4 }} aria-label="Dias que recebe">
              {DIAS_SEMANA.map((d) => <button key={d} type="button" aria-pressed={dias.includes(d)} className={`btn sm ${dias.includes(d) ? 'primary' : ''}`} onClick={() => setDias((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]))}>{NOME_DIA[d]}</button>)}
            </div>
            <Field label="Observação do recebimento"><input value={obsJ} onChange={(e) => setObsJ(e.target.value)} maxLength={200} placeholder="Ex.: só pela doca 2, almoço 12h–13h" /></Field>
          </div>
        </details>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Voltar</button>
          <button type="button" className="btn primary" disabled={busy || parcialRuim || faltaOcorrencia || cnpjRuim || nfRuim || horaRuim(ini) || horaRuim(fim)}
            onClick={async () => { setBusy(true); await onSalvar({ status, quantidadeFeita: q, recebedor: recebedor.trim(), ocorrencia: ocorrencia.trim(), ...(mudouJanela ? { janela } : {}), ...(cnpjDig ? { cnpj: cnpjDig } : {}), ...corpoNf(nf, nfIni) }); setBusy(false); }}>Salvar</button>
        </div>
      </div>
    </Modal>
  );
}

/** v1.63.0: abrir a parada no Waze ou no Google Maps (com coordenadas, vai direto ao ponto). */
function Navegar({ p }: { p: Parada }) {
  const waze = linkWaze(pontoParada(p)); // v1.63.1: endereço completo (ou o nome, quando ele é o endereço)
  const maps = linkGoogleMaps(pontoParada(p));
  if (!waze && !maps) return null;
  return (
    <div className="row" style={{ gap: 6 }}>
      {waze && <a className="btn sm" href={waze} target="_blank" rel="noreferrer">Waze</a>}
      {maps && <a className="btn sm" href={maps} target="_blank" rel="noreferrer">Google Maps</a>}
    </div>
  );
}

/** v1.63.0: rota completa no Google Maps com as paradas pendentes na ordem (sai da posição atual do celular). */
function RotaCompleta({ paradas }: { paradas: Parada[] }) {
  const l = linkRotaCompleta(paradas.map(pontoParada));
  if (!l) return null;
  return (
    <div className="row" style={{ gap: 8, alignItems: 'center' }}>
      <a className="btn sm primary" href={l.url} target="_blank" rel="noreferrer">🗺 Rota completa no Google Maps</a>
      {l.restantes > 0 && <span className="small muted">Mostra as {l.incluidas} próximas paradas; as outras {l.restantes} entram depois que estas forem feitas.</span>}
    </div>
  );
}

/** v1.63.0: posição do celular (se o motorista liberar); sem permissão ou sem GPS, null (ordena a partir da primeira parada). */
function posicaoAtual(): Promise<Coord | null> {
  return new Promise((ok) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return ok(null);
    navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), () => ok(null), { enableHighAccuracy: false, timeout: 8000, maximumAge: 120000 });
  });
}

/**
 * v1.63.1: editar uma parada pendente com a rota em andamento (gestor ou motorista) ou adicionar uma nova (gestor).
 * Ao salvar, o servidor refaz a localização no mapa, e os links do Waze/Maps e a previsão de chegada se atualizam.
 */
function FormParada({ titulo, p, gestor, onClose, onSalvar }: { titulo: string; p?: Parada; gestor: boolean; onClose: () => void; onSalvar: (corpo: object) => Promise<void> }) {
  const locais = useApi<Local[]>('/rotas/locais');
  // nome que é, na verdade, o endereço (parada sem endereço): já abre no campo Endereço
  const nomeEnd = !!p && !p.endereco.trim() && pareceEndereco(p.nome);
  const [f, setF] = useState({
    tipo: p?.tipo ?? 'ENTREGA' as Parada['tipo'], localId: p?.localId ?? '', nome: p ? (nomeEnd ? '' : p.nome) : '', endereco: p ? (nomeEnd ? p.nome : p.endereco) : '',
    cidade: p?.cidade ?? '', uf: p?.uf ?? '', cep: p?.cep ?? '', observacao: p?.observacao ?? '', cnpj: '',
  });
  const [busy, setBusy] = useState(false);
  const set = (x: Partial<typeof f>) => setF({ ...f, ...x });
  const local = (locais.data ?? []).find((l) => l.id === f.localId);
  const cnpjDig = f.cnpj.replace(/\D/g, '');
  const cnpjRuim = !!cnpjDig && cnpjDig.length !== 14;
  const cepDig = f.cep.replace(/\D/g, '');
  const cepRuim = !!cepDig && cepDig.length !== 8;
  const vazia = !f.localId && !f.nome.trim() && !f.endereco.trim();
  const trocarLocal = (id: string) => {
    const l = (locais.data ?? []).find((x) => x.id === id);
    set(l ? { localId: id, nome: l.nome, endereco: l.endereco, cidade: l.cidade, uf: l.uf, cep: l.cep } : { localId: '' });
  };
  const salvar = async () => {
    setBusy(true);
    const corpo = {
      tipo: f.tipo, localId: f.localId || null, nome: f.nome.trim(), endereco: f.endereco.trim(), cidade: f.cidade.trim(), uf: f.uf.trim().toUpperCase().slice(0, 2),
      cep: f.cep.trim(), observacao: f.observacao.trim(), ...(cnpjDig && !f.localId ? { cnpj: cnpjDig } : {}),
    };
    await onSalvar(corpo);
    setBusy(false);
  };
  return (
    <Modal title={titulo} onClose={onClose}>
      <div className="stack">
        <Field label="Tipo">
          <select value={f.tipo} onChange={(e) => set({ tipo: e.target.value as Parada['tipo'] })}>
            {Object.entries(NOME_TIPO_PARADA).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
          </select>
        </Field>
        <Field label="Local cadastrado (CNPJ)" hint="Opcional. Escolher um local preenche nome e endereço; você pode corrigir abaixo.">
          <select value={f.localId} onChange={(e) => trocarLocal(e.target.value)} aria-label="Local da parada">
            <option value="">Sem local cadastrado</option>
            {(locais.data ?? []).map((l) => <option key={l.id} value={l.id}>{l.nome}{l.cnpj ? ` · CNPJ ${l.cnpj}` : ''}{l.cidade ? ` · ${l.cidade}` : ''}</option>)}
          </select>
        </Field>
        {!f.localId && <Field label="CNPJ do local (opcional)" hint={cnpjRuim ? 'Informe os 14 dígitos' : 'Liga a parada ao local desse CNPJ (ou cria um), com o horário de recebimento dele'}>
          <input value={f.cnpj} onChange={(e) => set({ cnpj: e.target.value })} inputMode="numeric" maxLength={18} aria-invalid={cnpjRuim} /></Field>}
        <Field label="Nome do cliente"><input value={f.nome} onChange={(e) => set({ nome: e.target.value })} maxLength={120} placeholder="Ex.: Mercado Y" /></Field>
        <Field label="Endereço (rua e número)" hint={local && f.endereco !== local.endereco ? 'Diferente do cadastro do local: vale só para esta parada' : 'É o endereço usado no Waze, no Google Maps e na previsão de chegada'}>
          <input value={f.endereco} onChange={(e) => set({ endereco: e.target.value })} maxLength={200} placeholder="Ex.: Rua Itapetininga, 144" aria-label="Endereço da parada" />
        </Field>
        <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
          <div style={{ flex: '2 1 0', minWidth: 0 }}><Field label="Cidade"><input value={f.cidade} onChange={(e) => set({ cidade: e.target.value })} maxLength={80} /></Field></div>
          <div style={{ flex: '0 0 64px' }}><Field label="UF"><input value={f.uf} onChange={(e) => set({ uf: e.target.value.toUpperCase() })} maxLength={2} /></Field></div>
          <div style={{ flex: '1 1 0', minWidth: 0 }}><Field label="CEP" hint={cepRuim ? '8 números' : undefined}><input value={f.cep} onChange={(e) => set({ cep: e.target.value })} inputMode="numeric" maxLength={9} aria-invalid={cepRuim} /></Field></div>
        </div>
        <Field label="Observação"><textarea value={f.observacao} onChange={(e) => set({ observacao: e.target.value })} rows={2} maxLength={500} placeholder="Ex.: entrar pela doca 2" /></Field>
        {!gestor && <div className="small muted">A alteração fica registrada com o seu nome no histórico da rota.</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Voltar</button>
          <button type="button" className="btn primary" disabled={busy || vazia || cnpjRuim || cepRuim} onClick={salvar}>Salvar</button>
        </div>
      </div>
    </Modal>
  );
}

/**
 * v1.66.0: frete e custos da rota (em andamento) ou edição da rota concluída pelo gestor:
 * frete, custos, contratante, observação e os dados de cada parada. A alteração fica no histórico (auditoria).
 */
type LinhaEd = { id: string; seq: number; tipo: Parada['tipo']; nome: string; endereco: string; cidade: string; uf: string; cep: string; observacao: string; quantidade: string; quantidadeFeita: string; unidade: string; notaFiscal: string; recebedor: string; ocorrencia: string };
function EditarValores({ r, concluida, onClose, onSalvar }: { r: Rota; concluida?: boolean; onClose: () => void; onSalvar: (corpo: object) => Promise<void> }) {
  const [f, setF] = useState({ frete: r.freteCents ? fromCents(r.freteCents) : '', ...custosIniciais(r), contratante: r.contratante, observacao: r.observacao });
  const ini = (p: Parada): LinhaEd => ({ id: p.id, seq: p.seq, tipo: p.tipo, nome: p.nome, endereco: p.endereco, cidade: p.cidade ?? '', uf: p.uf ?? '', cep: p.cep ?? '', observacao: p.observacao ?? '',
    quantidade: p.quantidade != null ? String(p.quantidade) : '', quantidadeFeita: p.quantidadeFeita != null ? String(p.quantidadeFeita) : '', unidade: p.unidade, notaFiscal: p.notaFiscal, recebedor: p.recebedor, ocorrencia: p.ocorrencia });
  const [orig] = useState<LinhaEd[]>(() => r.paradas.map(ini));
  const [ps, setPs] = useState<LinhaEd[]>(orig);
  const [busy, setBusy] = useState(false);
  const set = (x: Partial<typeof f>) => setF({ ...f, ...x });
  const mudar = (i: number, x: Partial<LinhaEd>) => setPs(ps.map((p, j) => (j === i ? { ...p, ...x } : p)));
  const semNome = ps.some((p) => !p.nome.trim() && !p.endereco.trim());
  const salvar = async () => {
    setBusy(true);
    const corpo: Record<string, unknown> = { freteCents: toCents(f.frete), ...corpoCustos(f) };
    if (concluida) {
      corpo.contratante = f.contratante.trim(); corpo.observacao = f.observacao.trim();
      corpo.paradas = ps.filter((p, i) => JSON.stringify(p) !== JSON.stringify(orig[i])).map((p) => ({
        id: p.id, nome: p.nome.trim(), endereco: p.endereco.trim(), cidade: p.cidade.trim(), uf: p.uf.trim().toUpperCase().slice(0, 2), cep: p.cep.trim(), observacao: p.observacao.trim(),
        quantidade: intOuNull(p.quantidade), quantidadeFeita: intOuNull(p.quantidadeFeita), unidade: p.unidade.trim(), notaFiscal: p.notaFiscal.trim(), recebedor: p.recebedor.trim(), ocorrencia: p.ocorrencia.trim(),
      }));
    }
    await onSalvar(corpo);
    setBusy(false);
  };
  return (
    <Modal title={concluida ? `Editar rota ${r.numero} (concluída)` : `Frete e custos · rota ${r.numero}`} onClose={onClose}>
      <div className="stack">
        {concluida && <div className="alert warn small">A rota já foi concluída. As alterações ficam registradas no histórico com o seu nome.</div>}
        <Field label="Frete (R$)"><input value={f.frete} onChange={(e) => set({ frete: e.target.value })} inputMode="decimal" placeholder="0,00" aria-label="Frete" /></Field>
        <CamposCustos f={f} set={set} />
        {concluida && <>
          <Field label="Contratante"><input value={f.contratante} onChange={(e) => set({ contratante: e.target.value })} maxLength={120} /></Field>
          <Field label="Observação"><textarea value={f.observacao} onChange={(e) => set({ observacao: e.target.value })} rows={2} maxLength={1000} /></Field>
          {ps.map((p, i) => (
            <details key={p.id} className="card" style={{ padding: 10 }}>
              <summary className="small"><strong>{p.seq}. {NOME_TIPO_PARADA[p.tipo]} · {p.nome || p.endereco || 'Sem nome'}</strong></summary>
              <div className="stack" style={{ marginTop: 8, gap: 8 }}>
                <Field label="Nome do cliente"><input value={p.nome} onChange={(e) => mudar(i, { nome: e.target.value })} maxLength={120} /></Field>
                <Field label="Endereço"><input value={p.endereco} onChange={(e) => mudar(i, { endereco: e.target.value })} maxLength={200} /></Field>
                <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                  <div style={{ flex: '2 1 0', minWidth: 0 }}><Field label="Cidade"><input value={p.cidade} onChange={(e) => mudar(i, { cidade: e.target.value })} maxLength={80} /></Field></div>
                  <div style={{ flex: '0 0 64px' }}><Field label="UF"><input value={p.uf} onChange={(e) => mudar(i, { uf: e.target.value.toUpperCase() })} maxLength={2} /></Field></div>
                  <div style={{ flex: '1 1 0', minWidth: 0 }}><Field label="CEP"><input value={p.cep} onChange={(e) => mudar(i, { cep: e.target.value })} inputMode="numeric" maxLength={9} /></Field></div>
                </div>
                <div className="grid g2" style={{ gap: 8 }}>
                  <Field label="Qtd. prevista"><input value={p.quantidade} onChange={(e) => mudar(i, { quantidade: e.target.value })} inputMode="numeric" /></Field>
                  <Field label="Qtd. feita"><input value={p.quantidadeFeita} onChange={(e) => mudar(i, { quantidadeFeita: e.target.value })} inputMode="numeric" /></Field>
                  <Field label="Unidade"><input value={p.unidade} onChange={(e) => mudar(i, { unidade: e.target.value })} maxLength={20} /></Field>
                  <Field label="Nota fiscal"><input value={p.notaFiscal} onChange={(e) => mudar(i, { notaFiscal: e.target.value })} maxLength={60} /></Field>
                </div>
                <Field label="Quem recebeu / entregou"><input value={p.recebedor} onChange={(e) => mudar(i, { recebedor: e.target.value })} maxLength={120} /></Field>
                <Field label="Ocorrência"><textarea value={p.ocorrencia} onChange={(e) => mudar(i, { ocorrencia: e.target.value })} rows={2} maxLength={500} /></Field>
                <Field label="Observação"><textarea value={p.observacao} onChange={(e) => mudar(i, { observacao: e.target.value })} rows={2} maxLength={500} /></Field>
              </div>
            </details>
          ))}
          {semNome && <div className="small" style={{ color: 'var(--danger)' }}>Toda parada precisa de nome ou endereço.</div>}
        </>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Voltar</button>
          <button type="button" className="btn primary" disabled={busy || semNome} onClick={salvar}>Salvar</button>
        </div>
      </div>
    </Modal>
  );
}
