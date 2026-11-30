import { formatBRL } from '../lib/money';
import {
  DESCONTO_NOMES, DESCONTO_ORDEM, type DescontoInput, type DescontoTipo, type SalarioInput, type SalarioResultado,
} from '../lib/folha/salario';
import { Field, MoneyInput } from './ui';

/** Lista inicial: todos os descontos da empresa, desligados. */
export function descontosPadrao(atual: DescontoInput[] = []): DescontoInput[] {
  return DESCONTO_ORDEM.map((tipo) => atual.find((d) => d.tipo === tipo) ?? { tipo, ativo: false, modo: 'fixo' });
}

const pctText = (bp?: number) => (bp == null ? '' : String(bp / 100).replace('.', ','));
const parsePct = (s: string) => {
  const n = Number(s.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? Math.round(Math.max(0, Math.min(100, n)) * 100) : 0;
};

const HINTS: Partial<Record<DescontoTipo, string>> = {
  vt: 'Desconto de até 6% do salário-base, nunca maior que o valor do vale que você recebe.',
  pensao: 'Pensão judicial ou por escritura: também reduz a base do imposto de renda.',
};

/** Formulário do salário bruto: valor, dependentes e descontos da empresa (cada um liga/desliga). */
export function SalarioBrutoFields({ value, onChange }: { value: SalarioInput; onChange: (v: SalarioInput) => void }) {
  const descontos = descontosPadrao(value.descontos);
  const setD = (tipo: DescontoTipo, patch: Partial<DescontoInput>) =>
    onChange({ ...value, descontos: descontos.map((d) => (d.tipo === tipo ? { ...d, ...patch } : d)) });

  return (
    <div className="salario-fields">
      <div className="grid2">
        <Field label="Salário bruto (mensal)"><MoneyInput value={value.brutoCents || null} onChange={(c) => onChange({ ...value, brutoCents: c ?? 0 })} /></Field>
        <Field label="Dependentes (IR)" hint="opcional">
          <input type="number" min={0} max={20} inputMode="numeric" value={value.dependentes ?? 0}
            onChange={(e) => onChange({ ...value, dependentes: Math.max(0, Math.min(20, parseInt(e.target.value || '0', 10))) })} aria-label="Número de dependentes" />
        </Field>
      </div>
      <h4 className="subhead">Descontos da empresa</h4>
      <p className="small muted">Ligue os que aparecem no seu holerite e preencha o valor.</p>
      <ul className="list descontos-list">
        {descontos.map((d) => (
          <li key={d.tipo} className={`desconto-row ${d.ativo ? 'on' : ''}`}>
            <label className="row gap">
              <input type="checkbox" checked={d.ativo} onChange={(e) => setD(d.tipo, { ativo: e.target.checked })} />
              <span className="grow">{DESCONTO_NOMES[d.tipo]}</span>
            </label>
            {d.ativo && (
              <div className="desconto-body">
                {d.tipo === 'outro' && <input placeholder="Nome do desconto" maxLength={40} value={d.nome ?? ''} onChange={(e) => setD('outro', { nome: e.target.value })} aria-label="Nome do outro desconto" />}
                {d.tipo === 'vt' ? (
                  <Field label="Quanto você recebe de vale-transporte por mês"><MoneyInput value={d.beneficioCents ?? null} onChange={(c) => setD('vt', { beneficioCents: c ?? 0 })} /></Field>
                ) : (
                  <div className="row gap">
                    <div className="segmented small-seg">
                      <button type="button" className={d.modo !== 'percentual' ? 'on' : ''} onClick={() => setD(d.tipo, { modo: 'fixo' })}>R$</button>
                      <button type="button" className={d.modo === 'percentual' ? 'on' : ''} onClick={() => setD(d.tipo, { modo: 'percentual' })}>%</button>
                    </div>
                    {d.modo === 'percentual'
                      ? <input className="grow" inputMode="decimal" placeholder="% do salário bruto" value={pctText(d.percentualBp)} onChange={(e) => setD(d.tipo, { percentualBp: parsePct(e.target.value) })} aria-label={`Percentual de ${DESCONTO_NOMES[d.tipo]}`} />
                      : <div className="grow"><MoneyInput value={d.valorCents ?? null} onChange={(c) => setD(d.tipo, { valorCents: c ?? 0 })} /></div>}
                  </div>
                )}
                {HINTS[d.tipo] && <p className="small muted">{HINTS[d.tipo]}</p>}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Demonstrativo: Bruto, INSS, IRRF, cada desconto, Líquido e FGTS (informativo). */
export function Demonstrativo({ r }: { r: SalarioResultado }) {
  const neg = (c: number) => `− ${formatBRL(c)}`;
  return (
    <div className="demonstrativo" aria-label="Demonstrativo do salário">
      <div className="demo-row strong"><span>Salário bruto</span><span>{formatBRL(r.brutoCents)}</span></div>
      <div className="demo-row"><span>INSS <small>(tabela {r.ano}, progressiva)</small></span><span className="neg">{neg(r.inssCents)}</span></div>
      <div className="demo-row">
        <span>IRRF <small>
          (base {formatBRL(r.irrf.baseCents)}, {r.irrf.deducao === 'simplificado' ? 'desconto simplificado' : `deduções legais${r.dependentes ? `, ${r.dependentes} dependente(s)` : ''}`}
          {r.irrf.reducaoCents > 0 ? `; redução de ${formatBRL(r.irrf.reducaoCents)} da Lei 15.270` : ''})
        </small></span>
        <span className="neg">{r.irrf.irrfCents ? neg(r.irrf.irrfCents) : formatBRL(0)}</span>
      </div>
      {r.descontos.map((d, i) => (
        <div className="demo-row" key={i}><span>{d.nome} <small>({d.detalhe})</small></span><span className="neg">{neg(d.valorCents)}</span></div>
      ))}
      <div className="demo-row total"><span>Salário líquido</span><span>{formatBRL(r.liquidoCents)}</span></div>
      <div className="demo-row info"><span>FGTS 8% <small>(depositado pela empresa, não sai do seu salário)</small></span><span>{formatBRL(r.fgtsCents)}</span></div>
    </div>
  );
}
