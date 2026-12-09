import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Installment, type Payment } from '../lib/db';
import { addPayment, deletePayment, reopenInstallment, paidCentsOf, paymentsOf, payRemaining, remainingCents } from '../lib/payments';
import { formatBRL } from '../lib/money';
import { normalizeReceiptFile } from '../lib/receipts';
import { formatBR, isValidISO, todayISO } from '../lib/dates';
import { ConfirmDialog, DateInput, Field, Modal, MoneyInput, toast } from './ui';

/**
 * "Pagar" (mode total: quita o restante) ou "Pago parcial" (valor > 0 e ≤ restante).
 * Data padrão hoje (America/Sao_Paulo); comprovante opcional, mas incentivado.
 */
export function PayDialog({ installment, mode = 'total', onClose }: { installment: Installment; mode?: 'total' | 'parcial'; onClose: () => void }) {
  const it = useLiveQuery(() => db.installments.get(installment.id!), [installment.id]) ?? installment;
  const resto = remainingCents(it);
  const [amount, setAmount] = useState<number | null>(null);
  const [date, setDate] = useState(todayISO());
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const camRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const parcial = mode === 'parcial';

  useEffect(() => {
    if (!file || !/^image\/(jpeg|png|webp|gif|avif|bmp)$/.test(file.type)) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const [checking, setChecking] = useState(false);
  // 2.11.0: valida na hora (tipo pelos bytes; no Android o arquivo pode vir sem extensão e sem tipo) e guarda o
  // arquivo já com o tipo certo. Se não servir, o erro aparece e o anexo anterior não fica "meio escolhido".
  const pick = async (f?: File | null) => {
    setError('');
    if (!f) return;
    setChecking(true);
    try { setFile(await normalizeReceiptFile(f)); }
    catch (e: any) { setFile(null); setError(e?.message || 'Não foi possível anexar este arquivo.'); }
    finally { setChecking(false); }
  };
  const overLimit = parcial && amount != null && amount > resto;

  const confirm = async () => {
    setError('');
    if (checking) return setError('Aguarde: conferindo o comprovante…');
    if (!isValidISO(date)) return setError('Informe a data do pagamento.');
    if (parcial && (!amount || amount <= 0)) return setError('Informe o valor pago (maior que zero).');
    if (overLimit) return setError(`O valor passa do que falta pagar (${formatBRL(resto)}).`);
    setBusy(true);
    try {
      const valor = parcial ? amount! : resto;
      if (parcial) await addPayment(it.id!, { amountCents: valor, date, file });
      else await payRemaining(it.id!, { date, file });
      // Fecha na hora, sem nova leitura do banco (a tela se atualiza sozinha em seguida).
      onClose();
      const falta = resto - valor;
      toast(falta <= 0 ? 'Parcela paga ✔' : `Pagamento parcial registrado · falta ${formatBRL(falta)}`);
    } catch (e: any) {
      setError(e.message || 'Não foi possível salvar.');
      setBusy(false);
    }
  };

  return (
    <Modal title={parcial ? 'Pagamento parcial' : 'Pagar parcela'} onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={busy || checking || resto <= 0} onClick={confirm}>
          {busy ? 'Salvando…' : parcial ? 'Registrar pagamento' : `Pagar ${formatBRL(resto)}`}
        </button>
      </>}>
      <p className="pay-summary">
        <strong>{it.description}</strong>
        {it.total > 1 && <> — parcela {it.number}/{it.total}</>}<br />
        {formatBRL(it.amountCents)} · vence {formatBR(it.dueDate)}
        {paidCentsOf(it) > 0 && <><br /><span className="small">Já pago {formatBRL(paidCentsOf(it))} · falta <strong>{formatBRL(resto)}</strong></span></>}
      </p>
      {parcial && (
        <Field label="Valor pago agora" hint={`Até ${formatBRL(resto)} (o que falta desta parcela)`}>
          <MoneyInput value={amount} onChange={setAmount} autoFocus />
        </Field>
      )}
      {overLimit && <p className="error">O valor passa do que falta pagar ({formatBRL(resto)}).</p>}
      <Field label="Data do pagamento">
        <DateInput value={date} onChange={setDate} ariaLabel="Data do pagamento" />
      </Field>
      <p className="field-label">Comprovante <span className="muted small">(opcional, mas recomendado)</span></p>
      <div className="row gap">
        <button className="btn" onClick={() => camRef.current?.click()}>📷 Tirar foto</button>
        <button className="btn" onClick={() => fileRef.current?.click()}>📎 Foto ou PDF</button>
      </div>
      <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={fileRef} type="file" accept="image/*,application/pdf,.pdf,.jpg,.jpeg,.png,.webp,.heic,.heif" hidden data-testid="comprovante-arquivo" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} />
      {checking && <p className="small muted">Conferindo o arquivo…</p>}
      {file && (
        <div className="attach">
          {preview ? <img src={preview} alt="Prévia do comprovante" /> : <span className="pdf-chip">📄 {file.name}</span>}
          <button className="link" onClick={() => setFile(null)}>remover</button>
        </div>
      )}
      {!file && <p className="hint-box">Anexe o comprovante: ele fica guardado só neste aparelho e você pode ver quando quiser em “Comprovantes”.</p>}
      {error && <p className="error">{error}</p>}
    </Modal>
  );
}

