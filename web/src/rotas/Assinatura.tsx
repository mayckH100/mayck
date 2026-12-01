/**
 * v1.62.0 — Assinatura do MCK ROTAS (produto próprio): situação, veículos ativos × preço por veículo = valor do mês,
 * começar o teste grátis (uma vez) e pagar o mês pelo Mercado Pago. O valor é sempre calculado no servidor.
 */
import { useEffect, useRef } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { post } from '../api';
import { useAuth } from '../auth';
import { useApi, Async, useAction } from '../ui';
import { Cabecalho } from '../erp/pagina';
import { SubBadge, fmtBRL, fmtDay } from '../billing';
import { EXPORTACOES, type RotasAcesso } from './RotasGate';

const MOTIVO: Record<string, string> = {
  SUPERADMIN: 'Acesso de administrador da plataforma.',
  MCK: 'Empresa da MCK: acesso liberado.',
  PLANO: 'Liberado pelo seu plano.',
};

export default function AssinaturaRotas() {
  const { can } = useAuth();
  const gestor = can('OWNER', 'ADMIN');
  const state = useApi<RotasAcesso>(gestor ? '/rotas/acesso' : null);
  const { busy, run } = useAction();
  const [sp, setSp] = useSearchParams();
  const conferido = useRef(false);

  // Volta do Mercado Pago (?payment_id=…): confere o pagamento no servidor e atualiza a situação.
  useEffect(() => {
    const id = sp.get('payment_id') || sp.get('collection_id');
    if (!gestor || !id || conferido.current) return;
    conferido.current = true;
    (async () => {
      await run(() => post('/billing/confirm', { paymentId: id }), sp.get('billing') === 'success' ? 'Pagamento conferido' : undefined).catch(() => undefined);
      setSp(new URLSearchParams(), { replace: true });
      state.reload();
    })();
  }, [sp, gestor]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!gestor) return <Navigate to="/rotas/minhas" replace />;
  const testar = async () => { if (await run(() => post('/rotas/assinatura/teste', {}), 'Teste grátis começou')) state.reload(); };
  const pagar = async () => {
    const r = await run(() => post<{ init_point: string }>('/billing/rotas/checkout', {}));
    if (r?.init_point) window.location.href = r.init_point;
  };
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <Cabecalho titulo="Assinatura do MCK ROTAS" ajuda="O MCK ROTAS é cobrado por veículo ativo no mês. Veículos em manutenção ou inativos não entram na conta." />
      <Async state={state}>{(a) => (
        <>
          <div className="card stack" data-testid="rotas-assinatura">
            <div className="row between">
              <h2 style={{ margin: 0 }}>{a.nome}</h2>
              {a.status === 'SEM_ASSINATURA' ? <span className="badge">Sem assinatura</span> : <SubBadge status={a.status} />}
            </div>
            {a.validUntil && <div className="small">{a.status === 'TRIAL' ? 'Teste grátis até' : a.status === 'ATIVA' ? 'Pago até' : 'Venceu em'} <strong>{fmtDay(a.validUntil)}</strong></div>}
            {a.liberado && a.motivo && a.motivo !== 'ASSINATURA' && <div className="alert info small">{a.motivo === 'PLANO' && a.plano ? `Liberado pelo plano ${a.plano}.` : MOTIVO[a.motivo]}</div>}
            {!a.liberado && a.aviso && <div className="alert warn">{a.aviso}</div>}
            <div className="grid g3" style={{ gap: 8 }}>
              <div className="stat"><div className="l">Preço por veículo</div><div className="v">{fmtBRL(a.precoVeiculoCents)}</div></div>
              <div className="stat"><div className="l">Veículos ativos</div><div className="v">{a.veiculos}</div></div>
              <div className="stat"><div className="l">Valor do mês</div><div className="v">{fmtBRL(a.valorMesCents)}</div></div>
            </div>
            <p className="small muted" style={{ margin: 0 }}>
              {a.veiculos} veículo{a.veiculos === 1 ? '' : 's'} ativo{a.veiculos === 1 ? '' : 's'} × {fmtBRL(a.precoVeiculoCents)} = {fmtBRL(a.valorMesCents)} por mês.
              {a.veiculos === 0 && ' Sem veículo ativo, o pagamento é de 1 veículo.'}
            </p>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {a.podeTestar && <button className="btn primary" disabled={busy} onClick={testar} data-sub-exempt>Começar {a.trialDays} dias grátis (sem cartão)</button>}
              {a.configurado === false
                ? <span className="small muted">Pagamento online ainda não está disponível. Fale com o suporte da MCK para assinar.</span>
                : <button className={`btn ${a.podeTestar ? '' : 'primary'}`} disabled={busy} onClick={pagar} data-sub-exempt>{a.status === 'ATIVA' ? 'Pagar o próximo mês' : 'Assinar e pagar 1 mês'} ({fmtBRL(Math.max(1, a.veiculos) * a.precoVeiculoCents)})</button>}
            </div>
            <p className="small muted" style={{ margin: 0 }}>Pix ou cartão pelo Mercado Pago. O valor é calculado na hora do pagamento com os veículos ativos.</p>
          </div>
          <div className="card stack">
            <h2 style={{ margin: 0 }}>Baixar meus dados</h2>
            <p className="small muted" style={{ margin: 0 }}>Seus dados são seus: baixe quando quiser, com ou sem assinatura (planilhas CSV).</p>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {EXPORTACOES.map((e) => <a key={e.tipo} className="btn sm" href={`/api/rotas/exportar/${e.tipo}`} download data-sub-exempt>{e.label}</a>)}
            </div>
          </div>
        </>
      )}</Async>
    </div>
  );
}
