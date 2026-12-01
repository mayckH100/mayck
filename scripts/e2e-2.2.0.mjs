// Validação visual da 2.2.0 (pagamento parcial e comprovantes) (412x915). Uso: npm run build && npm run build:server && node scripts/e2e-2.2.0.mjs (Playwright do mckbot; capturas em screenshots/2.2.0/, fora do git)
import { spawn, execSync } from 'node:child_process';
import { rmSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire('/workspace/work/mckbot/package.json');
const { chromium } = require('playwright');

const OUT = 'screenshots/2.2.0/';
mkdirSync(OUT, { recursive: true });
const PORT = 3997;
const BASE = `http://localhost:${PORT}/`;
rmSync('prisma/sqlite/e2e220.db', { force: true });
const env = { ...process.env, NODE_ENV: 'development', PORT: String(PORT), SQLITE_URL: 'file:./e2e220.db', PHONE_VERIFY_PROVIDER: 'console', PUBLIC_URL: BASE.slice(0, -1) };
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
// 01/12/2026 01:30 em São Paulo (dia da versão): pagamento com data padrão = hoje no fuso de SP.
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
const tap = (loc) => loc.tap();


const PNG = 'scripts/fixtures/comprovante-pix.png';
const PDF = 'scripts/fixtures/comprovante-ted.pdf';
const expectText = async (loc, re, what) => { const t = (await loc.innerText()).replace(/\u00a0/g, ' '); if (!re.test(t)) throw new Error(`${what}: ${t}`); };
const parcela = (n) => page.locator('li.inst', { hasText: `Parcela ${n}/` });

try {
  await page.goto(BASE);
  console.log('relógio da página:', await page.evaluate(() => new Date().toString()));
  await page.getByRole('button', { name: 'Criar conta grátis' }).click();
  await page.getByLabel('Seu nome').fill('Mayck Teste');
  await page.getByLabel('E-mail').fill('teste220@example.com');
  await page.getByLabel('Celular').fill('11987654322');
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
  await page.getByText(/O que há de novo na versão 2\.2\.0/).waitFor({ timeout: 8000 });
  await shot('00-novidades.png');
  await page.getByRole('button', { name: 'Entendi' }).click();
  log('"O que há de novo" 2.2.0');

  // Nova conta: só valor da parcela + nº de parcelas → total ao vivo
  await page.getByRole('button', { name: 'Nova conta' }).click();
  await page.getByPlaceholder('Ex.: Geladeira, Cartão, Aluguel').fill('Moto Honda');
  await page.locator('#valor-parcela').fill('100');
  await page.getByLabel('Nº de parcelas').fill('10');
  await expectText(page.getByTestId('total-calculado'), /Total: R\$ 1\.000,00.*10x de R\$ 100,00 = R\$ 1\.000,00/s, 'total 10x100');
  log('10x de R$ 100,00 → Total: R$ 1.000,00 ao vivo');
  await page.locator('#valor-parcela').fill('1.500,00');
  await page.getByLabel('Nº de parcelas').fill('3');
  await page.locator('.modal .date-input input[inputmode=numeric]').first().fill('10/12/2026');
  await expectText(page.getByTestId('total-calculado'), /Total: R\$ 4\.500,00/, 'total 3x1500');
  await shot('01-nova-conta-total-calculado.png');
  await page.getByRole('button', { name: 'Ver parcelas' }).click();
  await page.getByRole('button', { name: 'Salvar 3 parcelas' }).click();
  await page.locator('.modal').waitFor({ state: 'detached' });

  await tap(page.locator('.tab', { hasText: 'Contas' }));
  await expectText(page.locator('.bill').first(), /3x de R\$ 1\.500,00 = R\$ 4\.500,00/, 'resumo na lista');
  log('lista mostra 3x de R$ 1.500,00 = R$ 4.500,00');
  await page.getByRole('button', { name: /Ver 3 parcelas e pagar/ }).click();
  for (const n of [1, 2, 3]) for (const b of ['Pagar', 'Pago parcial', 'Comprovantes (0)']) await parcela(n).getByRole('button', { name: b, exact: true }).waitFor();
  await shot('02-parcelas-3-botoes.png');
  log('3 botões em todas as parcelas');

  // Pago parcial R$ 500 com foto
  await parcela(1).getByRole('button', { name: 'Pago parcial', exact: true }).click();
  await page.getByRole('dialog', { name: 'Pagamento parcial' }).waitFor();
  await page.locator('.modal .money input').fill('500');
  await page.getByTestId('comprovante-arquivo').setInputFiles(PNG);
  await page.locator('.attach img').waitFor();
  await shot('03-pago-parcial-dialogo.png');
  await page.getByRole('button', { name: 'Registrar pagamento' }).click();
  await page.getByRole('dialog', { name: 'Pagamento parcial' }).waitFor({ state: 'detached' });
  await expectText(parcela(1), /Parcial[\s\S]*R\$ 500,00 de R\$ 1\.500,00/, 'parcela 1 parcial');
  log('parcial R$ 500 → "R$ 500,00 de R$ 1.500,00"');

  // Excesso recusado
  await parcela(1).getByRole('button', { name: 'Pago parcial', exact: true }).click();
  await page.locator('.modal .money input').fill('1.200,00');
  await page.getByText(/passa do que falta pagar \(R\$\s1\.000,00\)/).first().waitFor();
  await shot('04-excesso-recusado.png');
  await page.getByRole('button', { name: 'Registrar pagamento' }).click();
  await page.getByRole('dialog', { name: 'Pagamento parcial' }).waitFor();
  log('excesso recusado');
  // 2º parcial R$ 300 com PDF
  await page.locator('.modal .money input').fill('300');
  await page.getByTestId('comprovante-arquivo').setInputFiles(PDF);
  await page.getByText('comprovante-ted.pdf').waitFor();
  await page.getByRole('button', { name: 'Registrar pagamento' }).click();
  await page.getByRole('dialog', { name: 'Pagamento parcial' }).waitFor({ state: 'detached' });
  await expectText(parcela(1), /R\$ 800,00 de R\$ 1\.500,00[\s\S]*Comprovantes \(2\)/, 'parcela 1 após 2 parciais');
  await parcela(1).scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, -140));
  await shot('05-parcela-parcial-3-botoes.png');
  log('2 parciais: R$ 800,00 de R$ 1.500,00, Comprovantes (2)');

  // Comprovantes
  await parcela(1).getByRole('button', { name: 'Comprovantes (2)' }).click();
  const dlg = page.getByRole('dialog', { name: 'Comprovantes' });
  await dlg.waitFor();
  await expectText(dlg, /Total pago[\s\S]*R\$ 800,00[\s\S]*Restante[\s\S]*R\$ 700,00/, 'totais');
  await dlg.locator('.thumb img').waitFor();
  await shot('06-lista-comprovantes.png');
  await expectText(dlg, /Pago em 01\/12\/2026/, 'data padrão hoje (SP)');
  log('lista de comprovantes com total pago e restante; data padrão 01/12/2026');
  await dlg.locator('.thumb').first().click();
  await page.locator('.overlay.full .receipt-img').waitFor();
  await shot('07-comprovante-tela-cheia.png');
  await page.locator('.overlay.full').getByRole('button', { name: 'Fechar' }).click();
  // excluir o 2º pagamento (lançado errado) → volta para R$ 500
  await dlg.locator('.pay-item').nth(1).getByRole('button', { name: 'Excluir' }).click();
  await page.getByRole('dialog', { name: 'Excluir este pagamento?' }).waitFor();
  await shot('08-excluir-pagamento-confirmacao.png');
  await page.getByRole('button', { name: 'Excluir pagamento' }).click();
  await page.getByRole('dialog', { name: 'Excluir este pagamento?' }).waitFor({ state: 'detached' });
  await expectText(dlg, /Restante[\s\S]*R\$ 1\.000,00/, 'restante após excluir');
  await dlg.getByRole('button', { name: 'Fechar' }).last().click();
  await expectText(parcela(1), /R\$ 500,00 de R\$ 1\.500,00[\s\S]*Comprovantes \(1\)/, 'parcela após excluir');
  log('excluir pagamento recalcula (R$ 500,00 de R$ 1.500,00)');

  // Pagar: quita o restante → baixa automática
  await parcela(1).getByRole('button', { name: 'Pagar', exact: true }).click();
  await page.getByRole('dialog', { name: 'Pagar parcela' }).waitFor();
  await page.getByTestId('comprovante-arquivo').setInputFiles(PNG);
  await page.locator('.attach img').waitFor();
  await page.getByRole('button', { name: /^Pagar R\$\s1\.000,00$/ }).click();
  await page.getByRole('dialog', { name: 'Pagar parcela' }).waitFor({ state: 'detached' });
  await expectText(parcela(1), /Paga[\s\S]*Comprovantes \(2\)/, 'parcela 1 paga');
  log('Pagar quita o restante e dá baixa como Paga');
  await shot('09-parcela-paga.png');

  // Conta de parcela única também tem os 3 botões; ao pagar, fica Quitada
  await page.getByRole('button', { name: '+ Nova' }).click();
  await page.getByPlaceholder('Ex.: Geladeira, Cartão, Aluguel').fill('Conta de luz');
  await page.locator('#valor-parcela').fill('189,90');
  await expectText(page.getByTestId('total-calculado'), /Total: R\$ 189,90/, 'total parcela única');
  await page.getByRole('button', { name: 'Ver parcelas' }).click();
  await page.getByRole('button', { name: 'Salvar conta' }).click();
  await page.locator('.modal').waitFor({ state: 'detached' });
  const luz = page.locator('.bill', { hasText: 'Conta de luz' });
  await luz.getByRole('button', { name: /Ver parcela e pagar/ }).click();
  await luz.getByRole('button', { name: 'Comprovantes (0)' }).waitFor();
  await luz.getByRole('button', { name: 'Pagar', exact: true }).click();
  await page.getByRole('button', { name: /^Pagar R\$\s189,90$/ }).click();
  await page.getByRole('dialog', { name: 'Pagar parcela' }).waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Quitadas' }).click();
  await expectText(page.locator('.bill', { hasText: 'Conta de luz' }), /Quitada/, 'conta quitada');
  await page.locator('.bill', { hasText: 'Conta de luz' }).getByRole('button', { name: 'Comprovantes (1)' }).waitFor();
  await shot('10-conta-quitada.png');
  log('parcela única: 3 botões e Quitada após pagar');

  // Início considera só o restante
  await tap(page.locator('.tab', { hasText: 'Início' }));
  await page.getByText('Em aberto no mês').waitFor();
  await expectText(page.locator('.hero'), /Em aberto no mês\s*R\$ 0,00|Em aberto no mês\s*R\$/, 'hero');
  await shot('11-inicio.png');
} catch (e) {
  errors.push('FALHA: ' + e.message);
  await page.screenshot({ path: OUT + 'erro.png', fullPage: true }).catch(() => {});
} finally {
  await browser.close();
  srv.kill(); (await import('node:fs')).writeFileSync('/tmp/pw/server220.log', out);
  console.log(errors.length ? 'ERROS:\n' + errors.join('\n') : 'sem erros');
}
