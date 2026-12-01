/**
 * v1.62.0 — MCK ROTAS como produto próprio: aviso do MCK ROTAS (substitui o ErpGate nas telas de rotas).
 * Sem assinatura ativa ou em teste, as telas continuam abertas para consulta e exportação; só cadastrar e alterar
 * fica bloqueado (o servidor responde 402 com code ROTAS_ASSINATURA). A regra de verdade está no servidor.
 */
import type { ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../auth';
import { useApi } from '../ui';
import { fmtBRL, fmtDay } from '../billing';

export interface RotasAcesso {
  liberado: boolean; motivo: 'SUPERADMIN' | 'MCK' | 'ASSINATURA' | 'PLANO' | null;
  status: 'TRIAL' | 'ATIVA' | 'VENCIDA' | 'BLOQUEADA' | 'SEM_ASSINATURA'; validUntil: string | null; cycle: string | null; plano: string | null;
  nome: string; precoVeiculoCents: number; veiculos: number; valorMesCents: number; podeTestar: boolean; trialDays: number; aviso: string | null;
  gestor?: boolean; configurado?: boolean;
}

export const EXPORTACOES = [
  { tipo: 'rotas', label: 'Rotas' },
  { tipo: 'veiculos', label: 'Veículos' },
  { tipo: 'motoristas', label: 'Motoristas' },
  { tipo: 'locais', label: 'Locais' },
];

/** Aviso no topo das telas do MCK ROTAS: sem assinatura (bloqueia só a escrita) ou teste perto do fim. */
export function AvisoRotas({ a }: { a: RotasAcesso }) {
  const { can } = useAuth();
  const gestor = can('OWNER', 'ADMIN');
  if (a.liberado) {
    if (a.motivo !== 'ASSINATURA' || a.status !== 'TRIAL' || !a.validUntil) return null;
    const dias = Math.ceil((Date.parse(a.validUntil) - Date.now()) / 86_400_000);
    if (dias > 3) return null;
    return (
      <div className="alert warn row between" data-testid="rotas-teste-acabando" style={{ marginBottom: 12 }}>
        <span>O teste grátis do <strong>{a.nome}</strong> termina em {fmtDay(a.validUntil)}. Assine para não parar de cadastrar rotas.</span>
        {gestor && <NavLink className="btn sm primary" to="/rotas/assinatura" style={{ color: '#fff', textDecoration: 'none' }}>Assinar</NavLink>}
      </div>
    );
  }
  return (
    <div className="card stack" data-testid="rotas-sem-assinatura" style={{ marginBottom: 12, borderColor: 'var(--brand-2)' }}>
      <strong>{a.status === 'SEM_ASSINATURA' ? `Comece a usar o ${a.nome}` : `Assinatura do ${a.nome} ${a.status === 'BLOQUEADA' ? 'bloqueada' : 'vencida'}`}</strong>
      <span>{a.aviso}</span>
      <span className="small muted">{fmtBRL(a.precoVeiculoCents)} por veículo ativo por mês{a.veiculos > 0 ? ` · hoje: ${a.veiculos} veículo${a.veiculos === 1 ? '' : 's'} = ${fmtBRL(a.valorMesCents)} por mês` : ''}.</span>
      {gestor ? (
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <NavLink className="btn primary" to="/rotas/assinatura" data-sub-exempt style={{ color: '#fff', textDecoration: 'none' }}>{a.podeTestar ? `Começar ${a.trialDays} dias grátis` : `Assinar o ${a.nome}`}</NavLink>
          {EXPORTACOES.map((e) => <a key={e.tipo} className="btn sm" href={`/api/rotas/exportar/${e.tipo}`} download data-sub-exempt>Baixar {e.label.toLowerCase()} (CSV)</a>)}
        </div>
      ) : <span className="small">Fale com o proprietário ou o administrador da empresa.</span>}
    </div>
  );
}

export default function RotasGate({ children }: { children: ReactNode }) {
  const loc = useLocation();
  const acesso = useApi<RotasAcesso>('/rotas/acesso', [loc.pathname]);
  // A tela de assinatura mostra a situação completa; falha ao consultar: segue (o servidor barra o que precisar).
  const mostrar = acesso.data && loc.pathname !== '/rotas/assinatura';
  return <>{mostrar && <AvisoRotas a={acesso.data!} />}{children}</>;
}
