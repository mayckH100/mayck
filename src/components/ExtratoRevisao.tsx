import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { formatBRL } from '../lib/money';
import { CAT_ESTORNO, CAT_PROPRIA, CAT_RECEITA, EXPENSE_CATEGORIES } from '../lib/categories';
import { importarExtrato, resumoExtrato, trocarCategoria, trocarTipo, type ExtratoFonte, type LinhaRevisao, type ResumoExtrato } from '../lib/extrato';
import { Modal, toast } from './ui';

const br = (iso?: string) => (iso ? iso.split('-').reverse().join('/') : '');

/** Totais, saídas por categoria e entradas por origem (na revisão e depois de importar). */
export function ResumoExtratoView({ r, fonte }: { r: ResumoExtrato; fonte?: ExtratoFonte }) {
  const confere = fonte?.saldoInicialCents != null && fonte?.saldoFinalCents != null;
  return (
    <div className="extrato-resumo">
      <div className="extrato-totais">
        <div><span className="small muted">Entradas</span><strong className="pos">{formatBRL(r.entradasCents)}</strong></div>
        <div><span className="small muted">Saídas</span><strong className="neg">{formatBRL(r.saidasCents)}</strong></div>
        <div><span className="small muted">Saldo do período</span><strong className={r.saldoCents < 0 ? 'neg' : 'pos'}>{formatBRL(r.saldoCents)}</strong></div>
      </div>
      {r.proprias.n > 0 && (
        <p className="small muted">Entre contas próprias (fora dos totais): {r.proprias.n} lançamento{r.proprias.n === 1 ? '' : 's'} · entrou {formatBRL(r.proprias.entradasCents)} · saiu {formatBRL(r.proprias.saidasCents)}</p>
      )}
      {confere && (
        <p className="small muted">Saldo no extrato: {formatBRL(fonte!.saldoInicialCents!)} no início e {formatBRL(fonte!.saldoFinalCents!)} no fim.</p>
      )}
      {r.porCategoria.length > 0 && (
        <details open>
          <summary className="small strong">Saídas por categoria</summary>
          <ul className="extrato-bars">
            {r.porCategoria.map((c) => (
              <li key={c.categoria}><span>{c.categoria}</span><span className="bar"><i style={{ width: `${Math.min(100, c.pct)}%` }} /></span><span className="num">{formatBRL(c.cents)} · {c.pct.toLocaleString('pt-BR')}%</span></li>
            ))}
          </ul>
        </details>
      )}
      {r.porOrigem.length > 0 && (
        <details>
          <summary className="small strong">Entradas por origem</summary>
          <ul className="extrato-bars">
            {r.porOrigem.map((o) => (
              <li key={o.origem}><span>{o.origem}</span><span className="bar in"><i style={{ width: `${Math.min(100, o.pct)}%` }} /></span><span className="num">{formatBRL(o.cents)} · {o.pct.toLocaleString('pt-BR')}%</span></li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/**
 * 2.11.0 — Revisão do extrato antes de gravar: cada linha com data, descrição, Entrada/Saída, categoria e, nas
 * entradas, origem e tipo de receita. Desmarque o que não quiser. Linhas já importadas não são gravadas de novo.
 */
export function ExtratoRevisao({ fonte, linhas: inicial, onClose }: { fonte: ExtratoFonte; linhas: LinhaRevisao[]; onClose: () => void }) {
  const [linhas, setLinhas] = useState(inicial);
  const [busy, setBusy] = useState(false);
  const [feito, setFeito] = useState<{ despesas: number; receitas: number } | null>(null);
  const [filtro, setFiltro] = useState<'todas' | 'entrada' | 'saida'>('todas');
  const tipos = useLiveQuery(() => db.incomeTypes.toArray(), []);
  useEffect(() => setLinhas(inicial), [inicial]);

  const resumo = useMemo(() => resumoExtrato(linhas), [linhas]);
  const marcadas = linhas.filter((l) => l.incluir && !l.jaImportada && l.categoria !== CAT_PROPRIA);
  const jaN = linhas.filter((l) => l.jaImportada).length;
  const nomesTipo = useMemo(() => {
    const s = new Set((tipos ?? []).map((t) => t.name));
    for (const l of linhas) if (l.tipo === 'entrada') s.add(l.tipoReceita);
    return [...s];
  }, [tipos, linhas]);

  const set = (id: string, fn: (l: LinhaRevisao) => LinhaRevisao) => setLinhas((ls) => ls.map((l) => (l.importId === id ? fn(l) : l)));
  const marcarTodas = (v: boolean) => setLinhas((ls) => ls.map((l) => (l.jaImportada || l.categoria === CAT_PROPRIA ? l : { ...l, incluir: v })));

  const gravar = async () => {
    setBusy(true);
    try {
      const r = await importarExtrato(fonte, linhas);
      setFeito(r);
      toast(`${r.despesas} gasto${r.despesas === 1 ? '' : 's'} e ${r.receitas} receita${r.receitas === 1 ? '' : 's'} lançados.`);
    } catch (e: any) {
      alert(e?.message || 'Não foi possível gravar o extrato.');
    } finally { setBusy(false); }
  };

  if (feito) {
    return (
      <Modal title="Extrato importado" onClose={onClose} center={false} footer={<button className="btn primary" onClick={onClose}>Fechar</button>}>
        <p>{feito.despesas} gasto{feito.despesas === 1 ? '' : 's'} lançado{feito.despesas === 1 ? '' : 's'} em Contas (pagos) e {feito.receitas} receita{feito.receitas === 1 ? '' : 's'} em Rendas (recebidas).</p>
        <ResumoExtratoView r={resumo} fonte={fonte} />
      </Modal>
    );
  }

  const visiveis = linhas.filter((l) => filtro === 'todas' || l.tipo === filtro);
  return (
    <Modal title="Revisar extrato" onClose={busy ? undefined : onClose} center={false}
      footer={<>
        <button className="btn outline" disabled={busy} onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={busy || !marcadas.length} onClick={gravar}>{busy ? 'Gravando…' : `Gravar ${marcadas.length}`}</button>
      </>}>
      <p className="small muted">
        {fonte.banco ? `${fonte.banco} · ` : ''}{fonte.formato.toUpperCase()} · {linhas.length} lançamento{linhas.length === 1 ? '' : 's'}
        {fonte.periodoInicio ? ` · ${br(fonte.periodoInicio)} a ${br(fonte.periodoFim)}` : ''}{jaN ? ` · ${jaN} já importada${jaN === 1 ? '' : 's'}` : ''}
      </p>
      <ResumoExtratoView r={resumo} fonte={fonte} />
      <div className="row gap wrap mt">
        {(['todas', 'saida', 'entrada'] as const).map((f) => (
          <button key={f} className={`chip ${filtro === f ? 'on' : ''}`} onClick={() => setFiltro(f)}>{f === 'todas' ? 'Todas' : f === 'saida' ? 'Saídas' : 'Entradas'}</button>
        ))}
        <button className="btn link small" onClick={() => marcarTodas(true)}>Marcar todas</button>
        <button className="btn link small" onClick={() => marcarTodas(false)}>Desmarcar todas</button>
      </div>
      <ul className="extrato-lista">
        {visiveis.map((l) => (
          <li key={l.importId} className={`extrato-linha ${l.jaImportada ? 'ja' : ''} ${!l.incluir && !l.jaImportada ? 'off' : ''}`}>
            <label className="extrato-top">
              <input type="checkbox" checked={l.incluir} disabled={l.jaImportada || l.categoria === CAT_PROPRIA} onChange={(e) => set(l.importId, (x) => ({ ...x, incluir: e.target.checked }))} aria-label="Gravar esta linha" />
              <span className="extrato-data">{br(l.date)}</span>
              <span className="extrato-desc">{l.descricao}</span>
              <strong className={l.tipo === 'entrada' ? 'pos' : 'neg'}>{l.tipo === 'entrada' ? '+' : '−'}{formatBRL(l.valorCents)}</strong>
            </label>
            {l.jaImportada ? <span className="small muted">já importada</span> : (
              <div className="extrato-campos">
                <select value={l.tipo} aria-label="Tipo" onChange={(e) => set(l.importId, (x) => trocarTipo(x, e.target.value as 'entrada' | 'saida', fonte.holder))}>
                  <option value="saida">Saída</option><option value="entrada">Entrada</option>
                </select>
                <select value={l.categoria} aria-label="Categoria" onChange={(e) => set(l.importId, (x) => trocarCategoria(x, e.target.value))}>
                  {(l.tipo === 'saida' ? [...EXPENSE_CATEGORIES, CAT_PROPRIA] : [CAT_RECEITA, CAT_ESTORNO, CAT_PROPRIA]).map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                {l.tipo === 'entrada' && l.categoria !== CAT_PROPRIA && (<>
                  <input value={l.origem} aria-label="Origem (quem pagou)" placeholder="Quem pagou" maxLength={80} onChange={(e) => set(l.importId, (x) => ({ ...x, origem: e.target.value }))} />
                  <select value={l.tipoReceita} aria-label="Tipo de receita" onChange={(e) => set(l.importId, (x) => ({ ...x, tipoReceita: e.target.value }))}>
                    {nomesTipo.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </>)}
              </div>
            )}
            {l.categoria === CAT_PROPRIA && !l.jaImportada && <span className="small muted">Entre contas suas: não é gasto nem receita e não será gravado.</span>}
            {l.refundDesc && <span className="small muted">Devolução de: {l.refundDesc}</span>}
          </li>
        ))}
      </ul>
    </Modal>
  );
}
