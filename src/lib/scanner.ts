/** Leitura de código de barras (ITF / Interleaved 2 of 5, usado nos boletos) pela câmera, com ZXing. */
export interface ScanHandle {
  stop: () => void;
}

export async function startBarcodeScan(
  video: HTMLVideoElement,
  onResult: (digits: string) => void,
  onError: (msg: string) => void,
): Promise<ScanHandle> {
  const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
    import('@zxing/browser'),
    import('@zxing/library'),
  ]);
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.ITF]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  const reader = new BrowserMultiFormatReader(hints);
  try {
    const controls = await reader.decodeFromConstraints(
      { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } },
      video,
      (result) => {
        if (!result) return;
        const digits = result.getText().replace(/\D/g, '');
        if (digits.length === 44) onResult(digits);
      },
    );
    return { stop: () => controls.stop() };
  } catch (e: any) {
    onError(
      e?.name === 'NotAllowedError'
        ? 'Permissão da câmera negada. Libere a câmera nas configurações do navegador.'
        : 'Não foi possível abrir a câmera neste aparelho.',
    );
    return { stop: () => {} };
  }
}
