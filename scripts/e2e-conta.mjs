// E2E da v2.0 (conta, assinatura, perfil, alertas, Master) contra o servidor local (SQLite, e-mails e códigos no console).
// Uso: npm run build && npm run build:server && node scripts/e2e-conta.mjs  (precisa do Playwright instalado globalmente)
import { spawn, execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright');

const OUT = 'screenshots/';
const PORT = 3999;
const BASE = `http://localhost:${PORT}/`;
rmSync('prisma/sqlite/e2e.db', { force: true });
const env = { ...process.env, NODE_ENV: 'development', PORT: String(PORT), SQLITE_URL: 'file:./e2e.db', SUPERADMIN_EMAILS: 'maycksilvacf@gmail.com', PHONE_VERIFY_PROVIDER: 'console', PUBLIC_URL: BASE.slice(0, -1) };
execSync('npx prisma db push --schema prisma/sqlite/schema.prisma --skip-generate', { env, stdio: 'ignore' });
const srv = spawn('node', ['build/server/index.js'], { env });
let out = '';
srv.stdout.on('data', (d) => { out += d; });
srv.stderr.on('data', (d) => { out += d; });
await new Promise((r) => setTimeout(r, 1500));
const lastEmailCode = () => [...out.matchAll(/código de confirmação: (\d{6})/g)].at(-1)?.[1];
const lastPhoneCode = () => [...out.matchAll(/\[(?:telefone|whatsapp):dev\] código (\d{6})/g)].at(-1)?.[1];
const log = (...a) => console.log('✓', ...a);
const errors = [];

const browser = await chromium.launch();
async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => m.type() === 'error' && !/401|402|404|503/.test(m.text()) && errors.push('console: ' + m.text()));
  return page;
}

async function signup(page, { name, email, cel }) {
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Criar conta grátis' }).click();
  await page.getByLabel('Seu nome').fill(name);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Celular').fill(cel);
  await page.getByLabel('Senha').fill('senha-forte-123');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByText('Confirme seu e-mail').waitFor();
  await page.waitForTimeout(200);
  await page.getByLabel('Código de confirmação').fill(lastEmailCode());
  await page.getByRole('button', { name: 'Confirmar e-mail' }).click();
  await page.getByText('Confirme seu celular').waitFor();
  await page.waitForTimeout(200);
  await page.getByLabel('Código de confirmação').fill(lastPhoneCode());
  await page.getByRole('button', { name: 'Confirmar e criar conta' }).click();
  // 2.1.0: "O que há de novo" aparece uma vez por aparelho
  await page.getByRole('button', { name: 'Entendi' }).click({ timeout: 4000 }).catch(() => {});
}

