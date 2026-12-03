import { useEffect, useState } from 'react';
import { get, post } from '../lib/api';
import { Modal, toast } from './ui';

/** Resposta de POST /alertas/whatsapp/permitir: código + link wa.me com a mensagem pronta. */
export interface PermitResponse { code: string; link: string; expiresAt: string }

/** Abre a conversa com o número do Kofre já com a mensagem do código (o cliente só toca em Enviar). */
export async function openWhatsAppPermission(): Promise<PermitResponse> {
  // Janela aberta antes do await: o navegador do celular não bloqueia como pop-up.
  const w = window.open('', '_blank');
  try {
    const r = await post<PermitResponse>('/alertas/whatsapp/permitir');
    if (w && !w.closed) w.location.href = r.link; else window.location.href = r.link;
    return r;
  } catch (e) {
    try { w?.close(); } catch { /* ok */ }
    throw e;
  }
}

/**
 * 2.6.0 — Pop-up "Receber avisos no WhatsApp?" para quem ainda não permitiu (o servidor decide quem é elegível:
 * WhatsApp do Kofre conectado, sem permissão, sem "Agora não" nos últimos 7 dias, sem SAIR). Espera outros
 * pop-ups (Novidades) fecharem para não empilhar.
 */
export function WhatsAppInvite({ enabled }: { enabled: boolean }) {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!enabled || !navigator.onLine) return;
    let alive = true;
    let timer: number | undefined;
    get<{ eligible: boolean }>('/alertas/whatsapp/convite').then((r) => {
      if (!alive || !r.eligible) return;
      let tries = 0;
      const tryShow = () => {
        if (!alive) return;
        if (document.querySelector('.overlay') && tries++ < 60) { timer = window.setTimeout(tryShow, 2000); return; }
        setShow(true);
      };
      timer = window.setTimeout(tryShow, 1500);
    }).catch(() => undefined);
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [enabled]);

  if (!show) return null;
  const later = () => { post('/alertas/whatsapp/convite/dispensar').catch(() => undefined); setShow(false); };
  const allow = async () => {
    setBusy(true); setError('');
    try {
      await openWhatsAppPermission();
      setShow(false);
      toast('Toque em Enviar no WhatsApp para confirmar');
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Receber avisos no WhatsApp?" onClose={later}
      footer={<div className="row gap">
        <button className="btn primary grow" disabled={busy} onClick={allow}>{busy ? 'Abrindo…' : 'Permitir no WhatsApp'}</button>
        <button className="btn grow" disabled={busy} onClick={later}>Agora não</button>
      </div>}>
      <p>O Kofre pode avisar você no WhatsApp quando uma conta estiver perto de vencer, quando chegar um boleto novo e quando o limite de gastos estiver acabando.</p>
      <p className="small muted">Ao tocar em “Permitir no WhatsApp”, a conversa com o Kofre abre com uma mensagem pronta: é só enviar. Para parar quando quiser, responda SAIR.</p>
      {error && <div className="alert err" role="alert">{error}</div>}
    </Modal>
  );
}
