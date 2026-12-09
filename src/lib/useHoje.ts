import { useEffect, useState } from 'react';
import { todayISO } from './dates';

/**
 * 2.10.2 — "Hoje" (AAAA-MM-DD, America/Sao_Paulo) que se atualiza sozinho: confere a cada minuto e ao voltar para o
 * app, então a aba "Este mês" vira para o mês seguinte sem precisar recarregar.
 */
export function useHoje(intervalMs = 60_000): string {
  const [hoje, setHoje] = useState(() => todayISO());
  useEffect(() => {
    const check = () => setHoje((h) => { const n = todayISO(); return n === h ? h : n; });
    const t = window.setInterval(check, intervalMs);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check); };
  }, [intervalMs]);
  return hoje;
}
