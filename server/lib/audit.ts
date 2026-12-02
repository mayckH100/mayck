import type { Request } from 'express';
import { prisma } from '../db.js';
import { safeErrorForLog } from './http.js';

/**
 * Auditoria do Painel Master: ações do Master (actorUserId = Master) e eventos importantes do sistema
 * (cadastro, pagamento aprovado, estorno; actorUserId = o próprio cliente ou null quando vem do Mercado Pago).
 * Nunca derruba a operação principal: falha ao gravar só vai para o log.
 */
export async function audit(action: string, o: { req?: Request; actorUserId?: string | null; userId?: string | null; meta?: Record<string, unknown> } = {}) {
  try {
    await prisma.auditLog.create({
      data: {
        action,
        actorUserId: o.actorUserId !== undefined ? o.actorUserId : o.req?.auth?.userId ?? null,
        userId: o.userId ?? null,
        meta: JSON.stringify(o.meta ?? {}).slice(0, 4000),
        ip: o.req?.ip ?? null,
      },
    });
  } catch (e) {
    console.error('[auditoria] falha ao gravar', action, safeErrorForLog(e));
  }
}

/** Texto legível de cada ação (painel e CSV). */
export const AUDIT_LABEL: Record<string, string> = {
  'user.signup': 'Cadastro concluído',
  'user.email_verified': 'E-mail confirmado',
  'payment.approved': 'Pagamento aprovado',
  'payment.refunded': 'Pagamento estornado/cancelado',
  'master.renew': 'Master renovou +1 mês',
  'master.extend': 'Master estendeu o vencimento',
  'master.trial_reset': 'Master reativou o teste',
  'master.block': 'Master bloqueou',
  'master.unblock': 'Master desbloqueou',
  'master.resend_verification': 'Master reenviou a confirmação de e-mail',
  'master.config': 'Master alterou preço/teste',
  'master.export_csv': 'Master exportou clientes (CSV)',
  'shared.enable': 'Ligou o compartilhamento',
  'shared.invite': 'Convidou uma pessoa (compartilhamento)',
  'shared.reset_password': 'Gerou nova senha para convidado',
  'shared.remove': 'Removeu o acesso de convidado',
  'shared.disable': 'Parou de compartilhar',
  'master.coupon.create': 'Cupom criado',
  'master.coupon.update': 'Cupom editado',
  'master.coupon.activate': 'Cupom ativado',
  'master.coupon.deactivate': 'Cupom desativado',
  'master.coupon.delete': 'Cupom excluído',
  'master.announcement.create': 'Novidade publicada',
  'master.announcement.update': 'Novidade editada',
  'master.announcement.activate': 'Novidade ativada',
  'master.announcement.deactivate': 'Novidade desativada',
  'master.announcement.delete': 'Novidade excluída',
  'master.whatsapp.connect': 'Master iniciou a conexão do WhatsApp',
  'master.whatsapp.disconnect': 'Master desconectou o WhatsApp',
  'master.whatsapp.test': 'Master enviou mensagem de teste no WhatsApp',
  'master.whatsapp.config': 'Master alterou as configurações do WhatsApp',
  'whatsapp.optout': 'Respondeu SAIR no WhatsApp (avisos desligados)',
};
