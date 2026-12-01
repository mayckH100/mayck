import { useEffect, useState } from 'react';
import { Modal } from './ui';

/**
 * Botão "Instalar o app" (2.2.3). No Android/Chrome usa o convite nativo (beforeinstallprompt), capturado logo no início
 * em main.tsx. Sem convite (iPhone, outro navegador, ou já recusado), mostra o passo a passo. Some quando já está instalado.
 */
type BIP = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
declare global { interface Window { __kofreInstall?: BIP | null } }

const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

export function InstallButton({ variant = 'card' }: { variant?: 'card' | 'row' }) {
  const [evt, setEvt] = useState<BIP | null>(window.__kofreInstall ?? null);
  const [installed, setInstalled] = useState(isStandalone());
  const [help, setHelp] = useState(false);

  useEffect(() => {
    const onBip = () => setEvt(window.__kofreInstall ?? null);
    const onDone = () => { setInstalled(true); setEvt(null); };
    window.addEventListener('kofre-installable', onBip);
    window.addEventListener('appinstalled', onDone);
    return () => { window.removeEventListener('kofre-installable', onBip); window.removeEventListener('appinstalled', onDone); };
  }, []);

  if (installed) return null;

  const install = async () => {
    if (!evt) return setHelp(true);
    await evt.prompt();
    const { outcome } = await evt.userChoice;
    window.__kofreInstall = null;
    setEvt(null);
    if (outcome === 'accepted') setInstalled(true);
  };

  return (
    <>
      {variant === 'card' ? (
        <div className="card install-card">
          <div>
            <strong>Instale o Minha Caixa Kofre</strong>
            <p className="muted small">Abra direto pelo ícone na tela do celular, como um aplicativo.</p>
          </div>
          <button className="btn primary" onClick={install}>📲 Instalar o app</button>
        </div>
      ) : (
        <button className="btn block primary" onClick={install}>📲 Instalar o app</button>
      )}
      {help && (
        <Modal title="Instalar o app" onClose={() => setHelp(false)}
          footer={<button className="btn primary" onClick={() => setHelp(false)}>Entendi</button>}>
          {isIOS() ? (
            <ol className="steps">
              <li>Abra este site no <strong>Safari</strong>.</li>
              <li>Toque em <strong>Compartilhar</strong> (quadrado com a seta para cima).</li>
              <li>Escolha <strong>Adicionar à Tela de Início</strong> e toque em <strong>Adicionar</strong>.</li>
            </ol>
          ) : (
            <ol className="steps">
              <li>Abra este site no <strong>Google Chrome</strong>.</li>
              <li>Toque nos <strong>3 pontinhos ⋮</strong> no canto de cima.</li>
              <li>Toque em <strong>Instalar app</strong> (ou <strong>Adicionar à tela inicial</strong> → <strong>Instalar</strong>).</li>
              <li>O ícone do Kofre aparece na tela do celular, junto com os outros apps.</li>
            </ol>
          )}
        </Modal>
      )}
    </>
  );
}
