import { useMemo, useState } from 'react';
const MAX_PARCELAS = 600;
import { db, type Bill, type Installment } from '../lib/db';
import { deleteBill, mergeWithPaid, planFromInstallments, saveBillEdit, type EditDraft } from '../lib/billEdit';
import { planInstallments, sumCents, type AmountMode, type InstallmentDraft } from '../lib/installments';
import { formatBRL } from '../lib/money';
import { formatBR, isValidISO, todayISO } from '../lib/dates';
import type { BoletoInfo } from '../lib/boleto';
import { BoletoReader } from '../components/BoletoReader';
import { PaymentsDialog, ReceiptViewer, ReopenDialog } from '../components/Receipt';
import { ConfirmDialog, DateInput, Field, Modal, MoneyInput, toast } from '../components/ui';
import { EXPENSE_CATEGORIES } from '../lib/categories';
import { hasPayments, installmentStatus } from '../lib/payments';
import { createRecurringBill, deactivateRecurrence, isRecurring, isRecurringActive, reactivateRecurrence, recurringDueDate, saveRecurringEdit } from '../lib/recurring';

/** Editar conta: mesmos campos do cadastro, com as parcelas já pagas preservadas. */
export function EditBill({ bill, installments, onClose }: { bill: Bill; installments: Installment[]; onClose: () => void }) {
  return <NewBill onClose={onClose} edit={{ bill, installments }} />;
}

