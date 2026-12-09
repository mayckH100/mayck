import { APP_VERSION } from '../lib/changelog';
import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getSetting, setSetting } from '../lib/db';
import { importBackup } from '../lib/backup';
import { downloadBackup } from '../lib/download';
import { ConfirmDialog, Field, Modal, toast } from '../components/ui';
import { ListRow } from '../components/ListRow';
import { InstallButton } from '../components/InstallButton';
import { addIncomeType, deleteIncomeType, FALLBACK_TYPE, renameIncomeType } from '../lib/incomeTypes';
import type { IncomeType } from '../lib/db';
import { currentGroup } from '../lib/shared';
import { useEffect } from 'react';
import { ApiError } from '../lib/api';
import { parseOfx, readOfxFile } from '../lib/ofx';
import { parsePdfExtrato } from '../lib/extratoPdf';
import { fonteDeOfx, fonteDePdf, prepararRevisao, type ExtratoFonte, type LinhaRevisao } from '../lib/extrato';
import { ExtratoRevisao } from '../components/ExtratoRevisao';
import { apagarDaNuvem, nuvemInfo, restaurarDaNuvem, salvarNaNuvem, setAutoNuvem, type NuvemInfo } from '../lib/nuvem';

export function More({ onComingSoon, onProfile, onAlerts, onShare }: { onComingSoon: () => void; onProfile: () => void; onAlerts: () => void; onShare: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const notifOn = useLiveQuery(() => getSetting('notifications', false), []);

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
    const shared = !!(await currentGroup());
    if (!confirm(shared
      ? 'Importar este backup vai SUBSTITUIR todos os dados atuais deste aparelho E do controle compartilhado (quem você convidou também verá a troca). Continuar?'
      : 'Importar este backup vai SUBSTITUIR todos os dados atuais deste aparelho. Continuar?')) return;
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

  return (
    <section className="page">
      <header className="page-head"><h1>Mais</h1></header>

      <div className="list-group">
        <ListRow icon="👤" title="Perfil e assinatura" subtitle="Nome, foto, senha, assinatura e sair" onClick={onProfile} />
        <ListRow icon="🔔" title="Alertas" subtitle="Avisos por WhatsApp e e-mail e limite de gastos do mês" onClick={onAlerts} />
        <ListRow icon="👥" title="Compartilhar com parceiro/família" subtitle="Convide quem divide as contas com você: cada um vê e lança no mesmo controle" onClick={onShare} />
      </div>

      <NuvemCard />

      <div className="card">
        <h3 className="card-title">Backup em arquivo</h3>
        <p className="muted">Sem a nuvem, seus dados ficam só neste aparelho. Faça backup antes de trocar de celular ou limpar o navegador. O arquivo inclui os comprovantes.</p>
        <div className="row gap wrap">
          <button className="btn primary" disabled={busy} onClick={doExport}>⬇ Exportar backup</button>
          <button className="btn outline" disabled={busy} onClick={() => fileRef.current?.click()}>⬆ Importar backup</button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { doImport(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
      </div>

      <ExtratoCard />

      <IncomeTypesCard />

      <div className="card">
        <h3 className="card-title">Avisos</h3>
        <label className="switch-row">
          <span>Notificação do navegador para contas vencendo</span>
          <input type="checkbox" checked={!!notifOn} onChange={toggleNotif} />
        </label>
        <p className="muted small">O aviso do navegador aparece quando você abre o app. Para receber avisos com o app fechado (WhatsApp e e-mail), ligue os Alertas.</p>
      </div>

      <div className="list-group">
        <ListRow icon="🚀" tone="highlight" title="Em breve" subtitle="Boletos automáticos (DDA / Open Finance) e pendências no CPF" onClick={onComingSoon} />
      </div>

      <InstallButton variant="row" />

      <div className="card about">
        <h3 className="card-title">Sobre</h3>
        <p className="muted small">Minha Caixa Kofre (MCK) · versão {APP_VERSION}. Funciona offline e seus dados financeiros ficam neste aparelho (e, se você ligar, numa cópia cifrada na sua conta). A conta (nome, e-mail, celular e assinatura) fica no nosso servidor; os dados mínimos das contas só vão para lá se você ligar os Alertas. Para instalar no Android: menu do Chrome → “Instalar app” ou “Adicionar à tela inicial”.</p>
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
        <h3>📥 Consulta automática de boletos (DDA / Open Finance)</h3>
        <p>
          O DDA (Débito Direto Autorizado) mostra todos os boletos emitidos no seu CPF. Com o Open Finance, você poderá autorizar,
          com segurança e quando quiser, que o Kofre busque esses boletos e já crie as contas a pagar, sem digitar nada.
        </p>
        <h3>🔍 Pendências no CPF</h3>
        <p>Consulta de dívidas e pendências registradas no seu CPF, para você saber o que precisa regularizar e incluir no seu planejamento.</p>
        <p className="muted small">
          Estas duas funções ainda não estão disponíveis: nenhum dado é consultado. As consultas exigem parceiros autorizados pelo Banco Central.
          Até lá, use a leitura de boleto (linha digitável, câmera ou PDF).
        </p>
      </div>
    </section>
  );
}

/** Tipos de renda: criar, renomear e excluir os do usuário; os padrão ficam protegidos. */
function IncomeTypesCard() {
  const types = useLiveQuery(() => db.incomeTypes.toArray(), []) ?? [];
  const incomes = useLiveQuery(() => db.incomes.toArray(), []) ?? [];
  const [newType, setNewType] = useState('');
  const [renaming, setRenaming] = useState<IncomeType | null>(null);
  const [deleting, setDeleting] = useState<IncomeType | null>(null);
  const usage = (id?: number) => incomes.filter((i) => i.typeId === id).length;

  const addType = async () => {
    if (!newType.trim()) return;
    try { await addIncomeType(newType); setNewType(''); toast('Tipo criado'); } catch (e: any) { alert(e.message); }
  };

  const used = deleting ? usage(deleting.id) : 0;
  return (
    <div className="card">
      <h3 className="card-title">Tipos de renda</h3>
      <ul className="type-list">
        {types.map((t) => {
          const n = usage(t.id);
          return (
            <li key={t.id} className="type-row">
              <span className="type-name">
                <strong>{t.name}</strong>
                <small>{n ? `${n} renda${n > 1 ? 's' : ''}` : 'sem rendas'}</small>
              </span>
              {t.builtin ? <span className="pill-default">Padrão</span> : (
                <>
                  <button className="btn small outline" onClick={() => setRenaming(t)} aria-label={`Renomear ${t.name}`}>Renomear</button>
                  <button className="btn small danger-outline" onClick={() => setDeleting(t)} aria-label={`Excluir ${t.name}`}>Excluir</button>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <p className="type-note"><span aria-hidden="true">🔒</span><span>Os tipos padrão (Salário, Renda extra, Benefício e Outro) não podem ser renomeados nem excluídos: eles organizam os relatórios e recebem as rendas de tipos excluídos.</span></p>
      <div className="row gap">
        <input className="grow" placeholder="Novo tipo (ex.: Aluguel recebido)" value={newType} onChange={(e) => setNewType(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addType()} />
        <button className="btn small primary" onClick={addType}>Adicionar</button>
      </div>
      {renaming && <RenameType type={renaming} onClose={() => setRenaming(null)} />}
      {deleting && (
        <ConfirmDialog title={`Excluir “${deleting.name}”?`} onCancel={() => setDeleting(null)}
          confirmLabel={used ? `Mover para “${FALLBACK_TYPE}” e excluir` : 'Excluir tipo'}
          onConfirm={async () => {
            try {
              const moved = await deleteIncomeType(deleting.id!, { moveToFallback: true });
              toast(moved ? `Tipo excluído. ${moved} renda(s) agora estão em “${FALLBACK_TYPE}”.` : 'Tipo excluído');
              setDeleting(null);
            } catch (e: any) { alert(e.message); }
          }}>
          {used
            ? <p>Este tipo está em <strong>{used} renda{used > 1 ? 's' : ''}</strong>. Ao excluir, {used > 1 ? 'elas passam' : 'ela passa'} para o tipo <strong>“{FALLBACK_TYPE}”</strong>. Nenhuma renda é apagada.</p>
            : <p>Nenhuma renda usa este tipo. Ele será removido da lista.</p>}
        </ConfirmDialog>
      )}
    </div>
  );
}

function RenameType({ type, onClose }: { type: IncomeType; onClose: () => void }) {
  const [name, setName] = useState(type.name);
  const [error, setError] = useState('');
  const save = async () => {
    try { await renameIncomeType(type.id!, name); toast('Tipo renomeado'); onClose(); } catch (e: any) { setError(e.message); }
  };
  return (
    <Modal title="Renomear tipo" onClose={onClose}
      footer={<><button className="btn ghost" onClick={onClose}>Cancelar</button><button className="btn primary" onClick={save}>Salvar</button></>}>
      <Field label="Nome do tipo" hint="As rendas deste tipo passam a mostrar o nome novo.">
        <input value={name} autoFocus maxLength={40} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
      </Field>
      {error && <p className="error">{error}</p>}
    </Modal>
  );
}

const fmtMb = (b: number) => (b / 1024 / 1024 < 0.1 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`);

/** 2.8.0 — Seus dados na nuvem: cópia cifrada na conta, para trocar de celular e usar em mais de um aparelho. */
function NuvemCard() {
  const auto = useLiveQuery(() => getSetting('nuvemAuto', false), []);
  const conflito = useLiveQuery(() => getSetting('nuvemConflito', false), []);
  const [info, setInfo] = useState<NuvemInfo | null>(null);
  const [erro, setErro] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => nuvemInfo().then((i) => { setInfo(i); setErro(''); }).catch((e) => setErro(e instanceof ApiError && e.offline ? 'Sem internet: a nuvem aparece quando você estiver on-line.' : 'Não foi possível consultar a nuvem agora.'));
  useEffect(() => { void load(); const f = () => void load(); window.addEventListener('kofre:nuvem', f); return () => window.removeEventListener('kofre:nuvem', f); }, []);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); toast(ok); } catch (e: any) {
      if (e instanceof ApiError && e.status === 409) alert('Outro aparelho salvou dados mais novos na nuvem. Escolha abaixo qual cópia vale.');
      else alert(e?.message || 'Falha. Tente de novo.');
    } finally { setBusy(false); void load(); }
  };
  const ligar = () => { if (info?.exists && !confirm2()) return; void run(async () => { await salvarNaNuvem(info?.exists ?? false); await setAutoNuvem(true); }, 'Nuvem ligada: suas mudanças serão salvas automaticamente.'); };
  const confirm2 = () => confirm('Já existe uma cópia na nuvem. Ligar aqui vai SUBSTITUIR a cópia da nuvem pelos dados deste aparelho. Se quiser os dados da nuvem, use "Restaurar neste aparelho". Continuar?');
  const restaurar = () => { if (confirm('Restaurar vai SUBSTITUIR todos os dados deste aparelho pela cópia da nuvem. Continuar?')) void run(restaurarDaNuvem, 'Dados da nuvem restaurados neste aparelho.'); };
  const manterEste = () => { if (confirm('Manter os dados DESTE aparelho e substituir a cópia da nuvem?')) void run(() => salvarNaNuvem(true), 'Cópia da nuvem atualizada com este aparelho.'); };
  const apagar = () => { if (confirm('Apagar a cópia da nuvem? Os dados deste aparelho continuam aqui.')) void run(apagarDaNuvem, 'Cópia da nuvem apagada.'); };

  return (
    <div className="card">
      <h3 className="card-title">☁️ Seus dados na nuvem</h3>
      <p className="muted">Guarde uma cópia cifrada na sua conta (com os comprovantes) para trocar de celular sem perder nada e usar em mais de um aparelho.</p>
      {erro && <p className="muted small">{erro}</p>}
      {info && (
        <p className="small">{info.exists ? `Última cópia: ${info.updatedAt ? new Date(info.updatedAt).toLocaleString('pt-BR') : ''}${info.deviceName ? ` · ${info.deviceName}` : ''} · ${fmtMb(info.sizeBytes)}` : 'Nenhuma cópia na nuvem ainda.'}</p>
      )}
      {conflito && (
        <div className="alert warn small">
          <p>Outro aparelho salvou dados mais novos. O envio automático está pausado até você escolher.</p>
          <div className="row gap wrap">
            <button className="btn primary" disabled={busy} onClick={restaurar}>Usar os da nuvem</button>
            <button className="btn outline" disabled={busy} onClick={manterEste}>Manter os deste aparelho</button>
          </div>
        </div>
      )}
      <label className="switch-row">
        <span>Salvar automaticamente na nuvem</span>
        <input type="checkbox" checked={!!auto} disabled={busy || !info} onChange={() => (auto ? void setAutoNuvem(false) : void ligar())} />
      </label>
      <div className="row gap wrap">
        <button className="btn outline" disabled={busy || !info} onClick={() => run(() => salvarNaNuvem(), 'Cópia salva na nuvem.')}>⬆ Salvar agora</button>
        {info?.exists && <button className="btn outline" disabled={busy} onClick={restaurar}>⬇ Restaurar neste aparelho</button>}
        {info?.exists && <button className="btn link" disabled={busy} onClick={apagar}>Apagar da nuvem</button>}
      </div>
    </div>
  );
}

/**
 * 2.9.0/2.11.0 — Importar extrato do banco (OFX ou PDF). O arquivo é lido só neste aparelho. Antes de gravar, a tela
 * de revisão mostra entradas e saídas com categoria/origem sugeridas; saídas viram despesas pagas e entradas, receitas.
 */
function ExtratoCard() {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [rev, setRev] = useState<{ fonte: ExtratoFonte; linhas: LinhaRevisao[] } | null>(null);
  const run = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
      let fonte: ExtratoFonte;
      if (isPdf) {
        fonte = fonteDePdf(await parsePdfExtrato(file, (wrong) => prompt(wrong ? 'Senha incorreta. Digite a senha do PDF do extrato:' : 'Este PDF tem senha. Digite a senha do extrato (o banco costuma usar parte do CPF):')));
      } else {
        const st = parseOfx(await readOfxFile(file));
        if (!st.lines.length) { alert('Não encontrei lançamentos neste arquivo. Baixe o extrato em OFX ou PDF no app ou site do seu banco.'); return; }
        fonte = fonteDeOfx(st);
      }
      const linhas = await prepararRevisao(fonte);
      if (linhas.every((l) => l.jaImportada)) { toast('Todos os lançamentos deste extrato já estavam no Kofre.'); return; }
      setRev({ fonte, linhas });
    } catch (e: any) {
      alert(e?.message || 'Não foi possível ler o extrato.');
    } finally { setBusy(false); }
  };
  return (
    <div className="card">
      <h3 className="card-title">Importar extrato (OFX ou PDF)</h3>
      <p className="muted">Baixe o extrato em OFX ou PDF no app ou site do seu banco e importe aqui. Você revisa antes de gravar: as saídas viram gastos pagos em Contas, por categoria, e as entradas viram receitas recebidas, com a origem. Nada é lançado duas vezes, e o arquivo não sai do seu aparelho.</p>
      <button className="btn outline" disabled={busy} onClick={() => ref.current?.click()}>{busy ? 'Lendo…' : '🏦 Importar extrato (OFX ou PDF)'}</button>
      <input ref={ref} type="file" accept=".ofx,.OFX,application/x-ofx,.pdf,.PDF,application/pdf" hidden onChange={(e) => { run(e.target.files?.[0]); e.target.value = ''; }} />
      {rev && <ExtratoRevisao fonte={rev.fonte} linhas={rev.linhas} onClose={() => setRev(null)} />}
    </div>
  );
}
