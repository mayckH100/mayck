import { useEffect, useState } from 'react';
import { get, post } from '../lib/api';
import { Modal } from './ui';

interface Novidade { id: string; title: string; body: string; linkUrl: string | null; linkLabel: string | null }

/**
 * Pop-up das Novidades publicadas no Painel Master. Marca "visto" ao exibir e "fechado" ao fechar
 * (aí não aparece mais). Busca uma vez por sessão do app, só on-line.
 */
export function NovidadesPopup({ enabled }: { enabled: boolean }) {
  const [queue, setQueue] = useState<Novidade[]>([]);

  useEffect(() => {
    if (!enabled || !navigator.onLine) return;
    let alive = true;
    get<{ items: Novidade[] }>('/novidades').then((r) => { if (alive) setQueue(r.items); }).catch(() => undefined);
    return () => { alive = false; };
  }, [enabled]);

  const current = queue[0];
  useEffect(() => {
    if (current) post(`/novidades/${current.id}/visto`, { dismiss: false }).catch(() => undefined);
  }, [current?.id]);

  if (!current) return null;
  const close = () => {
    post(`/novidades/${current.id}/visto`, { dismiss: true }).catch(() => undefined);
    setQueue((q) => q.slice(1));
  };
  const external = current.linkUrl?.startsWith('https://');
  return (
    <Modal title={current.title} onClose={close}
      footer={<div className="row gap">
        {current.linkUrl && <a className="btn primary grow" href={current.linkUrl} target={external ? '_blank' : undefined} rel={external ? 'noopener noreferrer' : undefined} onClick={close}>{current.linkLabel || 'Saiba mais'}</a>}
        <button className="btn grow" onClick={close}>{queue.length > 1 ? 'Próxima' : 'Entendi'}</button>
      </div>}>
      <p className="novidade-body">{current.body}</p>
    </Modal>
  );
}