export function NewBill({ onClose, startWithBoleto = false, edit }: {
  onClose: () => void; startWithBoleto?: boolean; edit?: { bill: Bill; installments: Installment[] };
}) {
  const initial = useMemo(() => (edit ? planFromInstallments(edit.installments) : null), [edit]);
  const paidCount = edit?.installments.filter(hasPayments).length ?? 0;
  const [description, setDescription] = useState(edit?.bill.description ?? '');
  const [category, setCategory] = useState(edit?.bill.category ?? '');
  /** Valor digitado: da parcela ou total, conforme o modo. */
  const [amount, setAmount] = useState<number | null>(isRecurring(edit?.bill) ? (edit!.bill.recurringAmountCents ?? edit!.bill.totalCents) : initial?.amountCents ?? null);
  const [count, setCountRaw] = useState(initial?.count ?? 1);
  const [countText, setCountText] = useState(String(initial?.count ?? 1));
  const setCount = (n: number) => { setCountRaw(n); setCountText(String(n)); };
  /** Escolha do cliente; o padrão é "valor da parcela" (o total é calculado). À vista, a parcela é o próprio total. */
  const [chosenMode, setChosenMode] = useState<AmountMode | null>(initial?.mode ?? null);
  const [bankName, setBankName] = useState(edit?.bill.bankName ?? '');
  const [boletoLine, setBoletoLine] = useState(edit?.bill.boletoLine ?? '');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [listing, setListing] = useState<Installment | null>(null);
  const [reopening, setReopening] = useState<Installment | null>(null);
  const [viewing, setViewing] = useState<number | null>(null);
  const mode: AmountMode = count > 1 ? chosenMode ?? 'parcela' : 'total';
  /** Total esperado da conta (parcela × nº de parcelas, ou o total digitado). */
  const total = amount == null ? null : mode === 'parcela' ? amount * count : amount;
  const [firstDue, setFirstDue] = useState(initial?.firstDue || todayISO());
  const [showBoleto, setShowBoleto] = useState(startWithBoleto);
  const [boleto, setBoleto] = useState<BoletoInfo | null>(null);
  const [preview, setPreview] = useState<EditDraft[] | null>(null);
  /** Plano igual ao salvo: na edição, mantém os valores e datas ajustados à mão em cada parcela. */
  const unchangedPlan = !!initial && amount === initial.amountCents && count === initial.count && firstDue === initial.firstDue && mode === initial.mode;
  const [error, setError] = useState('');
  /** 2.3.0: "Repete todo mês" (ex.: aluguel). Na edição, vem da conta (não troca o tipo de uma conta existente). */
  const [recurring, setRecurring] = useState(isRecurring(edit?.bill));
  const [recDay, setRecDay] = useState(edit?.bill.recurringDay ?? (edit?.bill.recurringStart ? Number(edit.bill.recurringStart.slice(8, 10)) : 1));
  const [confirmStop, setConfirmStop] = useState(false);
  const [removeFuture, setRemoveFuture] = useState(true);
  const [saving, setSaving] = useState(false);
  const recActive = isRecurringActive(edit?.bill);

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
    setBoletoLine(i.line);
    setBankName(i.bankName ?? i.segment ?? '');
    if (i.amountCents != null) setAmount(i.amountCents);
    if (i.dueDate) setFirstDue(i.dueDate);
    setCount(1);
    if (!description) setDescription(i.kind === 'bancario' ? `Boleto ${i.bankName}` : `Conta ${i.segment}`);
  };

  /** Conta recorrente: salva direto (os meses são gerados sozinhos até o mês seguinte). */
  const saveRecurring = async () => {
    setError('');
    if (!description.trim()) return setError('Informe a descrição.');
    if (!amount || amount <= 0) return setError('Informe o valor mensal.');
    setSaving(true);
    try {
      if (edit) {
        await saveRecurringEdit(edit.bill.id!, { description, amountCents: amount, day: recDay, category, bankName, boletoLine });
        toast('Conta mensal atualizada');
      } else {
        if (!isValidISO(firstDue)) return setError('Informe a data do vencimento.');
        await createRecurringBill({ description, amountCents: amount, firstDue, category, bankName: bankName || boleto?.bankName || boleto?.segment, boletoLine: boletoLine || boleto?.line });
        toast('Conta mensal cadastrada');
      }
      onClose();
    } catch (e: any) {
      setError(e.message);
    } finally { setSaving(false); }
  };

  const makePreview = () => {
    if (recurring) return void saveRecurring();
    setError('');
    if (!description.trim()) return setError('Informe a descrição.');
    if (!amount || amount <= 0) return setError(mode === 'total' && count > 1 ? 'Informe o valor total.' : 'Informe o valor da parcela.');
    if (!isValidISO(firstDue)) return setError('Informe a data do 1º vencimento.');
    try {
      if (!edit) return setPreview(planInstallments(mode, amount, count, firstDue));
      const drafts: InstallmentDraft[] = unchangedPlan
        ? [...edit.installments].sort((a, b) => a.number - b.number).map((i) => ({ number: i.number, total: i.total, amountCents: i.amountCents, dueDate: i.dueDate }))
        : planInstallments(mode, amount, count, firstDue);
      setPreview(mergeWithPaid(drafts, edit.installments));
    } catch (e: any) {
      setError(e.message);
    }
  };

  const save = async () => {
    if (!preview) return;
    if (preview.some((p) => !p.amountCents || p.amountCents <= 0 || !isValidISO(p.dueDate)))
      return setError('Confira os valores e datas das parcelas.');
    if (edit) {
      try {
        await saveBillEdit(edit.bill.id!, { description, category, bankName, boletoLine }, preview);
      } catch (e: any) { return setError(e.message); }
      toast('Conta atualizada');
      return onClose();
    }
    const totalCents = sumCents(preview);
    await db.transaction('rw', db.bills, db.installments, async () => {
      const billId = await db.bills.add({
        description: description.trim(), totalCents, installmentsCount: preview.length,
        boletoLine: boletoLine.trim() || boleto?.line, bankName: bankName.trim() || boleto?.bankName || boleto?.segment, category: category || undefined, createdAt: Date.now(),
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
      <>
      <Modal title="Confira as parcelas" onClose={onClose} center={false}
        footer={<>
          <button className="btn ghost" onClick={() => setPreview(null)}>Voltar</button>
          <button className="btn primary" onClick={save}>{edit ? 'Salvar alterações' : `Salvar ${preview.length > 1 ? `${preview.length} parcelas` : 'conta'}`}</button>
        </>}>
        <p className="muted">{description} · você pode ajustar valor e vencimento de cada parcela antes de salvar.{paidCount > 0 && ' As parcelas com pagamento não mudam.'}</p>
        <div className="preview-list">
          {preview.map((p, idx) => (
            p.paid ? (
              <div className="preview-row locked" key={p.number}>
                <span className="badge paid">{p.number}/{p.total}</span>
                <span>{formatBRL(p.amountCents)}</span>
                <span className="small">{formatBR(p.dueDate)} · {(() => { const e = edit?.installments.find((i) => i.number === p.number); return e && installmentStatus(e) === 'parcial' ? 'parcial' : 'paga'; })()}</span>
                {(() => { const e = edit?.installments.find((i) => i.number === p.number); return e ? (
                  <span className="locked-actions">
                    <button className="btn small" onClick={() => setListing(e)}>👁 Comprovante</button>
                    <button className="btn small outline" onClick={() => setReopening(e)}>↩ Em aberto</button>
                  </span>
                ) : null; })()}
              </div>
            ) : (
            <div className="preview-row" key={p.number}>
              <span className="badge">{p.number}/{p.total}</span>
              <MoneyInput value={p.amountCents} onChange={(c) => setPreview(preview.map((x, i) => i === idx ? { ...x, amountCents: c ?? 0 } : x))} />
              <DateInput value={p.dueDate} ariaLabel={`Vencimento parcela ${p.number}`}
                onChange={(v) => setPreview(preview.map((x, i) => i === idx ? { ...x, dueDate: v } : x))} />
            </div>
            )
          ))}
        </div>
        <p className={sum === total || (edit && unchangedPlan) ? 'ok' : 'warn'}>
          Soma das parcelas: <strong>{formatBRL(sum)}</strong>
          {total != null && sum !== total && !(edit && unchangedPlan) && <> (diferente do total {mode === 'parcela' ? `de ${count}x ${formatBRL(amount ?? 0)}` : 'informado'}, {formatBRL(total)})</>}
        </p>
        {error && <p className="error">{error}</p>}
      </Modal>
      {listing && <PaymentsDialog installment={listing} onClose={() => setListing(null)} onViewReceipt={(id) => setViewing(id)} />}
      {viewing != null && <ReceiptViewer receiptId={viewing} onClose={() => setViewing(null)} />}
      {reopening && <ReopenDialog installment={reopening} onClose={() => setReopening(null)} onDone={onClose} />}
      </>
    );
  }

  return (
    <Modal title={edit ? 'Editar conta' : 'Nova conta a pagar'} onClose={onClose} center={false}
      footer={<>
        {edit
          ? <button className="btn danger-outline" onClick={() => setConfirmDelete(true)}>🗑 Excluir</button>
          : <button className="btn ghost" onClick={onClose}>Cancelar</button>}
        <button className="btn primary" onClick={makePreview} disabled={saving}>{recurring ? (edit ? 'Salvar alterações' : 'Salvar conta mensal') : edit ? 'Revisar e salvar' : 'Ver parcelas'}</button>
      </>}>
      {edit && paidCount > 0 && !recurring && <p className="type-note"><span aria-hidden="true">ℹ️</span><span>{paidCount} parcela(s) com pagamento: valor, vencimento e comprovantes delas ficam como estão. As mudanças valem para as parcelas em aberto.</span></p>}
      {!showBoleto ? (
        <button className="btn block outline" onClick={() => setShowBoleto(true)}>🔎 Preencher com boleto (linha, câmera ou PDF)</button>
      ) : (
        <BoletoReader onRead={onBoleto} />
      )}
      <Field label="Descrição">
        <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ex.: Geladeira, Cartão, Aluguel" />
      </Field>
      {!edit ? (
        <label className="switch-row recurring-toggle">
          <span>🔁 Repete todo mês <small className="muted">(ex.: aluguel, condomínio, internet)</small></span>
          <input type="checkbox" role="switch" aria-label="Repete todo mês" checked={recurring} onChange={(e) => { setRecurring(e.target.checked); if (e.target.checked) setCount(1); }} />
        </label>
      ) : recurring && (
        <div className={`recurring-box ${recActive ? '' : 'off'}`}>
          <p><strong>🔁 Conta mensal</strong> · {recActive ? 'entra todo mês no mesmo dia.' : `recorrência desativada${edit.bill.recurringEndedAt ? ` em ${formatBR(edit.bill.recurringEndedAt)}` : ''}.`}</p>
          <p className="small muted">Mudanças no valor e no dia valem para os meses em aberto a partir deste mês e para os próximos. Meses pagos não mudam.</p>
          {recActive
            ? <button type="button" className="btn small danger-outline" onClick={() => setConfirmStop(true)}>Desativar recorrência</button>
            : <button type="button" className="btn small primary" onClick={async () => { await reactivateRecurrence(edit.bill.id!); toast('Recorrência reativada'); onClose(); }}>Reativar recorrência</button>}
        </div>
      )}
      {recurring ? (
        <>
          <div className="grid2">
            <Field label="Valor mensal">
              <MoneyInput id="valor-parcela" value={amount} onChange={setAmount} />
            </Field>
            {edit ? (
              <Field label="Vencimento (dia do mês)">
                <select value={recDay} onChange={(e) => setRecDay(Number(e.target.value))} aria-label="Dia do vencimento">
                  {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>Dia {d}</option>)}
                </select>
              </Field>
            ) : (
              <Field label="Vencimento (dia do mês)" hint="A data do 1º mês; depois, todo mês no mesmo dia">
                <DateInput value={firstDue} onChange={setFirstDue} ariaLabel="Vencimento (dia do mês)" />
              </Field>
            )}
          </div>
          <p className="total-line" aria-live="polite" data-testid="total-calculado">
            Total: <strong>{amount ? `${formatBRL(amount)} por mês` : 'R$ 0,00'}</strong>
            <small>Conta recorrente: entra todo mês no mesmo dia até você desativar.</small>
            {!edit && isValidISO(firstDue) && <small>1º vencimento {formatBR(firstDue)}, depois todo dia {Number(firstDue.slice(8, 10))}
              {Number(firstDue.slice(8, 10)) > 28 && ' (nos meses mais curtos, no último dia)'}
              {' '}· próximo: {formatBR(recurringDueDate(firstDue, Number(firstDue.slice(8, 10)), 2))}</small>}
            {edit && recDay > 28 && <small>Nos meses mais curtos, vence no último dia do mês.</small>}
          </p>
        </>
      ) : (
      <>
      <div className="grid2">
        <Field label={mode === 'total' && count > 1 ? 'Valor total' : 'Valor da parcela'}>
          <MoneyInput id="valor-parcela" value={amount} onChange={setAmount} />
        </Field>
        <Field label="Nº de parcelas">
          <input type="text" inputMode="numeric" pattern="[0-9]*" maxLength={3} value={countText} aria-label="Nº de parcelas"
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, '').slice(0, 3);
              setCountText(digits);
              const n = parseInt(digits, 10);
              if (n >= 1) setCountRaw(Math.min(MAX_PARCELAS, n));
            }}
            onBlur={() => setCount(Math.max(1, Math.min(MAX_PARCELAS, parseInt(countText, 10) || 1)))} />
        </Field>
      </div>
      <div className="chips">
        {[1, 2, 3, 6, 10, 12].map((n) => (
          <button key={n} type="button" className={`chip ${count === n ? 'on' : ''}`} onClick={() => setCount(n)}>{n === 1 ? 'À vista' : `${n}x`}</button>
        ))}
      </div>
      <p className="total-line" aria-live="polite" data-testid="total-calculado">
        Total: <strong>{total != null && total > 0 ? formatBRL(perInstallment ? sumCents(perInstallment) : total) : 'R$ 0,00'}</strong>
        {perInstallment && count > 1 && <small>{count}x de {formatBRL(perInstallment[0].amountCents)}
          {perInstallment[count - 1].amountCents !== perInstallment[0].amountCents && <> (última {formatBRL(perInstallment[count - 1].amountCents)})</>}
          {' '}= {formatBRL(sumCents(perInstallment))}</small>}
        {count <= 1 && <small>Parcela única: o valor da parcela é o total.</small>}
      </p>
      {count > 1 && (
        <button type="button" className="link-discreet" onClick={() => switchMode(mode === 'parcela' ? 'total' : 'parcela')}>
          {mode === 'parcela' ? 'Prefiro informar o valor total' : 'Voltar a informar o valor da parcela'}
        </button>
      )}
      <Field label="1º vencimento">
        <DateInput value={firstDue} onChange={setFirstDue} />
      </Field>
      </>
      )}
      <Field label="Categoria (opcional)" hint="Usada no limite de gastos por categoria">
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Categoria">
          <option value="">Sem categoria</option>
          {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </Field>
      <div className="grid2">
        <Field label="Banco / empresa (opcional)">
          <input value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="Ex.: Banco do Brasil" />
        </Field>
        <Field label="Linha digitável (opcional)">
          <input value={boletoLine} inputMode="numeric" onChange={(e) => setBoletoLine(e.target.value)} placeholder="Números do boleto" />
        </Field>
      </div>
      {perInstallment && !recurring && (
        <p className="muted bill-summary small">
          {count > 1
            ? <>1º vencimento {formatBR(perInstallment[0].dueDate)}, última em {formatBR(perInstallment[count - 1].dueDate)}</>
            : <>Conta avulsa vencendo em {formatBR(firstDue)}</>}
        </p>
      )}
      {error && <p className="error">{error}</p>}
      {confirmStop && edit && (
        <ConfirmDialog title="Desativar a recorrência?" confirmLabel="Desativar" onCancel={() => setConfirmStop(false)}
          onConfirm={async () => {
            const n = await deactivateRecurrence(edit.bill.id!, { removeFutureUnpaid: removeFuture });
            toast(n ? `Recorrência desativada · ${n} mês(es) futuro(s) removido(s)` : 'Recorrência desativada');
            onClose();
          }}>
          <p><strong>{edit.bill.description}</strong> para de entrar nos próximos meses. Os meses já pagos e os comprovantes continuam guardados.</p>
          <label className="switch-row">
            <span>Apagar também os meses futuros que ainda não foram pagos</span>
            <input type="checkbox" checked={removeFuture} onChange={(e) => setRemoveFuture(e.target.checked)} />
          </label>
          <p className="small muted">Você pode reativar quando quiser: ela volta a entrar a partir do mês atual.</p>
        </ConfirmDialog>
      )}
      {confirmDelete && edit && (
        <ConfirmDialog title="Excluir esta conta?" confirmLabel="Excluir conta" onCancel={() => setConfirmDelete(false)}
          onConfirm={async () => { await deleteBill(edit.bill.id!); toast('Conta excluída'); onClose(); }}>
          <p><strong>{edit.bill.description}</strong>, com {edit.installments.length > 1 ? `as ${edit.installments.length} parcelas` : 'a parcela'} e os comprovantes anexados, {isRecurring(edit.bill) ? ' (todos os meses já gerados)' : ''} será apagada deste aparelho. Isso não pode ser desfeito.</p>
        </ConfirmDialog>
      )}
    </Modal>
  );
}
