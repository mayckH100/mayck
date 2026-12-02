// Validação visual da 2.3.0 (conta recorrente mensal), 412x915. Uso: npm run build && npm run build:server && node scripts/e2e-2.3.0.mjs (Playwright do mckbot; capturas em screenshots/repro/, fora do git)
import { spawn, execSync } from 'node:child_process';
import { rmSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('/workspace/work/mckbot/package.json');
const { chromium } = require('playwright');

const OUT = 'screenshots/repro/';
mkdirSync(OUT, { recursive: true });
const PORT = 3996;
const BASE = `http://localhost:${PORT}/`;
rmSync('prisma/sqlite/e2e230.db', { force: true });
const env = { ...process.env, NODE_ENV: 'development', PORT: String(PORT), SQLITE_URL: 'file:./e2e230.db', PHONE_VERIFY_PROVIDER: 'console', PUBLIC_URL: BASE.slice(0, -1) };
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
const browser = await chromium.launch({ executablePath: '/workspace/work/.pw-browsers/chromium_headless_shell-1194/chrome-linux/headless_shell' });
const ctx = await browser.newContext({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', isMobile: true, hasTouch: true });
// 02/12/2026 10:00 em São Paulo.
await ctx.clock.setFixedTime(new Date('2026-12-01T01:30:00-03:00'));
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && !/401|402|404|503/.test(m.text()) && errors.push('console: ' + m.text()));
const shot = async (name, full = false) => {
  await page.locator('#toast.show').waitFor({ state: 'detached', timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(350);
  await page.screenshot({ path: OUT + name, fullPage: full });
  log('screenshot', OUT + name);
};
const expectText = async (loc, re, what) => { const t = (await loc.innerText()).replace(/\u00a0/g, ' '); if (!re.test(t)) throw new Error(`${what}: ${t}`); };
try {
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Criar conta grátis' }).click();
  await page.getByLabel('Seu nome').fill('Mayck Teste');
  await page.getByLabel('E-mail').fill('rec@example.com');
  await page.getByLabel('Celular').fill('11987654311');
  await page.getByLabel('Senha').fill('senha-forte-123');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByText('Confirme seu e-mail').waitFor();
  await page.waitForTimeout(300);
  await page.getByLabel('Código de confirmação').fill(lastEmailCode());
  await page.getByRole('button', { name: 'Confirmar e-mail' }).click();
  await page.getByText('Confirme seu celular').waitFor();
  await page.waitForTimeout(300);
  await page.getByLabel('Código de confirmação').fill(lastPhoneCode());
  await page.getByRole('button', { name: 'Confirmar e criar conta' }).click();
  await page.getByText(/O que há de novo/).waitFor({ timeout: 8000 });
  await shot('230-00-novidades.png');
  await page.getByRole('button', { name: 'Entendi' }).click();

  await page.getByRole('button', { name: 'Nova conta' }).click();
  await page.getByPlaceholder('Ex.: Geladeira, Cartão, Aluguel').fill('Aluguel');
  await page.getByRole('switch', { name: 'Repete todo mês' }).check();
  await page.locator('#valor-parcela').fill('1.500,00');
  await page.getByLabel('Vencimento (dia do mês)').fill('31/12/2026');
  if (await page.getByLabel('Nº de parcelas').count()) throw new Error('Nº de parcelas deveria sumir');
  await expectText(page.getByTestId('total-calculado'), /Conta recorrente: entra todo mês no mesmo dia até você desativar/, 'total');
  await shot('230-01-nova-mensal.png', true);
  await page.getByRole('button', { name: 'Salvar conta mensal' }).click();
  await page.locator('.modal').waitFor({ state: 'detached', timeout: 10000 });
  await page.locator('.tab', { hasText: 'Contas' }).tap();
  await page.getByText('🔁 Mensal').first().waitFor();
  await page.getByRole('button', { name: /Ver 2 meses e pagar/ }).click();
  await page.locator('li.inst', { hasText: 'Mês 2' }).waitFor();
  await shot('230-02-lista.png', true);
  await page.getByRole('button', { name: 'Editar Aluguel' }).click();
  await page.getByRole('button', { name: 'Desativar recorrência' }).waitFor();
  await shot('230-03-editar.png', true);
  await page.getByRole('button', { name: 'Desativar recorrência' }).click();
  await shot('230-04-desativar.png');
  await page.getByRole('button', { name: 'Desativar', exact: true }).click();
  await page.waitForTimeout(500);
  await shot('230-05-desativada.png', true);
  await page.locator('.tab', { hasText: 'Início' }).tap();
  await page.waitForTimeout(800);
  await shot('230-06-inicio.png', true);
  log('fluxo ok');
} catch (e) {
  errors.push(String(e?.stack || e));
  await page.screenshot({ path: OUT + '230-erro.png', fullPage: true }).catch(() => {});
} finally {
  await browser.close();
  srv.kill();
  if (errors.length) { console.log('ERROS:\n' + errors.join('\n')); process.exitCode = 1; } else console.log('sem erros');
}
