import { prisma } from '../db.js';

/**
 * Master (superadmin) sem acesso ao banco: env SUPERADMIN_EMAILS (lista separada por vírgula), como no MCKBOT.
 * Quem estiver na lista E tiver o e-mail confirmado vira Master no cadastro, no login e no startup.
 * Nunca remove o acesso de ninguém.
 */
export function superAdminEmails(): string[] {
  return (process.env.SUPERADMIN_EMAILS || '').split(',').map((e) => e.trim().toLowerCase()).filter((e) => e.includes('@'));
}
export const isBootstrapSuperAdmin = (email: string) => superAdminEmails().includes(email.trim().toLowerCase());

export async function syncSuperAdmins(): Promise<number> {
  const emails = superAdminEmails();
  if (!emails.length) return 0;
  const r = await prisma.user.updateMany({ where: { email: { in: emails }, isSuperAdmin: false, emailVerifiedAt: { not: null } }, data: { isSuperAdmin: true } });
  return r.count;
}

export async function ensureSuperAdmin(user: { id: string; email: string; isSuperAdmin: boolean; emailVerifiedAt?: Date | null }): Promise<boolean> {
  if (user.isSuperAdmin || !isBootstrapSuperAdmin(user.email) || !user.emailVerifiedAt) return false;
  await prisma.user.update({ where: { id: user.id }, data: { isSuperAdmin: true } });
  return true;
}
