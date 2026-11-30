import { useMemo, useState } from 'react';
import { db } from '../lib/db';
import { planInstallments, sumCents, type AmountMode, type InstallmentDraft } from '../lib/installments';
import { formatBRL } from '../lib/money';
import { formatBR, isValidISO, todayISO } from '../lib/dates';
import type { BoletoInfo } from '../lib/boleto';
import { BoletoReader } from '../components/BoletoReader';
import { DateInput, Field, Modal, MoneyInput, toast } from '../components/ui';
import { CATEGORIES } from '../lib/categories';

export function NewBill({ onClose, startWithBoleto = false }: { onClose: () => void; startWithBoleto?: boolean }) {
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  /** Valor digitado: da parcela ou total, conforme o modo. */
  const [amount, setAmount] = useState<number | null>(null);
  const [count, setCount] = useState(1);
  /** Escolha do cliente; sem escolha, o padrão com mais de 1 parcela é "valor da parcela". À vista é sempre o valor da conta. */
  const [chosenMode, setChosenMode] = useState<AmountMode | null>(null);
  const mode: AmountMode = count > 1 ? chosenMode ?? 'parcela' : 'total';
  /** Total esperado da conta (parcela × nº de parcelas, ou o total digitado). */
  const total = amount == null ? null : mode === 'parcela' ? amount * count : amount;
  const [firstDue, setFirstDue] = useState(todayISO());
  const [showBoleto, setShowBoleto] = useState(startWithBoleto);
  const [boleto, setBoleto] = useState<BoletoInfo | null>(null);
  const [preview, setPreview] = useState<InstallmentDraft[] | null>(null);
  const [error, setError] = useState('');

  const perInstallment = useMemo(() => {
    if (!amount || count < 1 || !isValidISO(firstDue)) return null;
    try { return planInstallments(mode, amount, count, firstDue); } catch { return null; }
  }, [amount, count, firstDue, mode]);

  /** Troca o modo convertendo o valor digitado, para o total da conta não mudar sem querer. */
  const switchMode = (m: AmountMode) => {
    if (m === mode) return;
    if (amount) setAmount(m === 'total' ? amount * count : Math.round(amount / count));
    setChosenMode(m);
  };

  const onBoleto = (i: BoletoInfo) => {
    setBoleto(i);
    if (i.amountCents != null) setAmount(i.amountCents);
    if (i.dueDate) setFirstDue(i.dueDate);
    setCount(1);
    if (!description) setDescription(i.kind === 'bancario' ? `Boleto ${i.bankName}` : `Conta ${i.segment}`);
  };

  const makePreview = () => {
    setError('');
    if (!description.trim()) return setError('Informe a descrição.');
    if (!amount || amount <= 0) return setError(mode === 'parcela' ? 'Informe o valor da parcela.' : count > 1 ? 'Informe o valor total.' : 'Informe o valor.');
    if (!isValidISO(firstDue)) return setError('Informe a data do 1º vencimento.');
    try {
      setPreview(planInstallments(mode, amount, count, firstDue));
    } catch (e: any) {
      setError(e.message);
    }
  };

  const save = async () => {
    if (!preview) return;
    if (preview.some((p) => !p.amountCents || p.amountCents <= 0 || !isValidISO(p.dueDate)))
      return setError('Confira os valores e datas das parcelas.');
    const totalCents = sumCents(preview);
    await db.transaction('rw', db.bills, db.installments, async () => {
      const billId = await db.bills.add({
        description: description.trim(), totalCents, installmentsCount: preview.length,
        boletoLine: boleto?.line, bankName: boleto?.bankName ?? boleto?.segment, category: category || undefined, createdAt: Date.now(),
      });
      await db.installments.bulkAdd(preview.map((p) => ({
        billId, description: description.trim(), number: p.number, total: p.total,
        amountCents: p.amountCents, dueDate: p.dueDate, paid: 0 as const,
      })));
    });
    toast(preview.length > 1 ? `${preview.length} parcelas criadas` : 'Conta cadastrada');
    onClose();
  };

  if (preview) {
    const sum = sumCents(preview);
    return (
      <Modal title="Confira as parcelas" onClose={onClose} center={false}
        footer={<>
          <button className="btn ghost" onClick={() => setPreview(null)}>Voltar</button>
          <button className="btn primary" onClick={save}>Salvar {preview.length > 1 ? `${preview.length} parcelas` : 'conta'}</button>
        </>}>
        <p className="muted">{description} · você pode ajustar valor e vencimento de cada parcela antes de salvar.</p>
        <div className="preview-list">
          {preview.map((p, idx) => (
            <div className="preview-row" key={p.number}>
              <span className="badge">{p.number}/{p.total}</span>
              <MoneyInput value={p.amountCents} onChange={(c) => setPreview(preview.map((x, i) => i === idx ? { ...x, amountCents: c ?? 0 } : x))} />
              <DateInput value={p.dueDate} ariaLabel={`Vencimento parcela ${p.number}`}
                onChange={(v) => setPreview(preview.map((x, i) => i === idx ? { ...x, dueDate: v } : x))} />
            </div>
          ))}
        </div>
        <p className={sum === total ? 'ok' : 'warn'}>
          Soma das parcelas: <strong>{formatBRL(sum)}</strong>
          {total != null && sum !== total && <> (diferente do total {mode === 'parcela' ? `de ${count}x ${formatBRL(amount ?? 0)}` : 'informado'}, {formatBRL(total)})</>}
        </p>
        {error && <p className="error">{error}</p>}
      </Modal>
    );
  }

  return (
    <Modal title="Nova conta a pagar" onClose={onClose} center={false}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancelar</button>
        <button className="btn primary" onClick={makePreview}>Ver parcelas</button>
      </>}>
      {!showBoleto ? (
        <button className="btn block outline" onClick={() => setShowBoleto(true)}>🔎 Preencher com boleto (linha, câmera ou PDF)</button>
      ) : (
        <BoletoReader onRead={onBoleto} />
      )}
      <Field label="Descrição">
        <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ex.: Geladeira, Cartão, Aluguel" />
      </Field>
      {count > 1 && (
        <div className="segmented" role="group" aria-label="Como informar o valor">
          <button type="button" className={mode === 'parcela' ? 'on' : ''} aria-pressed={mode === 'parcela'} onClick={() => switchMode('parcela')}>Valor da parcela</button>
          <button type="button" className={mode === 'total' ? 'on' : ''} aria-pressed={mode === 'total'} onClick={() => switchMode('total')}>Valor total</button>
        </div>
      )}
      <Field label={count <= 1 ? 'Valor' : mode === 'parcela' ? 'Valor da parcela' : 'Valor total'}>
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      <Field label="Categoria (opcional)" hint="Usada no limite de gastos por categoria">
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Categoria">
          <option value="">Sem categoria</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </Field>
      <div className="grid2">
        <Field label="Nº de parcelas">
          <input type="number" min={1} max={420} inputMode="numeric" value={count}
            onChange={(e) => setCount(Math.max(1, Math.min(420, parseInt(e.target.value || '1', 10))))} />
        </Field>
        <Field label="1º vencimento">
          <DateInput value={firstDue} onChange={setFirstDue} />
        </Field>
      </div>
      <div className="chips">
        {[1, 2, 3, 6, 10, 12].map((n) => (
          <button key={n} type="button" className={`chip ${count === n ? 'on' : ''}`} onClick={() => setCount(n)}>{n === 1 ? 'À vista' : `${n}x`}</button>
        ))}
      </div>
      {perInstallment && (
        <p className="muted bill-summary" aria-live="polite">
          {count > 1
            ? <>{count}x de <strong>{formatBRL(perInstallment[0].amountCents)}</strong>
              {perInstallment[count - 1].amountCents !== perInstallment[0].amountCents && <> (última {formatBRL(perInstallment[count - 1].amountCents)})</>}
              {' '}= <strong>{formatBRL(sumCents(perInstallment))}</strong>, 1º vencimento {formatBR(perInstallment[0].dueDate)}
              {' '}<span className="small">(última em {formatBR(perInstallment[count - 1].dueDate)})</span></>
            : <>Conta avulsa de <strong>{formatBRL(perInstallment[0].amountCents)}</strong> vencendo em {formatBR(firstDue)}</>}
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </Modal>
  );
}
