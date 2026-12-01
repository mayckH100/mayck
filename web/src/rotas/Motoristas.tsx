/**
 * v1.62.0 — MCK ROTAS: Motoristas (cadastro, CNH, usuário da equipe ligado, salário e descontos de 2026).
 * O gestor vê o cálculo estimado: bruto, INSS, IR, outros descontos, líquido, FGTS (custo da empresa)
 * e a divisão adiantamento/saldo com as próximas datas. Cálculo em server/lib/folha.ts (o mesmo do servidor).
 */
import { useMemo, useState } from 'react';
import { post, put, del } from '../api';
import { useAuth } from '../auth';
import { useApi, Async, Empty, Modal, Field, useAction } from '../ui';
import { brl, toCents, fromCents } from '../erp/format';
import { Cabecalho } from '../erp/pagina';
import { calcularFolha, dividirPagamento } from '../../../server/lib/folha';
import { dataBr, dataCurta, intOuNull, nomeVeiculo, proximaData, type MembroEquipe, type Motorista, type Pagamento, type Veiculo } from './comum';

const NOME_PAGAMENTO: Record<Pagamento['tipo'], string> = { SALARIO: 'Salário', ADIANTAMENTO: 'Adiantamento (vale)', SALDO: 'Saldo do salário' };

export default function Motoristas() {
  const { can } = useAuth();
  const gestor = can('OWNER', 'ADMIN');
  const lista = useApi<{ motoristas: Motorista[]; equipe: MembroEquipe[] }>(gestor ? '/rotas/motoristas' : null);
  const veiculos = useApi<Veiculo[]>(gestor ? '/rotas/veiculos' : null);
  const [editando, setEditando] = useState<Motorista | 'novo' | null>(null);
  if (!gestor) return <div className="card small">Só o proprietário ou um administrador vê os cadastros do MCK ROTAS.</div>;
  return (
    <div className="stack">
      <Cabecalho titulo="Motoristas" ajuda="Cadastre quem dirige: CNH e vencimento, veículo padrão, o usuário da equipe (para ele ver as próprias rotas no celular) e o salário com os descontos estimados de 2026."
        acao={{ label: '+ Novo motorista', onClick: () => setEditando('novo') }} />
      <Async state={lista}>{({ motoristas, equipe }) => !motoristas.length
        ? <Empty title="Nenhum motorista cadastrado"><button className="btn primary" onClick={() => setEditando('novo')}>Cadastrar o primeiro</button></Empty>
        : (
          <div className="stack" style={{ gap: 8 }}>
            {motoristas.map((m) => {
              const usuario = equipe.find((e) => e.userId === m.userId);
              return (
                <button key={m.id} type="button" className="card" onClick={() => setEditando(m)} style={{ padding: 12, textAlign: 'left', display: 'grid', gap: 4, cursor: 'pointer', font: 'inherit', color: 'inherit' }}>
                  <div className="row between"><strong>{m.nome}</strong><span className={`badge ${m.status === 'ATIVO' ? 'green' : ''}`}>{m.status === 'ATIVO' ? 'Ativo' : 'Inativo'}</span></div>
                  <div className="small muted">
                    {[m.telefone, m.cnhCategoria && `CNH ${m.cnhCategoria}`, m.cnhVence && `vence ${dataBr(m.cnhVence)}`, usuario ? `usuário: ${usuario.nome}` : 'sem usuário ligado'].filter(Boolean).join(' · ')}
                  </div>
                  {m.salarioCents != null && <div className="small">
                    Bruto {brl(m.salarioCents)}{m.pagamentos?.length ? ` · ${m.pagamentos.map((p) => `${NOME_PAGAMENTO[p.tipo].split(' ')[0]} dia ${p.dia}: ${brl(p.valorCents)}`).join(' · ')}` : ''}
                  </div>}
                </button>
              );
            })}
          </div>
        )}</Async>
      {editando && lista.data && <FormMotorista m={editando === 'novo' ? null : editando} equipe={lista.data.equipe} veiculos={veiculos.data ?? []}
        onClose={() => setEditando(null)} onDone={() => { setEditando(null); lista.reload(); }} />}
    </div>
  );
}

const diaOuNull = (s: string) => { const n = intOuNull(s); return n && n >= 1 && n <= 31 ? n : null; };

