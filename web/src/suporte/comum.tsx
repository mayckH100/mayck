// v1.65.0 — Suporte: tipos e peças comuns da tela do cliente e do Painel Master.
import { useState } from 'react';
import { fmtDate } from '../ui';

export interface ChamadoResumo {
  id: string; protocolo: number; protocoloLabel: string; orgId: string; empresa: string | null; abertoEm: string;
  solicitanteNome: string; motivo: string; motivoResumo: string; status: 'ABERTO' | 'EM_ATENDIMENTO' | 'CONCLUIDO'; statusLabel: string;
  concluidoEm: string | null; slaMinutos: number | null; slaLabel: string | null; aguardandoSuporte: boolean;
}
export interface MensagemChamado { id: string; autor: 'CLIENTE' | 'SUPORTE'; autorNome: string; texto: string; relatorio: boolean; createdAt: string }
export interface ResultadoVia { ok: boolean; at: string; erro?: string; tentativas: number; detalhe?: string }
export interface ChamadoDetalhe extends ChamadoResumo {
  solicitanteWhatsapp: string; solicitanteEmail: string; relatorio: string | null; mensagens: MensagemChamado[];
  primeiraRespostaEm?: string | null; descricaoIncidente?: string; diagnostico?: string; acoesCorretivas?: string[];
  envios?: Record<'chat' | 'whatsapp' | 'email', ResultadoVia | null>;
}

const COR: Record<string, string> = { ABERTO: 'amber', EM_ATENDIMENTO: 'blue', CONCLUIDO: 'green' };
export const StatusChamado = ({ c }: { c: Pick<ChamadoResumo, 'status' | 'statusLabel'> }) => <span className={`badge ${COR[c.status] ?? ''}`}>{c.statusLabel}</span>;

export function RelatorioTexto({ texto }: { texto: string }) {
  return <pre className="card" style={{ whiteSpace: 'pre-wrap', fontFamily: 'Consolas, Menlo, monospace', fontSize: 13, margin: 0, overflowX: 'auto' }}>{texto}</pre>;
}

/** Chat do chamado. `lado` = quem está olhando (as mensagens dele ficam à direita). */
export function ChatChamado({ c, lado, onEnviar, busy }: { c: ChamadoDetalhe; lado: 'CLIENTE' | 'SUPORTE'; onEnviar?: (texto: string) => Promise<boolean>; busy?: boolean }) {
  const [texto, setTexto] = useState('');
  return (
    <div className="card stack">
      <h2 style={{ margin: 0 }}>Conversa</h2>
      <div className="stack" style={{ gap: 8, maxHeight: 420, overflowY: 'auto' }}>
        <Bolha minha={lado === 'CLIENTE'} nome={c.solicitanteNome} quando={c.abertoEm} texto={`Motivo da abertura:\n${c.motivo}`} />
        {c.mensagens.map((m) => (
          <Bolha key={m.id} minha={m.autor === lado} nome={m.autor === 'SUPORTE' ? 'Suporte MCK' : m.autorNome || 'Cliente'} quando={m.createdAt} texto={m.texto} mono={m.relatorio} />
        ))}
      </div>
      {onEnviar && c.status !== 'CONCLUIDO' && (
        <form className="stack" style={{ gap: 6 }} onSubmit={async (e) => { e.preventDefault(); if (texto.trim() && await onEnviar(texto.trim())) setTexto(''); }}>
          <textarea rows={3} value={texto} maxLength={4000} onChange={(e) => setTexto(e.target.value)} placeholder="Escreva sua mensagem…" aria-label="Mensagem" />
          <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn primary" disabled={busy || !texto.trim()}>Enviar</button></div>
        </form>
      )}
    </div>
  );
}

function Bolha({ minha, nome, quando, texto, mono }: { minha: boolean; nome: string; quando: string; texto: string; mono?: boolean }) {
  return (
    <div style={{ alignSelf: minha ? 'flex-end' : 'flex-start', maxWidth: '88%', background: minha ? 'var(--info-soft, #eef4ff)' : '#f4f4f5', borderRadius: 10, padding: '8px 12px' }}>
      <div className="small muted">{nome} · {fmtDate(quando)}</div>
      <div style={{ whiteSpace: 'pre-wrap', ...(mono ? { fontFamily: 'Consolas, Menlo, monospace', fontSize: 13 } : {}) }}>{texto}</div>
    </div>
  );
}