try {
  const page = await newPage();
  await page.goto(BASE);
  await page.getByText('Planos e preços').waitFor();
  await page.screenshot({ path: OUT + '20-login-planos.png', fullPage: true });
  log('login com vitrine de planos');

  await page.getByRole('button', { name: 'Criar conta grátis' }).click();
  await page.getByLabel('Seu nome').fill('Ana Souza');
  await page.screenshot({ path: OUT + '21-cadastro.png', fullPage: true });
  await signup(page, { name: 'Ana Souza', email: 'ana@exemplo.com', cel: '11912345678' });
  await page.getByText(/Teste grátis até/).waitFor();
  await page.screenshot({ path: OUT + '22-painel-teste-gratis.png' });
  log('cadastro com código no e-mail e no celular → painel com faixa do teste grátis');

  await page.getByRole('button', { name: 'Abrir perfil' }).click();
  await page.getByRole('heading', { name: 'Perfil' }).waitFor();
  await page.screenshot({ path: OUT + '23-perfil.png', fullPage: true });
  await page.getByRole('button', { name: /Alertas/ }).first().click();
  await page.getByText('Autorização dos dados').waitFor();
  await page.getByRole('button', { name: /Autorizo enviar/ }).click();
  await page.getByText(/Autorizado em/).waitFor();
  await page.getByText(/Aceito receber avisos/).click();
  await page.getByRole('button', { name: /Usar meu celular do cadastro/ }).click();
  await page.getByText(/Conectado:/).waitFor();
  await page.getByLabel('Limite geral por mês').fill('1.000,00').catch(async () => { await page.locator('.money input').first().fill('1.000,00'); });
  await page.getByRole('button', { name: 'Salvar limites' }).click();
  await page.getByText(/de R\$\s?1\.000,00/).first().waitFor();
  await page.screenshot({ path: OUT + '24-alertas.png', fullPage: true });
  log('alertas: consentimento, WhatsApp com opt-in, limite');

  // Assinatura vencida → tela de pagamento (com backup)
  execSync(`node -e "const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();p.subscription.updateMany({data:{validUntil:new Date(Date.now()-1000)}}).then(()=>p.\\$disconnect())"`, { env });
  await page.reload();
  await page.getByText(/Seu teste grátis terminou/).waitFor();
  await page.getByRole('button', { name: /Exportar backup/ }).waitFor();
  await page.screenshot({ path: OUT + '25-assinatura-vencida.png', fullPage: true });
  await page.getByRole('button', { name: /Pagar R\$/ }).click();
  await page.getByText(/ainda não configurado/).waitFor();
  log('vencido: app bloqueado, botão Pagar (sem MP em dev → aviso) e backup disponível');

  // Master
  const m = await newPage();
  await signup(m, { name: 'Mayck', email: 'maycksilvacf@gmail.com', cel: '11987654321' });
  await m.getByRole('button', { name: 'Abrir perfil' }).click();
  await m.getByRole('button', { name: /Painel Master/ }).click();
  await m.getByText('Assinantes ativos').waitFor();
  await m.getByText('MRR estimado').waitFor();
  await m.screenshot({ path: OUT + '26-master.png', fullPage: true });
  await m.getByRole('button', { name: 'Clientes', exact: true }).click();
  await m.getByText('ana@exemplo.com').click();
  await m.getByRole('button', { name: 'Renovar +1 mês' }).click();
  await m.getByText('Renovado por +1 mês').waitFor();
  await m.screenshot({ path: OUT + '27-master-cliente.png', fullPage: true });
  await m.getByRole('button', { name: 'Fechar' }).click();
  log('Master: painel, clientes, detalhe e renovação manual');

  await page.getByRole('button', { name: /Já paguei/ }).click();
  await page.getByText(/Saldo previsto/).waitFor();
  log('após renovação do Master, o usuário volta a usar o app');

  // Esqueci minha senha
  const f = await newPage();
  await f.goto(BASE);
  await f.getByRole('button', { name: 'Esqueci minha senha' }).click();
  await f.getByLabel('E-mail ou celular').fill('ana@exemplo.com');
  await f.getByRole('button', { name: 'Enviar link' }).click();
  await f.getByText(/Se existir uma conta/).waitFor();
  await f.waitForTimeout(300);
  const link = [...out.matchAll(/(http:\/\/localhost:\d+\/redefinir-senha\?token=[A-Za-z0-9_-]+)/g)].at(-1)[1];
  await f.goto(link);
  await f.waitForTimeout(1500);
  await f.screenshot({ path: OUT + '27-redefinir-senha.png', fullPage: true });
  await f.locator('input[autocomplete=new-password]').nth(0).fill('senha-nova-456');
  await f.locator('input[autocomplete=new-password]').nth(1).fill('senha-nova-456');
  await f.getByRole('button', { name: 'Salvar nova senha' }).click();
  await f.getByText('Senha alterada!').waitFor();
  log('esqueci minha senha → link do e-mail → nova senha');
} catch (e) {
  console.error('FALHOU:', e.message);
  console.error(out.split('\n').slice(-30).join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
  srv.kill();
}
if (errors.length) { console.error('Erros no navegador:\n' + errors.join('\n')); process.exitCode = 1; }