function FormMotorista({ m, equipe, veiculos, onClose, onDone }: { m: Motorista | null; equipe: MembroEquipe[]; veiculos: Veiculo[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({
    nome: m?.nome ?? '', telefone: m?.telefone ?? '', email: m?.email ?? '', cnhNumero: m?.cnhNumero ?? '', cnhCategoria: m?.cnhCategoria ?? '',
    cnhVence: m?.cnhVence ?? '', userId: m?.userId ?? '', veiculoId: m?.veiculoId ?? '', status: m?.status ?? 'ATIVO', observacao: m?.observacao ?? '',
    salario: m?.salarioCents != null ? fromCents(m.salarioCents) : '', dependentes: String(m?.dependentes ?? 0), outros: m?.outrosDescontosCents ? fromCents(m.outrosDescontosCents) : '',
    pagamentoDia: m?.pagamentoDia ? String(m.pagamentoDia) : '5', adiantamentoDia: m?.adiantamentoDia ? String(m.adiantamentoDia) : '', adiantamentoPct: String(m?.adiantamentoPct ?? 0),
  });
  const { busy, run } = useAction();
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const salarioCents = f.salario.trim() ? toCents(f.salario) : null;
  const pct = Math.min(100, Math.max(0, intOuNull(f.adiantamentoPct) ?? 0));
  const folha = useMemo(() => (salarioCents ? calcularFolha({ brutoCents: salarioCents, dependentes: intOuNull(f.dependentes) ?? 0, outrosDescontosCents: toCents(f.outros) }) : null),
    [salarioCents, f.dependentes, f.outros]);
  const pagamentos = folha ? dividirPagamento(folha, pct, diaOuNull(f.adiantamentoDia), diaOuNull(f.pagamentoDia)) : [];
  const podeSalvar = !busy && f.nome.trim().length >= 2 && (!pct || !!diaOuNull(f.adiantamentoDia));

  async function salvar() {
    const corpo = {
      nome: f.nome.trim(), telefone: f.telefone, email: f.email.trim(), cnhNumero: f.cnhNumero, cnhCategoria: f.cnhCategoria.toUpperCase(), cnhVence: f.cnhVence || null,
      userId: f.userId || null, veiculoId: f.veiculoId || null, status: f.status, observacao: f.observacao,
      salarioCents, dependentes: intOuNull(f.dependentes) ?? 0, outrosDescontosCents: toCents(f.outros),
      pagamentoDia: diaOuNull(f.pagamentoDia), adiantamentoDia: pct ? diaOuNull(f.adiantamentoDia) : null, adiantamentoPct: pct,
    };
    if (await run(() => (m ? put(`/rotas/motoristas/${m.id}`, corpo) : post('/rotas/motoristas', corpo)), m ? 'Motorista atualizado' : 'Motorista cadastrado')) onDone();
  }
  async function excluir() {
    if (!m || !confirm(`Excluir o motorista ${m.nome}?`)) return;
    if (await run(() => del(`/rotas/motoristas/${m.id}`), 'Motorista excluído')) onDone();
  }

  return (
    <Modal title={m ? m.nome : 'Novo motorista'} onClose={onClose}>
      <div className="stack">
        <Field label="Nome"><input value={f.nome} onChange={(e) => set({ nome: e.target.value })} /></Field>
        <div className="grid g2" style={{ gap: 12 }}>
          <Field label="Telefone"><input value={f.telefone} onChange={(e) => set({ telefone: e.target.value })} inputMode="tel" /></Field>
          <Field label="E-mail"><input value={f.email} onChange={(e) => set({ email: e.target.value })} inputMode="email" /></Field>
          <Field label="Nº da CNH"><input value={f.cnhNumero} onChange={(e) => set({ cnhNumero: e.target.value })} inputMode="numeric" /></Field>
          <Field label="Categoria da CNH"><input value={f.cnhCategoria} onChange={(e) => set({ cnhCategoria: e.target.value.toUpperCase() })} maxLength={5} placeholder="Ex.: B, AB, D" /></Field>
          <Field label="CNH vence em"><input type="date" value={f.cnhVence} onChange={(e) => set({ cnhVence: e.target.value })} /></Field>
          <Field label="Situação"><select value={f.status} onChange={(e) => set({ status: e.target.value as Motorista['status'] })}><option value="ATIVO">Ativo</option><option value="INATIVO">Inativo</option></select></Field>
        </div>
        <Field label="Usuário da equipe" hint="Ligue o usuário que o motorista usa para entrar: ele verá só as rotas dele.">
          <select value={f.userId} onChange={(e) => set({ userId: e.target.value })}>
            <option value="">Nenhum</option>
            {equipe.map((e) => <option key={e.userId} value={e.userId}>{e.nome} ({e.email})</option>)}
          </select>
        </Field>
        <Field label="Veículo padrão">
          <select value={f.veiculoId} onChange={(e) => set({ veiculoId: e.target.value })}>
            <option value="">Nenhum</option>
            {veiculos.map((v) => <option key={v.id} value={v.id}>{nomeVeiculo(v)}</option>)}
          </select>
        </Field>

        <div className="card stack" style={{ padding: 12 }}>
          <strong>Salário (CLT)</strong>
          <div className="grid g2" style={{ gap: 12 }}>
            <Field label="Salário bruto (R$)"><input value={f.salario} onChange={(e) => set({ salario: e.target.value })} inputMode="decimal" placeholder="0,00" /></Field>
            <Field label="Dependentes (IR)"><input value={f.dependentes} onChange={(e) => set({ dependentes: e.target.value })} inputMode="numeric" /></Field>
            <Field label="Outros descontos (R$)" hint="Ex.: vale-transporte, pensão, empréstimo"><input value={f.outros} onChange={(e) => set({ outros: e.target.value })} inputMode="decimal" placeholder="0,00" /></Field>
            <Field label="Dia do pagamento"><input value={f.pagamentoDia} onChange={(e) => set({ pagamentoDia: e.target.value })} inputMode="numeric" maxLength={2} /></Field>
            <Field label="Adiantamento (% do bruto)" hint="0 = paga tudo de uma vez"><input value={f.adiantamentoPct} onChange={(e) => set({ adiantamentoPct: e.target.value })} inputMode="numeric" maxLength={3} /></Field>
            <Field label="Dia do adiantamento" hint={pct && !diaOuNull(f.adiantamentoDia) ? 'Informe o dia (1 a 31)' : undefined}><input value={f.adiantamentoDia} onChange={(e) => set({ adiantamentoDia: e.target.value })} inputMode="numeric" maxLength={2} disabled={!pct} /></Field>
          </div>
          {folha && <div className="stack" style={{ gap: 4 }} data-testid="folha">
            <Linha r="Salário bruto" v={brl(folha.brutoCents)} />
            <Linha r="INSS" v={`− ${brl(folha.inssCents)}`} />
            <Linha r="Imposto de renda" v={`− ${brl(folha.irrfCents)}`} />
            {folha.outrosCents > 0 && <Linha r="Outros descontos" v={`− ${brl(folha.outrosCents)}`} />}
            <Linha r="Líquido para o motorista" v={brl(folha.liquidoCents)} forte />
            <Linha r="FGTS (8%, pago pela empresa)" v={brl(folha.fgtsCents)} />
            <Linha r="Custo para a empresa" v={brl(folha.custoEmpresaCents)} forte />
            {pagamentos.length > 0 && <div style={{ borderTop: '1px solid var(--line)', paddingTop: 6, marginTop: 2 }} className="stack">
              {pagamentos.map((p) => <Linha key={p.tipo} r={`${NOME_PAGAMENTO[p.tipo]} · dia ${p.dia} (${dataCurta(proximaData(p.dia))})`} v={brl(p.valorCents)} />)}
            </div>}
            <span className="small muted">Cálculo estimado com as tabelas de 2026. Não conta horas extras, faltas e adicionais.</span>
          </div>}
        </div>

        <Field label="Observação"><textarea value={f.observacao} onChange={(e) => set({ observacao: e.target.value })} rows={2} maxLength={500} /></Field>
        <div className="row between">
          {m ? <button type="button" className="btn danger" disabled={busy} onClick={excluir}>Excluir</button> : <span />}
          <button type="button" className="btn primary" disabled={!podeSalvar} onClick={salvar}>Salvar</button>
        </div>
      </div>
    </Modal>
  );
}

const Linha = ({ r, v, forte }: { r: string; v: string; forte?: boolean }) => (
  <div className="row between small" style={{ flexWrap: 'nowrap' }}><span>{r}</span>{forte ? <strong>{v}</strong> : <span>{v}</span>}</div>
);
