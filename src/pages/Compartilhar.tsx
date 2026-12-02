import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError, del, get, post } from '../lib/api';
import { useSession } from '../auth/session-context';
import { ConfirmDialog, Field, Modal, toast } from '../components/ui';
import { joinGroup, leaveGroup, onSharedStatus, sharedStatus, startSharedSync, syncShared, type SharedStatus } from '../lib/shared';
import { fmtDateTime } from '../lib/session';

/** 2.4.0 — Compartilhar com parceiro/família (Mais → Compartilhar). */
interface Member { id: string; role: 'dono' | 'membro'; name: string; login: string | null; email: string | null; phone: string | null; lastSeenAt: string | null; passwordPending: boolean; createdAt: string; me: boolean }
interface Household { id: string; role: 'dono' | 'membro'; ownerName: string | null; createdAt: string; appUrl: string; members: Member[] }
export interface Credentials { name: string; login: string; password: string; appUrl: string; phone: string | null }

const APP_URL_FALLBACK = 'https://minha-caixa-kofre.onrender.com';

export function inviteText(c: Credentials): string {
  const first = c.name.split(' ')[0] || c.name;
  return [
    `Oi, ${first}! Te convidei para o Minha Caixa Kofre, para a gente controlar as contas juntos. 💰`,
    '',
    `Abra: ${c.appUrl || APP_URL_FALLBACK}`,
    `Login: ${c.login}`,
    `Senha: ${c.password}`,
    '',
    'Depois de entrar, você pode criar sua própria senha em Mais → Perfil e assinatura.',
  ].join('\n');
}

export function whatsappLink(c: Credentials): string {
  const text = encodeURIComponent(inviteText(c));
  return c.phone ? `https://wa.me/${c.phone}?text=${text}` : `https://wa.me/?text=${text}`;
}

function CredentialsCard({ cred, onClose }: { cred: Credentials; onClose: () => void }) {
  const copy = async () => {
    try { await navigator.clipboard.writeText(inviteText(cred)); toast('Login e senha copiados'); } catch { toast('Não deu para copiar. Selecione o texto e copie.'); }
  };
  return (
    <Modal title="Acesso criado" onClose={onClose}
      footer={<button className="btn primary block" onClick={onClose}>Pronto</button>}>
      <p>Envie estes dados para <strong>{cred.name}</strong>:</p>
      <div className="cred-box">
        <div><span>App</span><strong>{cred.appUrl || APP_URL_FALLBACK}</strong></div>
        <div><span>Login</span><strong className="mono">{cred.login}</strong></div>
        <div><span>Senha</span><strong className="mono">{cred.password}</strong></div>
      </div>
      <p className="type-note"><span aria-hidden="true">🔒</span><span>A senha aparece só agora. Se perder, toque em “Gerar nova senha” na lista. Depois de entrar, a pessoa pode trocar a senha no Perfil.</span></p>
      <div className="row gap wrap">
        <button className="btn outline" onClick={copy}>📋 Copiar</button>
        <a className="btn whatsapp" href={whatsappLink(cred)} target="_blank" rel="noreferrer">💬 Enviar pelo WhatsApp</a>
      </div>
    </Modal>
  );
}

function SyncLine() {
  const [s, setS] = useState<SharedStatus>(sharedStatus());
  useEffect(() => onSharedStatus(setS), []);
  const label = s.state === 'sincronizando' ? 'Sincronizando…'
    : s.state === 'offline' ? 'Sem internet: as mudanças sobem quando a conexão voltar.'
    : s.state === 'erro' ? `Não foi possível sincronizar agora${s.message ? ` (${s.message})` : ''}. Tentamos de novo em instantes.`
    : s.at ? `Sincronizado às ${new Date(s.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })}` : 'Aguardando a primeira sincronização';
  return (
    <div className="row between sync-line">
      <span className="small muted">🔄 {label}</span>
      <button className="btn small" disabled={s.state === 'sincronizando'} onClick={() => void syncShared()}>Sincronizar agora</button>
    </div>
  );
}

