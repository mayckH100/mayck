import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AuthGate } from './auth/AuthGate';
import './styles.css';

// Guarda o convite de instalação do Chrome (chega cedo, antes das telas montarem) para o botão "Instalar o app".
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  (window as any).__kofreInstall = e;
  window.dispatchEvent(new Event('kofre-installable'));
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AuthGate>
      <App />
    </AuthGate>
  </React.StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      /* sem SW o app funciona normalmente, só não fica offline */
    });
  });
}
