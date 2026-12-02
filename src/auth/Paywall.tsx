import { CheckoutButton, startCheckout } from '../components/CheckoutButton';
import { downloadBackup } from '../lib/download';
import { formatBRL } from '../lib/money';
import { fmtDateTime, STATUS_LABEL, type Me } from '../lib/session';
import { Brand } from './AuthScreens';

export { startCheckout };

/**
 * Tela de assinatura quando o teste/mês venceu ou a conta foi bloqueada: o uso do app fica travado,
 * mas o backup dos dados (que estão no aparelho) pode sempre ser exportado.
 */
export function Paywall({ me, onRefresh, onLogout, notice }: { me: Me; onRefresh: () => Promise<void>; onLogout: () => void; notice?: string }) {
  const s = me.subscription;
  const blocked = s.status === 'BLOQUEADA';
  return (
    <div className="auth">
      <div className="card auth-card">
        <Brand />
        <div className="paywall-icon" aria-hidden>{blocked ? '⛔' : '⏳'}</div>
        {s.sharedBy && !blocked ? <>
          <h2 className="center">O acesso compartilhado está pausado</h2>
          <p className="center muted">Você usa o Kofre pela assinatura de <strong>{s.sharedBy}</strong>, que venceu. Assim que {s.sharedBy} renovar, o acesso volta na hora para vocês dois.</p>
          <button className="btn outline block" onClick={() => onRefresh()}>Atualizar status</button>
          <button className="link center-block" onClick={onLogout}>Sair da conta</button>
        </> : <>
        <h2 className="center">{blocked ? 'Conta bloqueada' : s.source === 'TRIAL' ? 'Seu teste grátis terminou' : 'Sua assinatura venceu'}</h2>
        <p className="center muted">
          {blocked ? 'O acesso desta conta foi bloqueado. Fale com o suporte para regularizar.'
            : <>Para continuar usando o Kofre, pague a mensalidade de <strong>{formatBRL(s.priceCents)}</strong> (Pix ou cartão). A liberação é na hora.</>}
        </p>
        {s.validUntil && <p className="center small muted">Status: {STATUS_LABEL[s.status]} · {blocked ? 'vencimento' : 'venceu em'} {fmtDateTime(s.validUntil)}</p>}
        {notice && <div className="alert info" role="status">{notice}</div>}
        {!blocked && <CheckoutButton priceCents={s.priceCents} />}
        <button className="btn outline block" onClick={() => onRefresh()}>Já paguei: atualizar status</button>
        <div className="alert info small">
          Seus dados continuam guardados neste aparelho. Você pode exportar o backup a qualquer momento.
          <button className="btn small block mt" onClick={() => downloadBackup()}>⬇ Exportar backup</button>
        </div>
        <button className="link center-block" onClick={onLogout}>Sair da conta</button>
        </>}
      </div>
    </div>
  );
}
