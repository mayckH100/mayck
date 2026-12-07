// v1.65.0 — Painel Master › Chamados: todos os chamados de suporte, chat, relatório e envio por 3 vias.
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { post, put } from '../api';
import { Async, Empty, Field, fmtDate, useAction, useApi } from '../ui';
import { ChatChamado, RelatorioTexto, StatusChamado, type ChamadoDetalhe, type ChamadoResumo, type ResultadoVia } from './comum';

interface Contadores { abertos: number; emAtendimento: number; concluidos: number }
const VIA_LABEL = { chat: 'Chat do app', whatsapp: 'WhatsApp', email: 'E-mail' } as const;
type Via = keyof typeof VIA_LABEL;

export default function MasterChamados() {
  const [sp, setSp] = useSearchParams();
  const id = sp.get('chamado');
  const abrir = (cid: string | null) => { const n = new URLSearchParams(sp); if (cid) n.set('chamado', cid); else n.delete('chamado'); setSp(n); };
  return id ? <DetalheMaster id={id} voltar={() => abrir(null)} /> : <ListaMaster abrir={abrir} />;
}

function ListaMaster({ abrir }: { abrir: (id: string) => void }) {
  const [status, setStatus] = useState('');
  const [orgId, setOrgId] = useState('');
  const q = new URLSearchParams({ ...(status ? { status } : {}), ...(orgId ? { orgId } : {}) }).toString();
  const state = useApi<{ contadores: Contadores; empresas: { id: string; name: string }[]; items: ChamadoResumo[] }>(`/master/suporte/chamados${q ? `?${q}` : ''}`);
  return (
    <div className="stack">
      <Async state={state}>{(d) => (
        <>
          <div className="grid g4">
            <div className="card stat"><div className="l">Abertos</div><div className="v">{d.contadores.abertos}</div>{d.contadores.abertos > 0 && <div className="small"><span className="badge amber">aguardando o suporte</span></div>}</div>
            <div className="card stat"><div className="l">Em atendimento</div><div className="v">{d.contadores.emAtendimento}</div></div>
            <div className="card stat"><div className="l">Concluídos</div><div className="v">{d.contadores.concluidos}</div></div>
            <div className="card stat"><div className="l">Esperando resposta</div><div className="v">{d.items.filter((c) => c.aguardandoSuporte).length}</div><div className="small muted">na lista filtrada</div></div>
          </div>
          <div className="card stack">
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
                <option value="">Todos os status</option><option value="ABERTO">Aberto</option><option value="EM_ATENDIMENTO">Em atendimento</option><option value="CONCLUIDO">Concluído</option>
              </select>
              <select value={orgId} onChange={(e) => setOrgId(e.target.value)} aria-label="Empresa">
                <option value="">Todas as empresas</option>{d.empresas.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
              <button className="btn sm" onClick={() => state.reload()}>Atualizar</button>
            </div>
            {d.items.length === 0 ? <Empty title="Nenhum chamado">Os chamados abertos pelos clientes (menu Suporte) aparecem aqui.</Empty> : (
              <div className="table-wrap"><table>
                <thead><tr><th>Protocolo</th><th>Data</th><th>Empresa</th><th>Solicitante</th><th>Motivo</th><th>Status</th><th>SLA</th></tr></thead>
                <tbody>{d.items.map((c) => (
                  <tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => abrir(c.id)}>
                    <td className="mono">{c.protocoloLabel}{c.aguardandoSuporte && <div><span className="badge red">responder</span></div>}</td>
                    <td className="small">{fmtDate(c.abertoEm)}</td>
                    <td>{c.empresa}</td><td>{c.solicitanteNome}</td><td className="small">{c.motivoResumo}</td>
                    <td><StatusChamado c={c} /></td><td className="small">{c.slaLabel ?? '—'}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            )}
          </div>
        </>
      )}</Async>
      <ConfigSuporte />
    </div>
  );
}

function DetalheMaster({ id, voltar }: { id: string; voltar: () => void }) {
  const state = useApi<ChamadoDetalhe>(`/master/suporte/chamados/${id}`);
  const { busy, run } = useAction();
  const c = state.data;
  return (
    <div className="stack">
      <div><button className="btn ghost sm" onClick={voltar}>← Voltar para os chamados</button></div>
      <Async state={state}>{() => c && (
        <>
          <div className="card stack">
            <div className="row between" style={{ flexWrap: 'wrap', gap: 8 }}>
              <h2 style={{ margin: 0 }}>Chamado {c.protocoloLabel} · {c.empresa}</h2>
              <StatusChamado c={c} />
            </div>
            <div className="grid g2 small">
              <div><strong>Solicitante:</strong> {c.solicitanteNome}</div>
              <div><strong>Abertura:</strong> {fmtDate(c.abertoEm)}</div>
              <div><strong>WhatsApp:</strong> {c.solicitanteWhatsapp || '—'}</div>
              <div><strong>E-mail:</strong> {c.solicitanteEmail || '—'}</div>
              {c.primeiraRespostaEm && <div><strong>1ª resposta:</strong> {fmtDate(c.primeiraRespostaEm)}</div>}
              {c.concluidoEm && <div><strong>Finalização:</strong> {fmtDate(c.concluidoEm)} · SLA {c.slaLabel}</div>}
            </div>
          </div>
          <ChatChamado c={c} lado="SUPORTE" busy={busy} onEnviar={async (texto) => {
            const r = await run(() => post<ChamadoDetalhe & { emailResposta: ResultadoVia }>(`/master/suporte/chamados/${c.id}/mensagens`, { texto }));
            if (!r) return false;
            state.setData(r);
            return true;
          }} />
          {c.status === 'CONCLUIDO' ? <Envios c={c} onData={(d) => state.setData(d)} /> : <FormRelatorio c={c} onData={(d) => state.setData(d)} />}
        </>
      )}</Async>
    </div>
  );
}

function FormRelatorio({ c, onData }: { c: ChamadoDetalhe; onData: (d: ChamadoDetalhe) => void }) {
  const [descricao, setDescricao] = useState(c.descricaoIncidente || c.motivo);
  const [diagnostico, setDiagnostico] = useState(c.diagnostico ?? '');
  const [acoes, setAcoes] = useState<string[]>(c.acoesCorretivas?.length ? c.acoesCorretivas : ['']);
  const { busy, run } = useAction();
  const corpo = () => ({ descricaoIncidente: descricao, diagnostico, acoesCorretivas: acoes.map((a) => a.trim()).filter(Boolean) });
  return (
    <div className="card stack">
      <h2 style={{ margin: 0 }}>Relatório de atendimento</h2>
      <Field label="Descrição do incidente"><textarea rows={3} maxLength={4000} value={descricao} onChange={(e) => setDescricao(e.target.value)} /></Field>
      <Field label="Diagnóstico / Causa raiz"><textarea rows={3} maxLength={4000} value={diagnostico} onChange={(e) => setDiagnostico(e.target.value)} /></Field>
      <Field label="Ações corretivas" hint="Uma ação por linha; a numeração é automática.">
        <div className="stack" style={{ gap: 6 }}>
          {acoes.map((a, i) => (
            <div key={i} className="row" style={{ gap: 6 }}>
              <span className="mono small" style={{ minWidth: 22 }}>{i + 1}.</span>
              <input style={{ flex: 1 }} maxLength={1000} value={a} onChange={(e) => setAcoes(acoes.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Ação ${i + 1}`} />
              {acoes.length > 1 && <button type="button" className="btn ghost sm" onClick={() => setAcoes(acoes.filter((_, j) => j !== i))} aria-label="Remover ação">✕</button>}
            </div>
          ))}
          <div><button type="button" className="btn sm" onClick={() => setAcoes([...acoes, ''])}>+ Adicionar ação</button></div>
        </div>
      </Field>
      <div className="row" style={{ justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn" disabled={busy} onClick={async () => { const r = await run(() => put<ChamadoDetalhe>(`/master/suporte/chamados/${c.id}/relatorio`, corpo()), 'Rascunho salvo'); if (r) onData(r); }}>Salvar rascunho</button>
        <button className="btn primary" disabled={busy || !diagnostico.trim() || !acoes.some((a) => a.trim())} onClick={async () => {
          if (!confirm('Concluir o chamado e enviar o relatório por chat, WhatsApp e e-mail?')) return;
          const r = await run(() => post<ChamadoDetalhe>(`/master/suporte/chamados/${c.id}/concluir`, corpo()), 'Chamado concluído');
          if (r) onData(r);
        }}>Concluir e enviar relatório</button>
      </div>
    </div>
  );
}

function Envios({ c, onData }: { c: ChamadoDetalhe; onData: (d: ChamadoDetalhe) => void }) {
  const { busy, run } = useAction();
  return (
    <div className="stack">
      <div className="card stack">
        <h2 style={{ margin: 0 }}>Envio do relatório</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>Via</th><th>Situação</th><th>Quando</th><th>Tentativas</th><th></th></tr></thead>
          <tbody>{(Object.keys(VIA_LABEL) as Via[]).map((v) => {
            const r = c.envios?.[v];
            return (
              <tr key={v}>
                <td>{VIA_LABEL[v]}</td>
                <td>{!r ? <span className="badge">não enviado</span> : r.ok ? <span className="badge green">enviado{r.detalhe ? ` · ${r.detalhe}` : ''}</span> : <><span className="badge red">falhou</span><div className="small muted">{r.erro}</div></>}</td>
                <td className="small">{r ? fmtDate(r.at) : '—'}</td>
                <td className="small">{r?.tentativas ?? 0}</td>
                <td><button className="btn sm" disabled={busy} onClick={async () => {
                  const d = await run(() => post<ChamadoDetalhe & { resultado: ResultadoVia }>(`/master/suporte/chamados/${c.id}/reenviar`, { via: v }));
                  if (d) onData(d);
                }}>Reenviar</button></td>
              </tr>
            );
          })}</tbody>
        </table></div>
      </div>
      {c.relatorio && <RelatorioTexto texto={c.relatorio} />}
    </div>
  );
}

interface Config { channelId: string | null; emailsExtras: string[]; maxEmailsExtras: number; canais: { id: string; name: string; empresa: string; final: string | null; conectado: boolean; status: string }[] }
function ConfigSuporte() {
  const state = useApi<Config>('/master/suporte/config');
  const [canal, setCanal] = useState('');
  const [emails, setEmails] = useState('');
  const { busy, run } = useAction();
  useEffect(() => {
    if (state.data) { setCanal(state.data.channelId ?? ''); setEmails(state.data.emailsExtras.join('\n')); }
  }, [state.data]);
  return (
    <Async state={state}>{(d) => (
      <div className="card stack">
        <div><h2 style={{ margin: 0 }}>Configuração do Suporte</h2><p className="small muted" style={{ margin: 0 }}>O relatório final sai por WhatsApp (envio individual) pelo canal abaixo. Respostas comuns do chat vão só por e-mail.</p></div>
        <Field label="Canal de WhatsApp do suporte" hint="Um WhatsApp conectado por QR code, de qualquer empresa. Não cria contato nem aciona a IA nessa conta.">
          <select value={canal} onChange={(e) => setCanal(e.target.value)}>
            <option value="">Nenhum (não envia por WhatsApp)</option>
            {d.canais.map((ch) => <option key={ch.id} value={ch.id}>{ch.empresa} · {ch.name}{ch.final ? ` · ${ch.final}` : ''}{ch.conectado ? '' : ' (desconectado)'}</option>)}
          </select>
        </Field>
        <Field label="E-mails extras para aviso de chamado novo" hint={`Um por linha, até ${d.maxEmailsExtras}. O aviso vai para os administradores da plataforma e para estes e-mails.`}>
          <textarea rows={3} value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="suporte@exemplo.com.br" />
        </Field>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn primary" disabled={busy} onClick={async () => {
            const lista = emails.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean);
            const r = await run(() => put('/master/suporte/config', { channelId: canal || null, emailsExtras: lista }), 'Configuração salva');
            if (r) state.reload();
          }}>Salvar</button>
        </div>
      </div>
    )}</Async>
  );
}
