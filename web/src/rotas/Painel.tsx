/**
 * v1.62.0 — MCK ROTAS: Painel do gestor (rotas do dia, em andamento, km e frete do mês, vencimentos de CNH e documentos).
 * Funcionário (motorista) vai direto para "Minhas rotas".
 */
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { useApi, Async, Empty } from '../ui';
import { brl } from '../erp/format';
import { Cabecalho, Kpi, Kpis } from '../erp/pagina';
import { BadgeRota, dataBr, km, type Rota } from './comum';

interface Resumo {
  hoje: string; motorista: boolean; rotasHoje: Rota[]; porStatus: Record<string, number>; veiculos: number; motoristas: number;
  kmMes: number; freteMesCents: number; custosMesCents?: number; lucroMesCents?: number; combustivelMesCents?: number; pedagioMesCents?: number; outrosMesCents?: number; vencimentos: { quem: string; o: string; vencimento: string; dias: number }[];
}

export default function PainelRotas() {
  const { can } = useAuth();
  const gestor = can('OWNER', 'ADMIN');
  const resumo = useApi<Resumo>(gestor ? '/rotas/resumo' : null);
  if (!gestor) return <Navigate to="/rotas/minhas" replace />;
  return (
    <div className="stack">
      <Cabecalho titulo="MCK ROTAS" ajuda="Resumo do dia: rotas, quem está na rua, quilômetros, frete, custos e lucro do mês, e documentos que vão vencer."
        acao={<Link className="btn primary" to="/rotas/rotas?nova=1">+ Nova rota</Link>} />
      <Async state={resumo}>{(r) => {
        const andamento = (r.porStatus.EM_ANDAMENTO ?? 0) + (r.porStatus.PAUSADA ?? 0);
        const vencidos = r.vencimentos.filter((v) => v.dias < 0).length;
        return (
          <>
            <Kpis>
              <Kpi rotulo="Rotas hoje" valor={r.rotasHoje.length} detalhe={dataBr(r.hoje)} to="/rotas/rotas" />
              <Kpi rotulo="Em andamento" valor={andamento} tom={andamento ? 'alerta' : 'neutro'} detalhe={r.porStatus.PAUSADA ? `${r.porStatus.PAUSADA} pausada(s)` : undefined} />
              <Kpi rotulo="Concluídas hoje" valor={r.porStatus.CONCLUIDA ?? 0} tom="ok" detalhe={r.porStatus.OCORRENCIA ? `${r.porStatus.OCORRENCIA} com ocorrência` : undefined} />
              <Kpi rotulo="Km no mês" valor={km(r.kmMes)} detalhe="pelo hodômetro" />
              <Kpi rotulo="Frete no mês" valor={brl(r.freteMesCents)} />
              <Kpi rotulo="Custos no mês" valor={brl(r.custosMesCents ?? 0)} detalhe={(r.custosMesCents ?? 0) > 0 ? [r.combustivelMesCents && `combustível ${brl(r.combustivelMesCents)}`, r.pedagioMesCents && `pedágio ${brl(r.pedagioMesCents)}`, r.outrosMesCents && `outros ${brl(r.outrosMesCents)}`].filter(Boolean).join(' · ') : 'combustível, pedágio e outros'} />
              <Kpi rotulo="Lucro no mês" valor={brl(r.lucroMesCents ?? r.freteMesCents)} tom={(r.lucroMesCents ?? 0) < 0 ? 'alerta' : 'ok'} detalhe="frete − custos" />
              <Kpi rotulo="Veículos ativos" valor={r.veiculos} to="/rotas/veiculos" />
              <Kpi rotulo="Motoristas ativos" valor={r.motoristas} to="/rotas/motoristas" />
            </Kpis>

            <section className="card stack" aria-label="Vencimentos">
              <h2 style={{ margin: 0 }}>Vencimentos (próximos 30 dias)</h2>
              {r.vencimentos.length === 0 ? <div className="small muted">✓ Nenhuma CNH, licenciamento ou seguro vencendo.</div> : (
                <div className="stack" style={{ gap: 6 }}>
                  {vencidos > 0 && <div className="alert err small">{vencidos} documento(s) vencido(s). Renove antes de colocar na rua.</div>}
                  {r.vencimentos.map((v, i) => (
                    <div key={i} className="row between" style={{ borderTop: i ? '1px solid var(--line)' : undefined, paddingTop: i ? 6 : 0 }}>
                      <span><strong>{v.o}</strong> · {v.quem}</span>
                      <span className={`badge ${v.dias < 0 ? 'red' : v.dias <= 7 ? 'amber' : ''}`}>
                        {v.dias < 0 ? `venceu há ${-v.dias} dia(s)` : v.dias === 0 ? 'vence hoje' : `${dataBr(v.vencimento)} · ${v.dias} dia(s)`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="card stack" aria-label="Rotas de hoje">
              <div className="row between"><h2 style={{ margin: 0 }}>Rotas de hoje</h2><Link className="btn sm ghost" to="/rotas/rotas">Ver todas ›</Link></div>
              {r.rotasHoje.length === 0 ? <Empty title="Nenhuma rota para hoje"><Link to="/rotas/rotas?nova=1">Criar uma rota</Link></Empty> : (
                <div className="stack" style={{ gap: 8 }}>
                  {r.rotasHoje.map((x) => <LinhaRota key={x.id} r={x} />)}
                </div>
              )}
            </section>
          </>
        );
      }}</Async>
    </div>
  );
}

export function LinhaRota({ r, motorista, veiculo }: { r: Rota; motorista?: string; veiculo?: string }) {
  const feitas = r.paradas.filter((p) => p.status !== 'PENDENTE').length;
  return (
    <Link to={`/rotas/rotas/${r.id}`} className="card" style={{ padding: 12, display: 'grid', gap: 4, textDecoration: 'none', color: 'inherit' }} data-testid="rota-linha">
      <div className="row between"><strong>Rota {r.numero}{r.contratante ? ` · ${r.contratante}` : ''}</strong><BadgeRota status={r.status} /></div>
      <div className="small muted">
        {dataBr(r.data)}{r.horaPrevista ? ` às ${r.horaPrevista}` : ''} · {r.paradas.length} parada(s){r.paradas.length ? `, ${feitas} feita(s)` : ''}
        {motorista ? ` · ${motorista}` : ''}{veiculo ? ` · ${veiculo}` : ''}
      </div>
      {r.alerta && <div className="small" style={{ color: 'var(--danger)' }}>⚠ {r.alerta}</div>}
    </Link>
  );
}
