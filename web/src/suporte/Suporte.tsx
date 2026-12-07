// v1.65.0 — Suporte (cliente): abrir chamado, lista dos chamados da empresa e chat com o suporte da MCK.
import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { post } from '../api';
import { Async, Empty, Field, Modal, fmtDate, useAction, useApi } from '../ui';
import { ChatChamado, RelatorioTexto, StatusChamado, type ChamadoDetalhe, type ChamadoResumo } from './comum';

export default function Suporte() {
  const { id } = useParams();
  return id ? <Detalhe id={id} /> : <Lista />;
}

function Lista() {
  const state = useApi<{ items: ChamadoResumo[] }>('/suporte/chamados');
  const [abrir, setAbrir] = useState(false);
  const nav = useNavigate();
  return (
    <>
      <div className="page-head">
        <div><h1>Suporte</h1><p className="muted">Abra um chamado com a equipe da MCK DESENVOLVIMENTO e acompanhe o atendimento por aqui.</p></div>
        <button className="btn primary" onClick={() => setAbrir(true)}>Abrir chamado</button>
      </div>
      <Async state={state}>{(d) => d.items.length === 0 ? (
        <div className="card"><Empty title="Nenhum chamado ainda">Precisa de ajuda? Clique em "Abrir chamado" e conte o que aconteceu.</Empty></div>
      ) : (
        <div className="card table-wrap">
          <table>
            <thead><tr><th>Protocolo</th><th>Data</th><th>Solicitante</th><th>Motivo</th><th>Status</th></tr></thead>
            <tbody>{d.items.map((c) => (
              <tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => nav(`/suporte/${c.id}`)}>
                <td className="mono"><Link to={`/suporte/${c.id}`}>{c.protocoloLabel}</Link></td>
                <td className="small">{fmtDate(c.abertoEm)}</td>
                <td>{c.solicitanteNome}</td>
                <td className="small">{c.motivoResumo}</td>
                <td><StatusChamado c={c} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}</Async>
      {abrir && <AbrirModal onClose={() => setAbrir(false)} onCriado={(c) => { setAbrir(false); nav(`/suporte/${c.id}`); }} />}
    </>
  );
}

function AbrirModal({ onClose, onCriado }: { onClose: () => void; onCriado: (c: ChamadoResumo) => void }) {
  const padrao = useApi<{ solicitanteNome: string; solicitanteWhatsapp: string; solicitanteEmail: string }>('/suporte/padrao');
  const [f, setF] = useState<{ solicitanteNome: string; solicitanteWhatsapp: string; solicitanteEmail: string; motivo: string } | null>(null);
  const { busy, run } = useAction();
  const v = f ?? (padrao.data ? { ...padrao.data, motivo: '' } : null);
  const set = (k: string, val: string) => setF({ ...(v ?? { solicitanteNome: '', solicitanteWhatsapp: '', solicitanteEmail: '', motivo: '' }), [k]: val });
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (!v) return;
    const c = await run(() => post<ChamadoResumo>('/suporte/chamados', v), 'Chamado aberto');
    if (c) onCriado(c);
  };
  return (
    <Modal title="Abrir chamado" onClose={onClose}>
      {!v ? <p className="muted">Carregando…</p> : (
        <form className="stack" onSubmit={enviar}>
          <Field label="Solicitante"><input required maxLength={120} value={v.solicitanteNome} onChange={(e) => set('solicitanteNome', e.target.value)} /></Field>
          <Field label="WhatsApp do solicitante" hint="Recebe o relatório do atendimento quando o chamado for concluído."><input inputMode="tel" maxLength={30} value={v.solicitanteWhatsapp} onChange={(e) => set('solicitanteWhatsapp', e.target.value)} placeholder="(11) 90000-0000" /></Field>
          <Field label="E-mail do solicitante" hint="Recebe as respostas do suporte e o relatório."><input type="email" maxLength={200} value={v.solicitanteEmail} onChange={(e) => set('solicitanteEmail', e.target.value)} /></Field>
          <Field label="Motivo da abertura"><textarea required rows={5} maxLength={4000} value={v.motivo} onChange={(e) => set('motivo', e.target.value)} placeholder="Conte o que aconteceu, onde e quando." /></Field>
          <p className="small muted" style={{ margin: 0 }}>A data e o horário da abertura são registrados automaticamente (horário de Brasília).</p>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
            <button className="btn primary" disabled={busy || !v.motivo.trim() || !v.solicitanteNome.trim()}>Abrir chamado</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function Detalhe({ id }: { id: string }) {
  const state = useApi<ChamadoDetalhe>(`/suporte/chamados/${id}`);
  const { busy, run } = useAction();
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}><Link to="/suporte">← Voltar para os chamados</Link></div>
      <Async state={state}>{(c) => (
        <div className="stack">
          <div className="page-head">
            <div><h1>Chamado {c.protocoloLabel}</h1><p className="muted">Aberto em {fmtDate(c.abertoEm)} por {c.solicitanteNome}</p></div>
            <div className="row" style={{ gap: 8 }}><StatusChamado c={c} /><button className="btn sm" onClick={() => state.reload()}>Atualizar</button></div>
          </div>
          {c.status === 'CONCLUIDO' && c.relatorio && (
            <div className="stack"><h2 style={{ margin: 0 }}>Relatório do atendimento</h2><RelatorioTexto texto={c.relatorio} /></div>
          )}
          <ChatChamado c={c} lado="CLIENTE" busy={busy} onEnviar={async (texto) => {
            const r = await run(() => post<ChamadoDetalhe>(`/suporte/chamados/${c.id}/mensagens`, { texto }));
            if (r) { state.setData(r); return true; }
            return false;
          }} />
          {c.status === 'CONCLUIDO' && <p className="small muted">Este chamado foi concluído. Se precisar de mais ajuda, abra um novo chamado.</p>}
        </div>
      )}</Async>
    </>
  );
}

