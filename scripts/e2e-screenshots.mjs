import { chromium } from 'playwright';
const BASE = process.env.BASE || 'http://localhost:4173/';
const OUT = '/workspace/work/minha-caixa-kofre/screenshots/';
const ITAU = '34191091233456701234856789012301116560000015090';
const log = (...a) => console.log('✓', ...a);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));

await page.goto(BASE);
await page.getByText('Bem-vindo ao seu Kofre').waitFor();
log('app carregou, onboarding visível');
await page.getByText(/O que há de novo na versão/).waitFor({ timeout: 5000 });
await page.screenshot({ path: OUT + '00-novidades-2.1.0.png' });
await page.getByRole('button', { name: 'Entendi' }).click();
log('"O que há de novo" (2.1.0) exibido uma vez');

// Renda
await page.getByRole('button', { name: 'Rendas' }).click();
await page.getByRole('button', { name: '+ Nova' }).click();
await page.getByPlaceholder('Ex.: Salário empresa X').fill('Salário');
await page.locator('.modal .money input').fill('3.200,00');
await page.locator('.modal .date-input input[inputmode=numeric]').first().fill('05/12/2026');
await page.getByRole('button', { name: 'Salvar' }).click();
await page.getByText('todo dia 5').waitFor();
log('renda mensal criada');
await page.getByRole('button', { name: '+ Nova' }).click();
await page.getByPlaceholder('Ex.: Salário empresa X').fill('Salário CLT');
await page.getByRole('button', { name: 'Salário bruto (CLT)' }).click();
await page.locator('.salario-fields .money input').first().fill('6.000,00');
await page.locator('.desconto-row label', { hasText: 'Vale-transporte' }).click();
await page.locator('.desconto-row.on .money input').first().fill('400');
await page.getByText('Salário líquido').waitFor();
await page.screenshot({ path: OUT + '01b-salario-bruto.png', fullPage: true });
await page.locator('.modal .date-input input[inputmode=numeric]').first().fill('05/12/2026');
await page.getByRole('button', { name: 'Salvar' }).click();
await page.getByText(/líquido de R\$ 6\.000,00 bruto/).waitFor();
log('salário pelo bruto: demonstrativo e líquido salvo');
await page.getByRole('button', { name: '+ Nova' }).click();
await page.getByPlaceholder('Ex.: Salário empresa X').fill('Freela site');
await page.getByPlaceholder('Criar novo tipo (ex.: Aluguel recebido)').fill('Freelance');
await page.getByRole('button', { name: 'Criar' }).click();
await page.locator('.modal .money input').fill('800');
await page.getByRole('button', { name: 'Única' }).click();
await page.locator('.modal .date-input input[inputmode=numeric]').first().fill('15/01/2027');
await page.getByRole('button', { name: 'Salvar' }).click();
await page.getByText('Freelance · em 15/01/2027').waitFor();
log('tipo de renda criado pelo usuário + renda única');

// Conta parcelada
await page.getByRole('button', { name: 'Nova conta' }).click();
await page.getByPlaceholder('Ex.: Geladeira, Cartão, Aluguel').fill('Geladeira');
await page.locator('.modal input[type=number]').fill('3');
await page.getByRole('button', { name: 'Valor total' }).click();
await page.locator('.modal .money input').fill('1.000');
await page.locator('.modal .date-input input[inputmode=numeric]').fill('31/12/2026');
await page.getByText('(última R$').waitFor();
log('modo valor total: 1.000 em 3x com os centavos na última');
await page.locator('.modal input[type=number]').fill('10');
await page.getByRole('button', { name: 'Valor da parcela' }).click();
await page.locator('.modal .money input').fill('100');
await page.getByText('10x de R$ 100,00 = R$ 1.000,00').waitFor();
await page.locator('.modal .date-input input[inputmode=numeric]').fill('30/11/2026');
await page.getByRole('button', { name: 'Ver parcelas' }).click();
await page.getByText('Confira as parcelas').waitFor();
const dates = await page.locator('.preview-row .date-input input[inputmode=numeric]').evaluateAll((els) => els.map((e) => e.value));
if (dates.length !== 10 || dates[0] !== '30/11/2026' || dates[3] !== '28/02/2027' || dates[9] !== '30/08/2027') throw new Error('datas erradas ' + dates);
log('prévia: 10 parcelas, fev/2027 caiu em 28/02');
await page.locator('#toast.show').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {}); await page.waitForTimeout(400);
await page.screenshot({ path: OUT + '02-previa-parcelas.png' });
await page.getByRole('button', { name: 'Salvar 10 parcelas' }).click();
await page.getByText('10 parcelas criadas').waitFor();
log('10 parcelas salvas');

// Boleto por linha digitável
await page.locator('.tab', { hasText: 'Contas' }).click();
await page.getByRole('button', { name: 'Boleto', exact: true }).click();
await page.locator('.boleto-reader textarea').fill(ITAU);
await page.getByText('✔ Boleto válido').waitFor();
await page.getByText('Vencimento: 10/12/2026').waitFor();
const val = await page.locator('.modal .money input').first().inputValue();
if (val !== '150,90') throw new Error('valor do boleto não preenchido: ' + val);
log('boleto lido: Itaú R$ 150,90 venc. 10/12/2026, formulário preenchido');
await page.locator('#toast.show').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {}); await page.waitForTimeout(400);
await page.screenshot({ path: OUT + '04-leitura-boleto.png' });
await page.getByRole('button', { name: 'Ver parcelas' }).click();
await page.getByRole('button', { name: 'Salvar conta' }).click();