export function Compartilhar({ onBack }: { onBack: () => void }) {
  const { offline, refresh } = useSession();
  const [hh, setHh] = useState<Household | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirmOn, setConfirmOn] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const [resetting, setResetting] = useState<Member | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);
  const [cred, setCred] = useState<Credentials | null>(null);
  const [form, setForm] = useState({ name: '', email: '', phone: '' });

  const load = useCallback(async () => {
    try { setHh((await get<{ household: Household | null }>('/compartilhado')).household); setError(''); } catch (e) { setError((e as Error).message); setHh(null); }
  }, []);
  useEffect(() => { if (!offline) void load(); }, [load, offline]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setError('');
    try { await fn(); } catch (e) { setError(e instanceof ApiError || e instanceof Error ? e.message : 'Algo deu errado.'); } finally { setBusy(''); }
  };

  const enable = () => run('ativar', async () => {
    const r = await post<{ household: Household }>('/compartilhado/ativar');
    await joinGroup(r.household.id, 'juntar');
    startSharedSync(r.household.id, () => void refresh());
    await syncShared();
    setHh(r.household);
    setConfirmOn(false);
    await refresh();
    toast('Compartilhamento ligado. Agora é só convidar.');
  });

  const invite = (e: FormEvent) => {
    e.preventDefault();
    run('convite', async () => {
      const r = await post<{ credentials: Credentials }>('/compartilhado/convites', { name: form.name, email: form.email || undefined, phone: form.phone || undefined });
      setCred(r.credentials);
      setForm({ name: '', email: '', phone: '' });
      await load();
    });
  };

  if (offline) {
    return (
      <section className="page">
        <header className="page-head"><button className="link" onClick={onBack}>← Voltar</button><h1>Compartilhar</h1><span /></header>
        <div className="alert info">Conecte-se à internet para ver e gerenciar o compartilhamento.</div>
      </section>
    );
  }

  return (
    <section className="page">
      <header className="page-head"><button className="link" onClick={onBack}>← Voltar</button><h1>Compartilhar</h1><span /></header>
      {error && <div className="alert err" role="alert">{error}</div>}
      {hh === undefined && <p className="muted center">Carregando…</p>}

      {hh === null && (
        <div className="card share-intro">
          <h3 className="card-title">👥 Controle a dois (ou em família)</h3>
          <p>Convide seu parceiro, sua parceira ou alguém da família para ver as mesmas contas e rendas e lançar contas também. Tudo atualiza sozinho nos celulares de vocês.</p>
          <ul className="small">
            <li>Só entra quem você convidar. O Kofre cria o login e a senha da pessoa na hora, sem ela precisar se cadastrar.</li>
            <li>Quem você convida usa a sua assinatura, sem pagar nada a mais.</li>
            <li>Você pode gerar uma senha nova ou remover o acesso quando quiser.</li>
          </ul>
          <button className="btn primary block" disabled={!!busy} onClick={() => setConfirmOn(true)}>Ligar compartilhamento</button>
        </div>
      )}

      {hh && (
        <>
          <div className="card">
            <h3 className="card-title">{hh.role === 'dono' ? 'Quem vê o seu controle' : `Controle de ${hh.ownerName ?? 'quem te convidou'}`}</h3>
            {hh.role === 'membro' && <p className="small muted">Você vê e lança contas, pagamentos e rendas no controle compartilhado. Só {hh.ownerName ?? 'quem te convidou'} pode convidar ou remover pessoas.</p>}
            <ul className="list members">
              {hh.members.map((m) => (
                <li key={m.id} className="item member">
                  <div className="item-main">
                    <span className="item-title">{m.name}{m.me && <small> · você</small>} {m.role === 'dono' && <span className="pill pill-default">dono</span>}</span>
                    <span className="item-sub">
                      {m.login ? <>login <strong>{m.login}</strong></> : m.email}
                      {m.role === 'membro' && (m.lastSeenAt ? ` · último acesso ${fmtDateTime(m.lastSeenAt)}` : ' · ainda não entrou')}
                      {m.role === 'membro' && m.passwordPending && ' · usando a senha do convite'}
                    </span>
                  </div>
                  {hh.role === 'dono' && m.role === 'membro' && (
                    <div className="member-actions">
                      <button className="btn small" disabled={!!busy} onClick={() => setResetting(m)}>Gerar nova senha</button>
                      <button className="btn small danger-outline" disabled={!!busy} onClick={() => setRemoving(m)}>Remover acesso</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <SyncLine />
          </div>

          {hh.role === 'dono' && (
            <form className="card" onSubmit={invite}>
              <h3 className="card-title">Convidar pessoa</h3>
              <Field label="Nome"><input required minLength={2} maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Ex.: Maria Silva" /></Field>
              <div className="grid2">
                <Field label="E-mail (opcional)" hint="Também serve para entrar"><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
                <Field label="Celular (opcional)" hint="Para abrir o WhatsApp dela"><input type="tel" inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="(11) 91234-5678" /></Field>
              </div>
              <button className="btn primary block" disabled={!!busy}>{busy === 'convite' ? 'Criando acesso…' : 'Criar acesso e ver login e senha'}</button>
            </form>
          )}

          <div className="card">
            <h3 className="card-title">Como funciona</h3>
            <p className="small muted">Com o compartilhamento ligado, contas, parcelas, pagamentos, rendas e comprovantes ficam guardados no servidor do Kofre para aparecer nos celulares do grupo. Comprovantes acima de 1,5 MB ficam só no aparelho de quem lançou. Se duas pessoas mudarem a mesma coisa ao mesmo tempo, vale a última mudança.</p>
            {hh.role === 'dono' && <button className="btn small danger-outline" disabled={!!busy} onClick={() => setConfirmOff(true)}>Parar de compartilhar</button>}
          </div>
        </>
      )}

      {confirmOn && (
        <ConfirmDialog title="Ligar o compartilhamento?" confirmLabel={busy === 'ativar' ? 'Enviando…' : 'Ligar e enviar meus dados'} danger={false}
          onCancel={() => setConfirmOn(false)} onConfirm={enable}>
          <p>Hoje seus dados financeiros ficam só neste aparelho. Para compartilhar, <strong>as contas, parcelas, pagamentos, rendas e comprovantes</strong> que você já tem serão <strong>salvos no servidor do Kofre</strong>, e só as pessoas que você convidar poderão vê-los.</p>
          <p className="small muted">Você pode parar de compartilhar quando quiser: a cópia do servidor é apagada e os dados continuam neste aparelho.</p>
        </ConfirmDialog>
      )}
      {confirmOff && hh && (
        <ConfirmDialog title="Parar de compartilhar?" confirmLabel="Parar de compartilhar" onCancel={() => setConfirmOff(false)}
          onConfirm={() => run('desativar', async () => {
            await del('/compartilhado');
            await leaveGroup();
            setConfirmOff(false);
            setHh(null);
            await refresh();
            toast('Compartilhamento desligado. Seus dados continuam neste aparelho.');
          })}>
          <p>Todas as pessoas convidadas perdem o acesso na hora e a cópia dos dados no servidor é apagada. Os dados continuam neste aparelho (e no aparelho de quem foi convidado, até a pessoa sair).</p>
        </ConfirmDialog>
      )}
      {resetting && (
        <ConfirmDialog title={`Gerar nova senha para ${resetting.name}?`} confirmLabel="Gerar nova senha" danger={false} onCancel={() => setResetting(null)}
          onConfirm={() => run('senha', async () => {
            const r = await post<{ credentials: Credentials }>(`/compartilhado/membros/${resetting.id}/senha`);
            setResetting(null);
            setCred(r.credentials);
            await load();
          })}>
          <p>A senha atual dela para de funcionar e ela sai da conta nos aparelhos em que estiver. Você verá a nova senha para enviar.</p>
        </ConfirmDialog>
      )}
      {removing && (
        <ConfirmDialog title={`Remover o acesso de ${removing.name}?`} confirmLabel="Remover acesso" onCancel={() => setRemoving(null)}
          onConfirm={() => run('remover', async () => {
            const r = await del<{ household: Household }>(`/compartilhado/membros/${removing.id}`);
            setRemoving(null);
            setHh(r.household);
            toast('Acesso removido');
          })}>
          <p>{removing.name} sai da conta na hora e não consegue mais entrar com o login <strong>{removing.login}</strong>. Os dados do controle continuam com você.</p>
        </ConfirmDialog>
      )}
      {cred && <CredentialsCard cred={cred} onClose={() => setCred(null)} />}
    </section>
  );
}
