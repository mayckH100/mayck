import { APP_VERSION } from '../lib/changelog';
import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getSetting, setSetting } from '../lib/db';
import { importBackup } from '../lib/backup';
import { downloadBackup } from '../lib/download';
import { toast } from '../components/ui';

export function More({ onComingSoon, onProfile, onAlerts }: { onComingSoon: () => void; onProfile: () => void; onAlerts: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const types = useLiveQuery(() => db.incomeTypes.toArray(), []) ?? [];
  const notifOn = useLiveQuery(() => getSetting('notifications', false), []);
  const [newType, setNewType] = useState('');

  const doExport = async () => {
    setBusy(true);
    try {
      await downloadBackup();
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

      <button className="card as-link" onClick={onProfile}>
        <strong>👤 Perfil e assinatura</strong>
        <span className="muted">Nome, foto, senha, assinatura e sair</span>
      </button>
      <button className="card as-link" onClick={onAlerts}>
        <strong>🔔 Alertas</strong>
        <span className="muted">Avisos por WhatsApp e e-mail e limite de gastos do mês</span>
      </button>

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
        <p className="muted small">O aviso do navegador aparece quando você abre o app. Para receber avisos com o app fechado (WhatsApp e e-mail), ligue os Alertas.</p>
      </div>

      <button className="card as-link coming" onClick={onComingSoon}>
        <strong>🚀 Em breve</strong>
        <span className="muted">Seus dados na nuvem, boletos automáticos (DDA / Open Finance) e pendências no CPF</span>
      </button>

      <div className="card about">
        <h3 className="card-title">Sobre</h3>
        <p className="muted small">Minha Caixa Kofre (MCK) · versão {APP_VERSION}. Funciona offline e seus dados financeiros ficam neste aparelho. A conta (nome, e-mail, celular e assinatura) fica no nosso servidor; os dados mínimos das contas só vão para lá se você ligar os Alertas. Para instalar no Android: menu do Chrome → “Instalar app” ou “Adicionar à tela inicial”.</p>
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
        <p className="kicker">NOVIDADES DA VERSÃO 2.0</p>
        <h1>Conta, assinatura e alertas</h1>
        <ul>
          <li>✅ Login com e-mail ou celular, confirmação por código e “Esqueci minha senha”.</li>
          <li>✅ Assinatura de R$ 15/mês com teste grátis, Pix ou cartão pelo Mercado Pago.</li>
          <li>✅ Alertas por WhatsApp e e-mail: conta vencendo, boleto novo e limite de gastos do mês.</li>
          <li>✅ Perfil com foto, troca de senha e limite de gastos (geral e por categoria).</li>
        </ul>
        <p className="kicker">EM BREVE</p>
        <h3>☁️ Seus dados na nuvem</h3>
        <p>Hoje os dados financeiros ficam só no aparelho (com backup em arquivo). Em uma próxima versão, você poderá guardá-los com segurança na sua conta e usar em mais de um aparelho.</p>
        <h3>📥 Consulta automática de boletos (DDA / Open Finance)</h3>
        <p>
          O DDA (Débito Direto Autorizado) mostra todos os boletos emitidos no seu CPF. Com o Open Finance, você poderá autorizar,
          com segurança e quando quiser, que o Kofre busque esses boletos e já crie as contas a pagar, sem digitar nada.
        </p>
        <h3>🔍 Pendências no CPF</h3>
        <p>Consulta de dívidas e pendências registradas no seu CPF, para você saber o que precisa regularizar e incluir no seu planejamento.</p>
        <p className="muted small">
          Estas três funções ainda não estão disponíveis: nenhum dado é consultado. As consultas exigem parceiros autorizados pelo Banco Central.
          Até lá, use a leitura de boleto (linha digitável, câmera ou PDF).
        </p>
      </div>
    </section>
  );
}