// Boleto inválido
await page.getByRole('button', { name: 'Boleto', exact: true }).click();
await page.locator('.boleto-reader textarea').fill(ITAU.slice(0, 9) + '9' + ITAU.slice(10));
await page.getByText('Dígito verificador do campo 1 inválido').waitFor();
log('boleto com DV errado rejeitado');

// PDF de boleto
const pdfPage = await ctx.newPage();
await pdfPage.setContent(`<h1>Boleto teste</h1><p>Linha digitável: 34191.09123 34567.012348 56789.012301 1 16560000015090</p>`);
const pdfBuf = await pdfPage.pdf({ format: 'A4' });
await pdfPage.close();
await page.locator('.boleto-reader input[type=file]').setInputFiles({ name: 'boleto.pdf', mimeType: 'application/pdf', buffer: pdfBuf });
await page.getByText('✔ Boleto válido').waitFor({ timeout: 20000 });
log('linha digitável extraída de PDF com pdf.js');
await page.getByRole('button', { name: 'Cancelar' }).click();

// Conta avulsa vencida
await page.getByRole('button', { name: '+ Nova' }).click();
await page.getByPlaceholder('Ex.: Geladeira, Cartão, Aluguel').fill('Internet');
await page.locator('.modal .money input').fill('99,90');
await page.locator('.modal .date-input input[inputmode=numeric]').fill('25/11/2026');
await page.getByRole('button', { name: 'Ver parcelas' }).click();
await page.getByRole('button', { name: 'Salvar conta' }).click();
await page.getByText('Conta cadastrada').waitFor();
await page.locator('.bill-head', { hasText: 'Internet' }).waitFor();
log('conta avulsa criada');

// Pop-up ao reabrir
await page.reload();
await page.getByText('Contas pedindo atenção').waitFor();
await page.waitForTimeout(600);
const n = await page.locator('.pending-list li').count();
log('pop-up central de pendências ao abrir, itens:', n);
await page.locator('#toast.show').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {}); await page.waitForTimeout(400);
await page.screenshot({ path: OUT + '03-popup-pendencias.png' });

// Pagar sem comprovante não pode
await page.locator('.pending-list li').first().getByRole('button').click();
await page.getByText('Registrar pagamento').waitFor();
if (!(await page.getByRole('button', { name: 'Confirmar pagamento' }).isDisabled())) throw new Error('confirmar deveria estar desabilitado');
log('confirmar desabilitado sem comprovante');
await page.locator('.modal input[type=file]:not([capture])').setInputFiles('/workspace/work/minha-caixa-kofre/public/icons/icon-512.png');
await page.getByAltText('Prévia do comprovante').waitFor();
await page.getByRole('button', { name: 'Confirmar pagamento' }).click();
await page.getByText('Pagamento registrado com comprovante').waitFor();
log('baixa com comprovante registrada');
if (await page.getByRole('button', { name: 'Lembrar depois' }).isVisible()) await page.getByRole('button', { name: 'Lembrar depois' }).click();

// Ver comprovante
await page.locator('.tab', { hasText: 'Contas' }).click();
await page.getByRole('button', { name: 'Quitadas' }).click();
await page.getByText('Internet').click();
await page.getByRole('button', { name: '🧾 Comprovante' }).click();
await page.locator('.receipt-img').waitFor();
log('comprovante visualizado');
await page.getByRole('button', { name: 'Fechar' }).click();

// Recebimento
await page.getByRole('button', { name: 'Rendas' }).click();
await page.getByRole('button', { name: 'Recebi' }).first().click();
await page.getByText('Marcado como recebido').waitFor();
log('recebimento marcado');

// Painel
await page.getByRole('button', { name: 'Início' }).click();
await page.locator('.recharts-bar-rectangle').first().waitFor({ state: 'attached' });
await page.waitForTimeout(3600);
await page.locator('#toast.show').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {}); await page.waitForTimeout(400);
await page.screenshot({ path: OUT + '01-painel.png' });
await page.evaluate(() => window.scrollTo(0, 560));
await page.waitForTimeout(300);
await page.locator('#toast.show').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {}); await page.waitForTimeout(400);
await page.screenshot({ path: OUT + '05-painel-vencimentos.png' });
await page.evaluate(() => window.scrollTo(0, 0));
log('painel com gráfico');

// Backup
const [dl] = await Promise.all([page.waitForEvent('download'), (async () => { await page.getByRole('button', { name: 'Mais' }).click(); await page.getByRole('button', { name: '⬇ Exportar backup' }).click(); })()]);
const path = await dl.path();
const fs = await import('fs');
const json = JSON.parse(fs.readFileSync(path, 'utf8'));
log('backup exportado:', json.installments.length, 'parcelas,', json.receipts.length, 'comprovante(s) base64 len', json.receipts[0].data.length);
await page.getByText('Em breve', { exact: false }).first().click();
await page.getByText('Seus boletos chegando sozinhos').waitFor();
log('tela Em breve');

// Offline
const swOk = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; return !!r.active; });
log('service worker ativo:', swOk);
await page.waitForTimeout(1500);
await ctx.setOffline(true);
await page.reload();
await page.locator('.topbar').waitFor();
log('recarregou OFFLINE com sucesso');
await ctx.setOffline(false);

console.log('ERROS:', errors.length ? errors : 'nenhum');
await browser.close();
