import { exportBackup } from './backup';
import { setSetting } from './db';
import { todayISO } from './dates';

/** Gera e baixa o arquivo de backup (sempre disponível, mesmo com a assinatura vencida). */
export async function downloadBackup() {
  const json = await exportBackup();
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `minha-caixa-kofre-backup-${todayISO()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  await setSetting('lastBackup', Date.now());
}
