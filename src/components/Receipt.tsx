import { useEffect, useRef, useState } from 'react';
import { db, type Installment } from '../lib/db';
import { payInstallment } from '../lib/receipts';
import { formatBRL } from '../lib/money';
import { formatBR } from '../lib/dates';
import { Modal, toast } from './ui';

/** Baixa de pagamento: só confirma com comprovante anexado. */
export function PayDialog({ installment, onClose }: { installment: Installment; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const camRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!file || !file.type.startsWith('image/')) { setPreview(null); return; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const pick = (f?: File | null) => { setError(''); if (f) setFile(f); };

  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      await payInstallment(installment.id!, file);
      toast('Pagamento registrado com comprovante ✔');
      onClose();
    } catch (e: any) {
      setError(e.message || 'Não foi possível salvar.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Registrar pagamento" onClose={onClose}
      footer={<>
        <button className="btn ghost" onClick={onClose}>Cancelar</button>
        <button className="btn primary" disabled={!file || busy} onClick={confirm}>{busy ? 'Salvando…' : 'Confirmar pagamento'}</button>
      </>}>
      <p className="pay-summary">
        <strong>{installment.description}</strong>
        {installment.total > 1 && <> — parcela {installment.number}/{installment.total}</>}<br />
        {formatBRL(installment.amountCents)} · vence {formatBR(installment.dueDate)}
      </p>
      <p className="muted">O comprovante é obrigatório para dar baixa. Ele fica guardado só neste aparelho.</p>
      <div className="row gap">
        <button className="btn" onClick={() => camRef.current?.click()}>📷 Tirar foto</button>
        <button className="btn" onClick={() => fileRef.current?.click()}>📎 Escolher arquivo</button>
      </div>
      <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={(e) => pick(e.target.files?.[0])} />
      <input ref={fileRef} type="file" accept="image/*,application/pdf" hidden onChange={(e) => pick(e.target.files?.[0])} />
      {file && (
        <div className="attach">
          {preview ? <img src={preview} alt="Prévia do comprovante" /> : <span className="pdf-chip">📄 {file.name}</span>}
          <button className="link" onClick={() => setFile(null)}>remover</button>
        </div>
      )}
      {!file && <p className="warn">Nenhum comprovante anexado.</p>}
      {error && <p className="error">{error}</p>}
    </Modal>
  );
}

export function ReceiptViewer({ receiptId, onClose }: { receiptId: number; onClose: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [mime, setMime] = useState('');
  const [name, setName] = useState('');
  useEffect(() => {
    let u: string | null = null;
    db.receipts.get(receiptId).then((r) => {
      if (!r) return;
      u = URL.createObjectURL(r.blob);
      setUrl(u);
      setMime(r.mime);
      setName(r.name);
    });
    return () => { if (u) URL.revokeObjectURL(u); };
  }, [receiptId]);
  return (
    <Modal title="Comprovante" onClose={onClose}
      footer={url && <a className="btn primary" href={url} download={name}>Baixar</a>}>
      {!url && <p className="muted">Carregando…</p>}
      {url && mime.startsWith('image/') && <img className="receipt-img" src={url} alt="Comprovante" />}
      {url && mime === 'application/pdf' && (
        <p><a className="btn" href={url} target="_blank" rel="noreferrer">📄 Abrir PDF ({name})</a></p>
      )}
    </Modal>
  );
}
