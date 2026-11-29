import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getSetting, setSetting } from '../lib/db';
import { exportBackup, importBackup } from '../lib/backup';
import { todayISO } from '../lib/dates';
import { toast } from '../components/ui';

export function More({ onComingSoon }: { onComingSoon: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const types = useLiveQuery(() => db.incomeTypes.toArray(), []) ?? [];
  const notifOn = useLiveQuery(() => getSetting('notifications', false), []);
  const [newType, setNewType] = useState('');

  const doExport = async () => {
    setBusy(true);
    try {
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
      toast('Backup gerado. Guarde o arquivo em local seguro (ex.: Google Drive).');
    } finally {
      setBusy(false);
    }
  };

  const doImport = async (file?: File) => {
    if (!file) return;
    if (!confirm('Importar este backup vai SUBSTITUIR todos os dados atuais deste aparelho. Continuar?')) return;
    setBusy(true);
    try {
      const r = await importBackup(await file.text());
      toast(`Backup restaurado: ${r.bills} contas, ${r.incomes} rendas, ${r.receipts} comprovantes.`);
    } catch (e: any) {
      alert(e.message || 'Falha ao importar.');
    } finally {
      setBusy(false);
    }
  };

  const toggleNotif = async () => {
    if (notifOn) return setSetting('notifications', false);
    if (!('Notification' in window)) return alert('Este navegador não suporta notificações.');
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      await setSetting('notifications', true);
      toast('Notificações ativadas: avisaremos das contas ao abrir o app.');
    } else alert('Permissão de notificação negada.');
  };

  const addType = async () => {
    const name = newType.trim();
    if (!name || types.some((t) => t.name.toLowerCase() === name.toLowerCase())) return;
    await db.incomeTypes.add({ name });
    setNewType('');
  };

  const removeType = async (id: number) => {
    const used = await db.incomes.where('typeId').equals(id).count();
    if (used) return alert('Este tipo está em uso por alguma renda.');
    await db.incomeTypes.delete(id);
  };

  return (
    <section className="page">
      <header className="page-head"><h1>Mais</h1></header>

      <div className="card">
        <h3 className="card-title">Backup dos seus dados</h3>
        <p className="muted">Seus dados ficam só neste aparelho. Faça backup antes de trocar de celular ou limpar o navegador. O arquivo inclui os comprovantes.</p>
        <div className="row gap wrap">
          <button className="btn primary" disabled={busy} onClick={doExport}>⬇ Exportar backup</button>
          <button className="btn outline" disabled={busy} onClick={() => fileRef.current?.click()}>⬆ Importar backup</button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { doImport(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
      </div>

      <div className="card">
        <h3 className="card-title">Tipos de renda</h3>
        <ul className="tags">
          {types.map((t) => (
            <li key={t.id}>{t.name}{!t.builtin && <button aria-label={`Remover ${t.name}`} onClick={() => removeType(t.id!)}>✕</button>}</li>
          ))}
        </ul>
        <div className="row gap">
          <input className="grow" placeholder="Novo tipo" value={newType} onChange={(e) => setNewType(e.target.value)} />
          <button className="btn small" onClick={addType}>Adicionar</button>
        </div>
      </div>

      <div className="card">
        <h3 className="card-title">Avisos</h3>
        <label className="switch-row">
          <span>Notificação do navegador para contas vencendo</span>
          <input type="checkbox" checked={!!notifOn} onChange={toggleNotif} />
        </label>
        <p className="muted small">O aviso aparece quando você abre o app. Avisos com o app fechado exigiriam um servidor, que esta versão não usa.</p>
      </div>

      <button className="card as-link coming" onClick={onComingSoon}>
        <strong>🚀 Em breve</strong>
        <span className="muted">Consulta automática de boletos (DDA / Open Finance) e pendências no CPF</span>
      </button>

      <div className="card about">
        <h3 className="card-title">Sobre</h3>
        <p className="muted small">Minha Caixa Kofre (MCK) · versão 0.1.0. Funciona offline e não envia seus dados para nenhum servidor. Para instalar no Android: menu do Chrome → “Instalar app” ou “Adicionar à tela inicial”.</p>
      </div>
    </section>
  );
}

export function ComingSoon({ onBack }: { onBack: () => void }) {
  return (
    <section className="page">
      <header className="page-head">
        <button className="link" onClick={onBack}>← Voltar</button>
      </header>
      <div className="card coming-big">
        <p className="kicker">EM BREVE</p>
        <h1>Seus boletos chegando sozinhos</h1>
        <h3>📥 Consulta automática de boletos (DDA / Open Finance)</h3>
        <p>
          O DDA (Débito Direto Autorizado) mostra todos os boletos emitidos no seu CPF. Com o Open Finance, você poderá autorizar,
          com segurança e quando quiser, que o Kofre busque esses boletos e já crie as contas a pagar, sem digitar nada.
        </p>
        <h3>🔍 Pendências no CPF</h3>
        <p>
          Consulta de dívidas e pendências registradas no seu CPF, para você saber o que precisa regularizar e incluir no seu planejamento.
        </p>
        <p className="muted small">
          Estas funções ainda não estão disponíveis: nenhum dado é consultado ou enviado. Elas exigem parceiros autorizados pelo Banco Central
          e um servidor seguro, previstos para uma versão futura. Até lá, use a leitura de boleto (linha digitável, câmera ou PDF).
        </p>
      </div>
    </section>
  );
}
