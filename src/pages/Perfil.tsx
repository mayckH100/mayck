import { useRef, useState, type FormEvent } from 'react';
import { del, post, put } from '../lib/api';
import { useSession } from '../auth/session-context';
import { CheckoutButton } from '../components/CheckoutButton';
import { formatBRL } from '../lib/money';
import { fmtDateTime, STATUS_LABEL, type Me } from '../lib/session';
import { Field, toast } from '../components/ui';

/** Reduz a foto no aparelho (até 512×512, JPEG) antes de enviar — o servidor aceita no máximo 300 KB. */
export async function resizeImage(file: File, max = 512, quality = 0.85): Promise<string> {
  if (!/^image\//.test(file.type)) throw new Error('Escolha uma imagem (JPG, PNG ou WebP).');
  if (file.size > 15 * 1024 * 1024) throw new Error('Imagem grande demais (máximo de 15 MB).');
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  let q = quality;
  let url = canvas.toDataURL('image/jpeg', q);
  while (url.length * 0.75 > 280 * 1024 && q > 0.4) { q -= 0.1; url = canvas.toDataURL('image/jpeg', q); }
  return url;
}

export function Avatar({ me, size = 64 }: { me: Me; size?: number }) {
  const initials = me.user.name.split(' ').filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');
  return me.user.avatarUrl
    ? <img className="avatar" src={me.user.avatarUrl} alt="Foto de perfil" width={size} height={size} style={{ width: size, height: size }} />
    : <span className="avatar avatar-txt" style={{ width: size, height: size, fontSize: size / 2.6 }} aria-hidden>{initials}</span>;
}

export function Perfil({ onBack, onAlerts, onMaster }: { onBack: () => void; onAlerts: () => void; onMaster: () => void }) {
  const { me, setMe, logout, offline } = useSession();
  const [name, setName] = useState(me.user.name);
  const [pw, setPw] = useState({ atual: '', nova: '', conf: '' });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const s = me.subscription;

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setError('');
    try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };
  const saveName = (e: FormEvent) => { e.preventDefault(); run('nome', async () => { setMe(await put<Me>('/perfil', { name })); toast('Nome atualizado'); }); };
  const savePw = (e: FormEvent) => {
    e.preventDefault();
    if (pw.nova !== pw.conf) return setError('A confirmação não confere com a nova senha.');
    run('senha', async () => { await post('/perfil/senha', { atual: pw.atual, nova: pw.nova }); setPw({ atual: '', nova: '', conf: '' }); if (me.user.mustChangePassword) setMe({ ...me, user: { ...me.user, mustChangePassword: false } }); toast('Senha alterada. As outras sessões foram encerradas.'); });
  };
  const onPhoto = (file?: File) => file && run('foto', async () => { setMe(await put<Me>('/perfil/foto', { dataUrl: await resizeImage(file) })); toast('Foto atualizada'); });
  const removePhoto = () => run('foto', async () => { setMe(await del<Me>('/perfil/foto')); });

  return (
    <section className="page">
      <header className="page-head"><button className="link" onClick={onBack}>← Voltar</button><h1>Perfil</h1><span /></header>
      {offline && <div className="alert info">Você está sem internet. As alterações do perfil precisam de conexão.</div>}
      {error && <div className="alert err" role="alert">{error}</div>}

      <div className="card profile-head">
        <Avatar me={me} size={72} />
        <div className="grow">
          <strong>{me.user.name}</strong>
          {me.user.email && <div className="muted small">{me.user.email}</div>}
          {me.user.login && <div className="muted small">Login: <strong>{me.user.login}</strong></div>}
          {me.user.celular && <div className="muted small">{me.user.celular}{me.user.phoneVerified ? ' · confirmado' : ''}</div>}
          <div className="row gap wrap mt">
            <button className="btn small" disabled={!!busy || offline} onClick={() => fileRef.current?.click()}>{busy === 'foto' ? 'Enviando…' : 'Trocar foto'}</button>
            {me.user.avatarUrl && <button className="btn small ghost" disabled={!!busy || offline} onClick={removePhoto}>Remover</button>}
          </div>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { onPhoto(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
      </div>

      <div className="card">
        <h3 className="card-title">Assinatura</h3>
        <p><span className={`badge st-${s.status.toLowerCase()}`}>{STATUS_LABEL[s.status]}</span></p>
        {s.sharedBy ? (
          <p className="small muted">Você usa o Kofre pela assinatura de <strong>{s.sharedBy}</strong>, que te convidou. Não há nada para pagar.{s.validUntil && <> Válida até <strong>{fmtDateTime(s.validUntil)}</strong>.</>}</p>
        ) : <>
        {s.status !== 'MASTER' && s.validUntil && <p className="small muted">{s.status === 'TRIAL' ? 'Teste grátis até' : 'Válida até'} <strong>{fmtDateTime(s.validUntil)}</strong> · {formatBRL(s.priceCents)}/mês</p>}
        {s.lastPayment && <p className="small muted">Último pagamento: {fmtDateTime(s.lastPayment.at)}{s.lastPayment.amountCents != null ? ` · ${formatBRL(s.lastPayment.amountCents)}` : ''}</p>}
        {s.status !== 'MASTER' && <CheckoutButton priceCents={s.priceCents} disabled={!!busy || offline} label={s.status === 'TRIAL' ? `Assinar agora (${formatBRL(s.priceCents)}/mês)` : 'Pagar mais 1 mês'} />}
        {s.status !== 'MASTER' && <p className="small muted">Pix ou cartão pelo Mercado Pago. Cada pagamento soma 1 mês ao vencimento.</p>}
        </>}
      </div>

      <button className="card as-link" onClick={onAlerts}>
        <strong>🔔 Alertas</strong>
        <span className="muted">WhatsApp e e-mail: contas vencendo, boleto novo e limite de gastos</span>
      </button>

      {me.user.isSuperAdmin && (
        <button className="card as-link" onClick={onMaster}>
          <strong>🛡️ Painel Master</strong>
          <span className="muted">Clientes, pagamentos, renovações, cupons, novidades e atividade</span>
        </button>
      )}

      <form className="card" onSubmit={saveName}>
        <h3 className="card-title">Seu nome</h3>
        <Field label="Nome"><input required minLength={2} maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <button className="btn primary" disabled={!!busy || offline || name.trim() === me.user.name}>{busy === 'nome' ? 'Salvando…' : 'Salvar nome'}</button>
      </form>

      <form className="card" id="trocar-senha" onSubmit={savePw}>
        <h3 className="card-title">Trocar senha</h3>
        {me.user.mustChangePassword && <p className="alert info small">Você entrou com a senha do convite. Que tal criar uma senha só sua? Use a senha do convite como "Senha atual".</p>}
        <Field label="Senha atual"><input type="password" autoComplete="current-password" required value={pw.atual} onChange={(e) => setPw({ ...pw, atual: e.target.value })} /></Field>
        <Field label="Nova senha" hint="Mínimo de 8 caracteres"><input type="password" autoComplete="new-password" required minLength={8} value={pw.nova} onChange={(e) => setPw({ ...pw, nova: e.target.value })} /></Field>
        <Field label="Repita a nova senha"><input type="password" autoComplete="new-password" required minLength={8} value={pw.conf} onChange={(e) => setPw({ ...pw, conf: e.target.value })} /></Field>
        <button className="btn primary" disabled={!!busy || offline}>{busy === 'senha' ? 'Salvando…' : 'Trocar senha'}</button>
      </form>

      <button className="btn outline block" onClick={logout}>Sair da conta</button>
    </section>
  );
}
