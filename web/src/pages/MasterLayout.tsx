/**
 * v1.62.0 — Painel Master central: layout próprio, fora dos apps (sem o menu e o seletor de módulos dos apps).
 * Só superadmin (o servidor responde 403 em /api/master para os demais). Entrada discreta pelo Perfil.
 */
import type { ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { Forbidden } from './Master';

export default function MasterLayout({ children }: { children: ReactNode }) {
  const { me, logout } = useAuth();
  const nav = useNavigate();
  return (
    <div className="master-central" style={{ minHeight: '100vh', background: 'var(--bg, #f6f6f7)' }}>
      <header className="row between" style={{ padding: '12px 24px', background: '#111', color: '#fff', gap: 12, flexWrap: 'wrap' }}>
        <div className="row" style={{ gap: 10, alignItems: 'center' }}>
          <img src="/logo.svg" alt="" width={28} height={28} />
          <strong style={{ fontSize: 18 }}>MCK · Painel Master</strong>
          <span className="small" style={{ opacity: 0.75 }}>Todos os clientes de todos os apps</span>
        </div>
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <span className="small" style={{ opacity: 0.8 }}>{me?.user.email}</span>
          <NavLink to="/perfil" className="btn sm" data-sub-exempt>Voltar aos apps</NavLink>
          <button className="btn sm" data-sub-exempt onClick={async () => { await logout(); nav('/login'); }}>Sair</button>
        </div>
      </header>
      <main className="content" style={{ maxWidth: 1400, margin: '0 auto', padding: 24 }}>
        {me?.isSuperAdmin ? children : <Forbidden />}
      </main>
    </div>
  );
}
