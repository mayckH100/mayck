import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { get, post, setCsrf } from './api';

export type Role = 'OWNER' | 'ADMIN' | 'AGENT';
export type SubStatus = 'TRIAL' | 'ATIVA' | 'VENCIDA' | 'BLOQUEADA';
export interface SubscriptionView { product: 'MCKBOT' | 'MCKMENSAGEM'; status: SubStatus; active: boolean; cycle: 'MENSAL' | 'ANUAL'; validUntil: string; source: string }
export interface Me {
  user: { id: string; email: string; name: string; phone: string | null; isSuperAdmin?: boolean; mfaEnabled?: boolean; mfaRequired?: boolean; documento?: string | null; celular?: string | null; renewalReminders?: boolean; waDownEmail?: boolean; weeklyReport?: boolean };
  /** Titular sem CPF/CNPJ ou celular: mostrar a tela de completar cadastro antes de tudo. */
  cadastroPendente?: { documento: boolean; celular: boolean } | null;
  isSuperAdmin?: boolean;
  subscriptions?: SubscriptionView[];
  org: { id: string; name: string; plan: string; timezone: string; backupPhone?: string | null; handoffAlertMinutes?: number; handoffNotifyPhones?: string[]; layoutMenu?: import('../../server/lib/layoutMenu').LayoutMenu | null } | null;
  role: Role | null;
  /** Módulos e canais WhatsApp liberados para este membro na organização atual (o proprietário tem tudo). */
  access?: { modules: string[]; channelIds: string[] | null } | null;
  orgs: { id: string; name: string; role: Role }[];
  csrfToken: string;
}
interface Ctx {
  me: Me | null; loading: boolean;
  setMe: (m: Me | null) => void;
  refresh: () => Promise<void>;
  logout: () => Promise<void>;
  can: (...roles: Role[]) => boolean;
  /** O membro tem acesso ao módulo (o servidor também bloqueia). */
  hasModule: (mod: string) => boolean;
}
const AuthCtx = createContext<Ctx>(null as unknown as Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMeState] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const setMe = (m: Me | null) => { if (m) setCsrf(m.csrfToken); setMeState(m); };
  const refresh = async () => {
    try { setMe(await get<Me>('/auth/me')); } catch { setMe(null); } finally { setLoading(false); }
  };
  useEffect(() => {
    refresh();
    const h = () => setMeState(null);
    window.addEventListener('mck:unauthorized', h);
    return () => window.removeEventListener('mck:unauthorized', h);
  }, []);
  const logout = async () => { await post('/auth/logout').catch(() => undefined); setMeState(null); };
  const can = (...roles: Role[]) => !!me?.role && roles.includes(me.role);
  const hasModule = (mod: string) => !!me?.role && (me.role === 'OWNER' || !me.access || me.access.modules.includes(mod));
  return <AuthCtx.Provider value={{ me, loading, setMe, refresh, logout, can, hasModule }}>{children}</AuthCtx.Provider>;
}
export const useAuth = () => useContext(AuthCtx);
export const ROLE_LABEL: Record<Role, string> = { OWNER: 'Proprietário', ADMIN: 'Administrador', AGENT: 'Atendente' };
