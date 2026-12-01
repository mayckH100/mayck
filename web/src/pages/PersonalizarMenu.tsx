/**
 * v1.61.0 — Personalizar menu (só Proprietário/Administrador). Pedido do dono (29/11): esconder apps e abas do ERP
 * para deixar o layout mais limpo, escolhendo o que fica à mostra para os gestores e para os funcionários.
 * Só aparência: o acesso de cada funcionário continua definido em Equipe (permissões por módulo).
 */
import { useState } from 'react';
import { patch } from '../api';
import { useAuth } from '../auth';
import { useAction } from '../ui';
import { MODULOS } from '../modulos';
import { erroDoLayout, limparLayout, type GrupoLayout, type LayoutMenu } from '../../../server/lib/layoutMenu';

const GRUPOS: { id: GrupoLayout; label: string }[] = [
  { id: 'gestores', label: 'Você e administradores' },
  { id: 'funcionarios', label: 'Funcionários' },
];

export default function PersonalizarMenu() {
  const { me, can, refresh } = useAuth();
  const [l, setL] = useState<LayoutMenu>(() => limparLayout(me?.org?.layoutMenu ?? null));
  const [abertos, setAbertos] = useState<string[]>(['erp']);
  const { busy, run } = useAction();
  if (!can('OWNER', 'ADMIN')) return <div className="card small">Só o proprietário ou um administrador personaliza o menu.</div>;

  const mostra = (chave: string, g: GrupoLayout) => !l.ocultar[chave]?.includes(g);
  const alternar = (chave: string, g: GrupoLayout) => setL((x) => {
    const atual = new Set(x.ocultar[chave] ?? []);
    if (atual.has(g)) atual.delete(g); else atual.add(g);
    const ocultar = { ...x.ocultar };
    if (atual.size) ocultar[chave] = [...atual]; else delete ocultar[chave];
    return { ocultar };
  });
  const erro = erroDoLayout(l);
  const salvar = async () => { if (await run(() => patch('/org', { layoutMenu: l }), 'Menu atualizado')) await refresh(); };
  const apps = MODULOS; // v1.62.0: o Painel Master não está mais entre os apps

  const Chaves = ({ chave, desligado }: { chave: string; desligado?: boolean }) => (
    <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
      {GRUPOS.map((g) => (
        <label key={g.id} className="row small" style={{ gap: 6, cursor: desligado ? 'default' : 'pointer', opacity: desligado ? 0.45 : 1 }}>
          <input type="checkbox" disabled={desligado} checked={mostra(chave, g.id)} onChange={() => alternar(chave, g.id)} aria-label={`Mostrar para ${g.label}`} />
          {g.label}
        </label>
      ))}
    </div>
  );

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Personalizar menu</h1>
          <p className="muted">Marque o que fica à mostra. O que você desmarcar some do menu, para você e os administradores ou para os funcionários. Isso não tira permissão: o acesso de cada funcionário continua em Equipe.</p>
        </div>
      </div>
      <div className="stack">
        {apps.map((m) => {
          const aberto = abertos.includes(m.id);
          const appEscondidoPraTodos = !mostra(`app:${m.id}`, 'gestores') && !mostra(`app:${m.id}`, 'funcionarios');
          const itens = m.items.filter((i) => !i.href && !i.pai);
          return (
            <div key={m.id} className="card stack">
              <div className="row" style={{ justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0 }}><span aria-hidden>{m.icon}</span> {m.label}</h2>
                <Chaves chave={`app:${m.id}`} />
              </div>
              {itens.length > 0 && (
                <>
                  <button type="button" className="btn sm ghost" style={{ alignSelf: 'flex-start' }} aria-expanded={aberto}
                    onClick={() => setAbertos((a) => (a.includes(m.id) ? a.filter((x) => x !== m.id) : [...a, m.id]))}>
                    {aberto ? '▾' : '▸'} {m.id === 'erp' ? 'Abas do ERP' : 'Itens do menu'} ({itens.length})
                  </button>
                  {aberto && (
                    <div className="stack" style={{ gap: 6 }}>
                      {itens.map((i) => (
                        <div key={i.to} className="row" style={{ justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', borderTop: '1px solid #eef2f1', paddingTop: 6 }}>
                          <span>{i.label}</span>
                          <Chaves chave={`${m.id}:${i.to}`} desligado={appEscondidoPraTodos} />
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
        {erro && <div className="alert err">{erro}</div>}
        <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn ghost" disabled={busy} onClick={() => setL({ ocultar: {} })}>Mostrar tudo</button>
          <button className="btn primary" disabled={busy || !!erro} onClick={salvar}>Salvar</button>
        </div>
        <p className="small muted">Esta tela fica sempre em Gestão › Personalizar menu e no Perfil, para você desfazer quando quiser.</p>
      </div>
    </>
  );
}
