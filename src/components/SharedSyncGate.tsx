import { useEffect, useState } from 'react';
import type { Me } from '../lib/session';
import { currentGroup, hasLocalData, joinGroup, leaveGroup, startSharedSync, stopSharedSync, syncShared } from '../lib/shared';
import { downloadBackup } from '../lib/download';
import { Modal, toast } from './ui';

/**
 * 2.4.0 — liga a sincronização do compartilhamento quando a conta está em um grupo. Na primeira vez em um
 * aparelho que já tem dados, pergunta o que fazer com eles (juntar ou substituir). Sem grupo, nada sai do aparelho.
 */
export function SharedSyncGate({ me, offline, onGone }: { me: Me; offline: boolean; onGone: () => void }) {
  const hh = me.household ?? null;
  const [ask, setAsk] = useState<{ id: string; ownerName: string | null; role: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancel = false;
    (async () => {
      if (offline) return;
      if (!hh) {
        if (await currentGroup()) await leaveGroup();
        else stopSharedSync();
        return;
      }
      const g = await currentGroup();
      if (cancel) return;
      if (g === hh.id) { startSharedSync(hh.id, onGone); return; }
      if (await hasLocalData()) setAsk({ id: hh.id, ownerName: hh.ownerName, role: hh.role });
      else { await joinGroup(hh.id, 'juntar'); startSharedSync(hh.id, onGone); }
    })().catch(() => undefined);
    return () => { cancel = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hh?.id, offline]);

  useEffect(() => () => stopSharedSync(), []);

  if (!ask) return null;
  const choose = async (mode: 'juntar' | 'substituir') => {
    setBusy(true);
    try {
      await joinGroup(ask.id, mode);
      startSharedSync(ask.id, onGone);
      await syncShared();
      toast(mode === 'juntar' ? 'Pronto! Seus dados foram juntados ao controle compartilhado.' : 'Pronto! Este aparelho agora mostra o controle compartilhado.');
      setAsk(null);
    } finally { setBusy(false); }
  };
  const who = ask.role === 'dono' ? 'o seu controle compartilhado' : `o controle compartilhado${ask.ownerName ? ` de ${ask.ownerName}` : ''}`;
  return (
    <Modal title="Dados deste aparelho">
      <p>Esta conta usa {who}, mas este aparelho já tem contas ou rendas lançadas. O que fazer com elas?</p>
      <div className="stack">
        <button className="btn primary block" disabled={busy} onClick={() => choose('juntar')}>Juntar com o compartilhado</button>
        <p className="small muted">As contas e rendas deste aparelho passam a aparecer para todo o grupo.</p>
        <button className="btn outline block" disabled={busy} onClick={() => choose('substituir')}>Usar só o compartilhado</button>
        <p className="small muted">Apaga as contas e rendas deste aparelho e mostra só as do grupo. Se quiser guardar, exporte o backup antes.</p>
        <button className="link" disabled={busy} onClick={() => downloadBackup()}>⬇ Exportar backup antes</button>
      </div>
    </Modal>
  );
}