/** Miniatura do comprovante (imagem) ou selo de PDF. */
function ReceiptThumb({ receiptId, onOpen }: { receiptId: number; onOpen: () => void }) {
  const r = useLiveQuery(() => db.receipts.get(receiptId), [receiptId]);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!r || !r.mime.startsWith('image/')) { setUrl(null); return; }
    const u = URL.createObjectURL(r.blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [r]);
  if (!r) return <span className="thumb empty">—</span>;
  return (
    <button className="thumb" onClick={onOpen} aria-label="Abrir comprovante em tela cheia">
      {url ? <img src={url} alt="Comprovante" /> : <span>📄<small>PDF</small></span>}
    </button>
  );
}

/** Baixa ou compartilha o comprovante (compartilhar quando o aparelho permite). */
async function shareOrDownload(receiptId: number) {
  const r = await db.receipts.get(receiptId);
  if (!r) return;
  const f = new File([r.blob], r.name, { type: r.mime });
  try {
    if (navigator.canShare?.({ files: [f] })) { await navigator.share({ files: [f], title: 'Comprovante' }); return; }
  } catch (e: any) {
    if (e?.name === 'AbortError') return;
  }
  const url = URL.createObjectURL(r.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = r.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** "Comprovantes": todos os pagamentos da parcela, total pago, restante e exclusão com confirmação. */
export function PaymentsDialog({ installment, onClose, onViewReceipt }: { installment: Installment; onClose: () => void; onViewReceipt: (id: number) => void }) {
  const it = useLiveQuery(() => db.installments.get(installment.id!), [installment.id]) ?? installment;
  const pays = useLiveQuery(() => paymentsOf(installment.id!), [installment.id]);
  const [removing, setRemoving] = useState<Payment | null>(null);
  const [reopening, setReopening] = useState(false);
  const pago = Math.min(it.amountCents, paidCentsOf(it));
  const resto = remainingCents(it);
  return (
    <Modal title="Comprovantes" onClose={onClose}
      footer={<>
        {paidCentsOf(it) > 0 && <button className="btn outline" onClick={() => setReopening(true)}>↩ Voltar para em aberto</button>}
        <button className="btn primary" onClick={onClose}>Fechar</button>
      </>}>
      <p className="pay-summary">
        <strong>{it.description}</strong>{it.total > 1 && <> — parcela {it.number}/{it.total}</>}<br />
        {formatBRL(it.amountCents)} · vence {formatBR(it.dueDate)}
      </p>
      <div className="pay-totals">
        <div><span>Total pago</span><strong className="pos">{formatBRL(pago)}</strong></div>
        <div><span>Restante</span><strong className={resto ? 'neg' : 'pos'}>{resto ? formatBRL(resto) : 'Quitada ✔'}</strong></div>
      </div>
      {!pays ? <p className="muted">Carregando…</p> : pays.length === 0 ? (
        <p className="empty">Nenhum pagamento lançado nesta parcela ainda.</p>
      ) : (
        <ul className="list pay-list">
          {pays.map((p, k) => (
            <li key={p.id} className="pay-item">
              {p.receiptId != null ? <ReceiptThumb receiptId={p.receiptId} onOpen={() => onViewReceipt(p.receiptId!)} /> : <span className="thumb empty" title="Sem comprovante">sem<br />anexo</span>}
              <div className="item-main">
                <span className="item-title">{formatBRL(p.amountCents)} <small>· {k + 1}º pagamento</small></span>
                <span className="item-sub">Pago em {formatBR(p.date)}</span>
                <span className="pay-links">
                  {p.receiptId != null && <button className="link small" onClick={() => onViewReceipt(p.receiptId!)}>Abrir</button>}
                  {p.receiptId != null && <button className="link small" onClick={() => shareOrDownload(p.receiptId!)}>Baixar/compartilhar</button>}
                  <button className="link small danger" onClick={() => setRemoving(p)}>Excluir</button>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {reopening && <ReopenDialog installment={it} onClose={() => setReopening(false)} />}
      {removing && (
        <ConfirmDialog title="Excluir este pagamento?" confirmLabel="Excluir pagamento" onCancel={() => setRemoving(null)}
          onConfirm={async () => { await deletePayment(removing.id!); setRemoving(null); toast('Pagamento excluído'); }}>
          <p>O pagamento de <strong>{formatBRL(removing.amountCents)}</strong> em {formatBR(removing.date)}{removing.receiptId != null ? ' e o comprovante dele serão apagados' : ' será apagado'}. O status da parcela é recalculado.</p>
        </ConfirmDialog>
      )}
    </Modal>
  );
}

/** Comprovante em tela cheia, com baixar/compartilhar. */
export function ReceiptViewer({ receiptId, onClose }: { receiptId: number; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [mime, setMime] = useState('');
  const [name, setName] = useState('');
  const [elsewhere, setElsewhere] = useState(false);
  useEffect(() => {
    let u: string | null = null;
    db.receipts.get(receiptId).then((r) => {
      if (!r) return;
      // 2.4.0: comprovante grande lançado em outro aparelho do compartilhamento (o arquivo ficou lá).
      if (r.localOnly && !r.blob?.size) { setElsewhere(true); setName(r.name); return; }
      u = URL.createObjectURL(r.blob);
      setUrl(u);
      setMime(r.mime);
      setName(r.name);
    });
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [receiptId]);
  return (
    <Modal title="Comprovante" onClose={onClose} full
      footer={url && <>
        <a className="btn" href={url} download={name}>Baixar</a>
        <button className="btn primary" onClick={() => shareOrDownload(receiptId)}>Compartilhar</button>
      </>}>
      {elsewhere && <p className="type-note"><span aria-hidden="true">📱</span><span>O comprovante <strong>{name}</strong> é maior que 1,5 MB e ficou só no aparelho de quem lançou o pagamento. Peça para essa pessoa abrir ou compartilhar.</span></p>}
      {!url && !elsewhere && <p className="muted">Carregando…</p>}
      {url && mime.startsWith('image/') && <img className="receipt-img" src={url} alt="Comprovante" />}
      {url && mime === 'application/pdf' && (
        <>
          <iframe className="receipt-pdf" src={url} title={name} />
          <p><a className="btn" href={url} target="_blank" rel="noreferrer">📄 Abrir PDF ({name})</a></p>
        </>
      )}
    </Modal>
  );
}

/** Confirmação de "Voltar para em aberto": apaga os pagamentos e comprovantes da parcela. */
export function ReopenDialog({ installment, onClose, onDone }: { installment: Installment; onClose: () => void; onDone?: () => void }) {
  return (
    <ConfirmDialog title="Voltar parcela para em aberto?" confirmLabel="Voltar para em aberto" onCancel={onClose}
      onConfirm={async () => {
        await reopenInstallment(installment.id!);
        onClose();
        toast(`Parcela ${installment.number}/${installment.total} voltou para em aberto`);
        onDone?.();
      }}>
      <p><strong>{installment.description}</strong>{installment.total > 1 && <> — parcela {installment.number}/{installment.total}</>}</p>
      <p>Os pagamentos lançados ({formatBRL(paidCentsOf(installment))}) e os comprovantes desta parcela serão apagados, e ela volta a ficar em aberto.</p>
    </ConfirmDialog>
  );
}
