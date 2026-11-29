import { createContext, useContext } from 'react';
import type { Me } from '../lib/session';

export interface SessionCtx {
  me: Me;
  offline: boolean;
  refresh: () => Promise<void>;
  setMe: (me: Me) => void;
  logout: () => Promise<void>;
}
export const SessionContext = createContext<SessionCtx | null>(null);
export function useSession() {
  const c = useContext(SessionContext);
  if (!c) throw new Error('useSession fora do AuthGate');
  return c;
}
