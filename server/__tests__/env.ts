// Ambiente dos testes do servidor: SQLite próprio por arquivo de teste, limites folgados, nada sai para a rede.
// Importe ESTE arquivo antes de qualquer módulo do servidor.
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const dir = path.resolve('.test-db');
mkdirSync(dir, { recursive: true });
const file = path.join(dir, `t-${process.pid}-${Math.random().toString(36).slice(2)}.db`);
process.env.NODE_ENV = 'test';
process.env.SQLITE_URL = `file:${file}`;
process.env.SESSION_SECRET = 'segredo-de-teste';
process.env.LOGIN_RATE_LIMIT = '10000';
process.env.FORGOT_RATE_LIMIT = '10000';
process.env.SIGNUP_RATE_LIMIT = '10000';
process.env.PUBLIC_URL = 'https://kofre.exemplo.com';
process.env.PHONE_VERIFY_PROVIDER = 'whatsapp';
process.env.SUPERADMIN_EMAILS = 'maycksilvacf@gmail.com';
delete process.env.MP_ACCESS_TOKEN;
delete process.env.MP_WEBHOOK_SECRET;
delete process.env.SMTP_HOST;
delete process.env.BREVO_API_KEY;
execSync('npx prisma db push --schema prisma/sqlite/schema.prisma --skip-generate --accept-data-loss', { env: process.env, stdio: 'ignore' });
