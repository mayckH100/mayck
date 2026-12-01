// Validação visual da 2.1.1 (412x915). Uso: npm run build && npm run build:server && node scripts/e2e-2.1.1.mjs (Playwright do mckbot; capturas em screenshots/2.1.1/, fora do git)
import { spawn, execSync } from 'node:child_process';
import { rmSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('/workspace/work/mckbot/package.json');
const { chromium } = require('playwright');

const OUT = 'screenshots/2.1.1/';
mkdirSync(OUT, { recursive: true });
const PORT = 3998;
const BASE = `http://localhost:${PORT}/`;
rmSync('prisma/sqlite/e2e211.db', { force: true });
const env = { ...process.env, NODE_ENV: 'development', PORT: String(PORT), SQLITE_URL: 'file:./e2e211.db', PHONE_VERIFY_PROVIDER: 'console', PUBLIC_URL: BASE.slice(0, -1) };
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
// Mesmo instante do print do dono: 30/11/2026 01:39 em São Paulo.
await ctx.clock.setFixedTime(new Date('2026-11-30T04:39:00Z'));
const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && !/401|402|404|503/.test(m.text()) && errors.push('console: ' + m.text()));
const shot = async (name, full = false) => {
  await page.locator('#toast.show').waitFor({ state: 'detached', timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(350);
  await page.screenshot({ path: OUT + name, fullPage: full });
  log('screenshot', OUT + name);
};
const tap = (loc) => loc.tap();

try {
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Criar conta grátis' }).click();
  await page.getByLabel('Seu nome').fill('Mayck Teste');
  await page.getByLabel('E-mail').fill('teste211@example.com');
  await page.getByLabel('Celular').fill('11987654321');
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
  await page.getByText(/O que há de novo na versão 2\.1\.1/).waitFor({ timeout: 8000 });
  await shot('00-novidades.png');
  await page.getByRole('button', { name: 'Entendi' }).click();
  log('cadastro + "O que há de novo" 2.1.1');

  // Rendas: "todo dia 30" criada em 30/11 (o caso do print)
  await tap(page.locator('.tab', { hasText: 'Rendas' }));
  const novaRenda = async (desc, valor, data, { unica = false, tipoNovo } = {}) => {
    await page.getByRole('button', { name: '+ Nova' }).click();
    await page.getByPlaceholder('Ex.: Salário empresa X').fill(desc);
    if (tipoNovo) { await page.getByPlaceholder('Criar novo tipo (ex.: Aluguel recebido)').fill(tipoNovo); await page.getByRole('button', { name: 'Criar', exact: true }).click(); await page.waitForTimeout(200); }
    await page.locator('.modal .money input').fill(valor);
    if (unica) await page.getByRole('button', { name: 'Única' }).click();
    await page.locator('.modal .date-input input[inputmode=numeric]').first().fill(data);
    await page.getByRole('button', { name: 'Salvar', exact: true }).click();
    await page.locator('.modal').waitFor({ state: 'detached' });
  };
  await novaRenda('Salário Amanda', '4.000,00', '30/11/2026');
  await page.locator('.list.card').first().getByText('30/11/2026').waitFor();
  log('renda todo dia 30 aparece em 30/11/2026');
  await novaRenda('Corridas Uber', '650,00', '10/12/2026', { unica: true, tipoNovo: 'Uber' });
  await novaRenda('Novo emprego', '5.200,00', '30/03/2027');
  await page.getByText('1º recebimento').first().waitFor();
  log('renda com início futuro mostra o 1º recebimento');
  await shot('01-rendas.png', true);

  // Toque no VALOR abre a edição
  await page.locator('.list.card').nth(1).locator('.item-amount', { hasText: 'R$ 4.000,00' }).tap();
  await page.getByRole('dialog', { name: 'Editar renda' }).waitFor();
  await page.getByRole('button', { name: 'Salvar alterações' }).waitFor();
  await shot('02-editar-renda.png');
  await page.getByRole('button', { name: '🗑 Excluir' }).click();
  await page.getByRole('dialog', { name: 'Excluir esta renda?' }).waitFor();
  await shot('03-excluir-renda-confirmacao.png');
  await page.getByRole('button', { name: 'Cancelar' }).click();
  await page.locator('.modal .money input').fill('4.100,00');
  await page.getByRole('button', { name: 'Salvar alterações' }).click();
  await page.getByText('R$ 4.100,00').first().waitFor();
  log('editar renda pelo toque no valor e salvar');

  // Mais
  await tap(page.locator('.tab', { hasText: 'Mais' }));
  await page.getByText('Perfil e assinatura').waitFor();
  await shot('04-mais.png');
  await shot('04b-mais-inteira.png', true);
  await page.getByRole('button', { name: 'Renomear Uber' }).click();
  await page.getByRole('dialog', { name: 'Renomear tipo' }).locator('input').fill('Aplicativos');
  await page.getByRole('dialog', { name: 'Renomear tipo' }).getByRole('button', { name: 'Salvar' }).click();
  await page.getByText('Aplicativos', { exact: true }).waitFor();
  log('tipo renomeado');
  await page.getByRole('button', { name: 'Excluir Aplicativos' }).click();
  await page.getByText(/Mover para “Outro” e excluir/).waitFor();
  await shot('05-excluir-tipo.png');
  await page.getByRole('button', { name: /Mover para “Outro” e excluir/ }).click();
  await page.getByRole('button', { name: 'Excluir Aplicativos' }).waitFor({ state: 'detached' });
  const outroRow = await page.locator('.type-row', { hasText: 'Outro' }).innerText();
  if (!/1 renda/.test(outroRow)) throw new Error('renda não foi para Outro: ' + outroRow);
  log('tipo em uso excluído, renda movida para Outro');
  // Perfil abre pela linha
  await page.getByRole('button', { name: /Perfil e assinatura/ }).tap();
  await page.getByText(/Sair|Assinatura/).first().waitFor();
  log('Perfil abre pela linha');

  // Contas: cria 3x e edita
  await page.getByRole('button', { name: 'Nova conta' }).click();
  await page.getByPlaceholder('Ex.: Geladeira, Cartão, Aluguel').fill('Geladeira');
  await page.locator('.modal input[type=number]').fill('3');
  await page.locator('.modal .money input').fill('500');
  await page.locator('.modal .date-input input[inputmode=numeric]').first().fill('10/12/2026');
  await page.getByRole('button', { name: 'Ver parcelas' }).click();
  await page.getByRole('button', { name: 'Salvar 3 parcelas' }).click();
  await page.locator('.modal').waitFor({ state: 'detached' });
  await tap(page.locator('.tab', { hasText: 'Contas' }));
  await page.locator('.bill-amounts', { hasText: 'R$ 1.500,00' }).tap();
  await page.getByRole('dialog', { name: 'Editar conta' }).waitFor();
  const desc = await page.getByPlaceholder('Ex.: Geladeira, Cartão, Aluguel').inputValue();
  if (desc !== 'Geladeira') throw new Error('edição sem a descrição');
  await page.locator('.modal input[type=number]').fill('4');
  await page.locator('.modal select[aria-label=Categoria]').selectOption('Moradia');
  await page.getByText('4x de R$ 500,00 = R$ 2.000,00').waitFor();
  await shot('06-editar-conta.png');
  await page.getByRole('button', { name: 'Revisar e salvar' }).click();
  await page.getByRole('button', { name: 'Salvar alterações' }).click();
  await page.getByText('R$ 2.000,00').first().waitFor();
  log('conta editada para 4x (R$ 2.000,00)');
  await shot('07-contas.png');
  await page.locator('.bill-head').first().tap();
  await page.getByRole('button', { name: '🗑 Excluir' }).click();
  await page.getByRole('dialog', { name: 'Excluir esta conta?' }).waitFor();
  await shot('08-excluir-conta-confirmacao.png');
  await page.getByRole('button', { name: 'Cancelar' }).click();
  await page.getByRole('button', { name: 'Fechar' }).first().click();

  // Início: próximos recebimentos clicáveis
  await tap(page.locator('.tab', { hasText: 'Início' }));
  const pr = page.locator('.card', { hasText: 'Próximos recebimentos' });
  await pr.scrollIntoViewIfNeeded();
  await pr.locator('.item-amount').first().tap();
  await page.getByRole('dialog', { name: 'Editar renda' }).waitFor();
  log('Início: recebimento abre a renda');
  await page.getByRole('button', { name: 'Fechar' }).click();
  await pr.scrollIntoViewIfNeeded();
  await shot('09-inicio-recebimentos.png');
} catch (e) {
  errors.push('FALHA: ' + e.message);
  await page.screenshot({ path: OUT + 'erro.png', fullPage: true }).catch(() => {});
} finally {
  await browser.close();
  srv.kill(); (await import('node:fs')).writeFileSync('/tmp/pw/server.log', out);
  console.log(errors.length ? 'ERROS:\n' + errors.join('\n') : 'sem erros');
}
