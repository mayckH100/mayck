# Minha Caixa Kofre (MCK)

App de finanças pessoais para celular, feito como **PWA** (instala pelo navegador no Android, funciona offline).
Todos os dados ficam **somente no aparelho** (IndexedDB): não há servidor, conta nem envio de dados.

## O que o app faz

- **Painel inicial**: saldo previsto do mês, total a receber x a pagar, gráfico dos próximos 6 meses (barras + saldo acumulado), tabela mensal, próximos vencimentos e recebimentos.
- **Fontes de renda**: Salário, Renda extra, Benefício, Outro e tipos criados por você; valor, recorrência (única ou mensal), data. Marcar como “Recebi”.
- **Contas a pagar com parcelamento automático**: informe valor total, nº de parcelas e o 1º vencimento. O app gera as parcelas mensais:
  - os centavos de arredondamento vão para a **última parcela** (ex.: R$ 1.000 em 3x = 333,33 + 333,33 + 333,34);
  - vencimento em dia que não existe cai no **último dia do mês** (31/01 → 28/02 ou 29/02 → 31/03);
  - **prévia editável** (valor e data de cada parcela) antes de salvar. Conta avulsa = 1 parcela.
- **Baixa com comprovante obrigatório**: só dá para marcar como paga anexando foto (câmera) ou arquivo (imagem ou PDF). Imagens são reduzidas para no máx. 1600 px em JPEG; PDF até 5 MB. O comprovante pode ser visto/baixado depois. É possível desfazer a baixa.
- **Leitura de boleto grátis e local**:
  - colar/digitar a linha digitável: **47 dígitos** (boleto bancário) ou **48** (convênio/arrecadação: água, luz, tributos) — também aceita o código de barras de 44 dígitos;
  - valida todos os dígitos verificadores (módulo 10 / módulo 11), extrai **valor**, **vencimento** (fator de vencimento, incluindo a **nova base de 22/02/2025**, quando o fator voltou a 1000) e **banco**, e preenche a conta;
  - leitura do código de barras pela **câmera** (ZXing, formato ITF);
  - envio do **PDF do boleto**: extrai a linha digitável do texto com pdf.js; se não achar (ex.: PDF escaneado), avisa e pede a digitação.
- **Pop-up de pendências no centro da tela** ao abrir o app e ao voltar para ele: contas vencidas, vencendo hoje e nos próximos 3 dias, com “Pagar agora (anexar comprovante)” e “Lembrar depois” (adia por 2 horas). Notificação do navegador opcional (ativada em “Mais”).
- **Backup**: exportar/importar um arquivo JSON com tudo, inclusive os comprovantes em base64 (para trocar de celular).
- **Em breve**: tela informativa sobre consulta automática de boletos (DDA/Open Finance) e pendências no CPF — sem nenhuma integração nesta versão.

Moeda em BRL, datas em dd/mm/aaaa (o campo de data usa esse formato em qualquer idioma do navegador), “hoje” calculado no fuso America/Sao_Paulo.

## Tecnologias

Vite + React + TypeScript · Dexie (IndexedDB) · Recharts · @zxing/browser · pdfjs-dist · Vitest.
O service worker é gerado no build por um plugin pequeno em `vite.config.ts` (sem dependências extras).

## Como rodar

Pré-requisito: Node.js 20 ou mais novo.

```bash
npm install
npm run dev        # desenvolvimento em http://localhost:5173
npm test           # testes unitários (Vitest)
npm run build      # gera a versão final em dist/
npm run preview    # serve o dist/ em http://localhost:4173
```

> A câmera e a instalação como app exigem **HTTPS** (ou `localhost`). Para testar no celular na mesma rede,
> use a versão publicada (abaixo) ou um túnel HTTPS.

### Testes de ponta a ponta (opcional)

`scripts/e2e-screenshots.mjs` usa Playwright para percorrer o app (renda, parcelamento, boleto, PDF, pop-up,
baixa com comprovante, backup, offline) e salvar screenshots em `screenshots/`. Playwright não é dependência do
projeto; para usar: `npm i -D playwright && npx playwright install chromium`, rode `npm run preview` e, em outro
terminal, `node scripts/e2e-screenshots.mjs` (ajuste `BASE`/`OUT` se precisar).

## Instalar no Android

1. Abra o endereço publicado no **Chrome**.
2. Menu ⋮ → **Instalar app** (ou “Adicionar à tela inicial”).
3. O Kofre abre em tela cheia e funciona sem internet.

## Publicar de graça (quando quiser)

O app é 100% estático: basta publicar a pasta `dist/`. O `base: './'` no `vite.config.ts` permite servir na raiz
ou em subpasta.

### Opção 1 — Render (Static Site, plano gratuito)

1. Suba o projeto para um repositório no GitHub.
2. No Render: **New → Static Site** e conecte o repositório.
3. Build Command: `npm ci && npm run build` · Publish Directory: `dist`.
4. (Opcional) Em *Headers*, adicione para `/sw.js`: `Cache-Control: no-cache`, para as atualizações chegarem rápido.

### Opção 2 — GitHub Pages

1. Suba o projeto para um repositório no GitHub.
2. Em **Settings → Pages**, escolha *GitHub Actions* e use um workflow que rode `npm ci && npm run build` e
   publique `dist/` (ex.: actions `actions/upload-pages-artifact` + `actions/deploy-pages`).
3. O endereço fica `https://SEU-USUARIO.github.io/NOME-DO-REPO/` — funciona por causa do `base: './'`.

Ambas as opções dão HTTPS automaticamente (necessário para câmera, instalação e service worker).

## Estrutura

```
src/
  lib/            regras de negócio puras + banco local
    dates.ts        datas ISO, fuso SP, soma de meses com “último dia do mês”
    money.ts        centavos, formatação e leitura de valores em BRL
    installments.ts geração de parcelas
    boleto.ts       validador/parser de linha digitável e código de barras
    projection.ts   ocorrências de renda e resumo mensal
    pending.ts      pendências (vencidas / hoje / 3 dias)
    receipts.ts     comprovantes (compressão, baixa obrigatória)
    backup.ts       exportar/importar JSON
    pdfBoleto.ts    extração de texto de PDF (pdf.js, carregado sob demanda)
    scanner.ts      câmera + ZXing (carregado sob demanda)
    db.ts           schema Dexie
    __tests__/      testes Vitest
  components/     UI reutilizável (modal, campos, comprovante, leitor de boleto)
  pages/          Painel, Contas, Nova conta, Rendas, Mais, Em breve
  sw-template.js  service worker (lista de arquivos injetada no build)
public/           manifest, ícones (cofre com “K”, SVG + PNG)
```

## Limitações conhecidas

- Boletos de arrecadação (48 dígitos) não têm campo padrão de vencimento; o app tenta reconhecer uma data
  AAAAMMDD no campo livre e marca como “estimado”. Se não achar, informe a data manualmente.
- O fator de vencimento repete após 22/02/2025; o app escolhe a data (base antiga ou nova) mais próxima de hoje.
- Avisos com o app fechado (push) exigiriam servidor; nesta versão o aviso aparece ao abrir/voltar ao app.
- Os dados vivem no navegador do aparelho: limpar dados do Chrome apaga tudo. Faça backup.
