import { useEffect, useRef, useState } from 'react';
import { BoletoError, parseBoleto, type BoletoInfo } from '../lib/boleto';
import { formatBRL } from '../lib/money';
import { formatBR } from '../lib/dates';
import { Field } from './ui';

/** Leitura de boleto: digitar/colar linha, câmera (código de barras) ou PDF. Tudo local. */
export function BoletoReader({ onRead }: { onRead: (info: BoletoInfo) => void }) {
  const [line, setLine] = useState('');
  const [info, setInfo] = useState<BoletoInfo | null>(null);
  const [error, setError] = useState('');
  const [scanning, setScanning] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const pdfRef = useRef<HTMLInputElement>(null);

  const tryParse = (value: string) => {
    setError('');
    setInfo(null);
    const digits = value.replace(/\D/g, '');
    if (!digits) return;
    try {
      const i = parseBoleto(digits);
      setInfo(i);
      setLine(i.formatted);
      onRead(i);
    } catch (e) {
      setError(e instanceof BoletoError ? e.message : 'Não foi possível ler este boleto.');
    }
  };

  const onPdf = async (file?: File) => {
    if (!file) return;
    setPdfBusy(true);
    setError('');
    try {
      const { readBoletoFromPdf } = await import('../lib/pdfBoleto');
      const i = await readBoletoFromPdf(file);
      if (!i) {
        setError('Não encontrei a linha digitável neste PDF (pode ser uma imagem escaneada). Digite ou cole a linha abaixo.');
      } else {
        setInfo(i);
        setLine(i.formatted);
        onRead(i);
      }
    } catch {
      setError('Não consegui abrir este PDF. Digite ou cole a linha digitável.');
    } finally {
      setPdfBusy(false);
    }
  };

  return (
    <div className="boleto-reader">
      <Field label="Linha digitável ou código de barras" hint="47 dígitos (boleto bancário) ou 48 (água, luz, tributos).">
        <textarea rows={2} inputMode="numeric" placeholder="Cole ou digite os números do boleto" value={line}
          onChange={(e) => { setLine(e.target.value); const d = e.target.value.replace(/\D/g, ''); if ([44, 47, 48].includes(d.length)) tryParse(d); else { setInfo(null); setError(''); } }}
          onBlur={() => line && !info && tryParse(line)} />
      </Field>
      <div className="row gap wrap">
        <button type="button" className="btn small" onClick={() => tryParse(line)}>Ler linha</button>
        <button type="button" className="btn small" onClick={() => setScanning(true)}>📷 Ler código de barras</button>
        <button type="button" className="btn small" disabled={pdfBusy} onClick={() => pdfRef.current?.click()}>{pdfBusy ? 'Lendo PDF…' : '📄 Enviar PDF do boleto'}</button>
        <input ref={pdfRef} type="file" accept="application/pdf" hidden onChange={(e) => { onPdf(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {error && <p className="error">{error}</p>}
      {info && (
        <div className="boleto-ok">
          <strong>✔ Boleto válido</strong>
          <span>{info.kind === 'bancario' ? info.bankName : `Convênio · ${info.segment}`}</span>
          <span>Valor: {info.amountCents != null ? formatBRL(info.amountCents) : 'não informado no código'}</span>
          <span>Vencimento: {info.dueDate ? formatBR(info.dueDate) + (info.dueDateEstimated ? ' (estimado, confira)' : '') : 'não informado no código'}</span>
        </div>
      )}
      {scanning && <Scanner onClose={() => setScanning(false)} onDigits={(d) => { setScanning(false); tryParse(d); }} />}
    </div>
  );
}

function Scanner({ onClose, onDigits }: { onClose: () => void; onDigits: (d: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let handle: { stop: () => void } | null = null;
    let cancelled = false;
    import('../lib/scanner').then(({ startBarcodeScan }) =>
      startBarcodeScan(videoRef.current!, (d) => { handle?.stop(); onDigits(d); }, setErr).then((h) => {
        if (cancelled) h.stop(); else handle = h;
      }),
    );
    return () => { cancelled = true; handle?.stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="overlay center">
      <div className="modal scanner">
        <div className="modal-head"><h2>Aponte para o código de barras</h2><button className="icon-btn" onClick={onClose} aria-label="Fechar">✕</button></div>
        <div className="modal-body">
          <div className="video-wrap"><video ref={videoRef} playsInline muted /><div className="scan-line" /></div>
          <p className="muted">Deixe o celular deitado (na horizontal), com o código inteiro e bem iluminado.</p>
          {err && <p className="error">{err}</p>}
        </div>
      </div>
    </div>
  );
}
