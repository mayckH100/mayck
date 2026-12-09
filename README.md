# Minha Caixa Kofre (MCK)

App de finanças pessoais para celular, feito como **PWA** (instala pelo navegador no Android, funciona offline).

**Versão 2.11.0**: importar extrato do banco em **OFX ou PDF**, com revisão (entrada/saída, categoria, origem) antes de gravar e resumo do período. Desde a 2.10.2 o Início tem as abas "Este mês" e "Dívida total".

**Versão 2.10.1**: a MCK Kofre IA mostra "digitando..." e responde ~10 s após a pergunta (uma por vez).

**Versão 2.10.0**: MCK Kofre IA — botão flutuante para perguntar sobre os gastos ("quanto gastei em novembro?", "maior
despesa", "compare com o mês passado"); só consulta, valores calculados no aparelho. Veja o [CHANGELOG](CHANGELOG.md).

**Versão 2.8.0**: seus dados na nuvem — cópia cifrada na conta (com comprovantes), salvamento automático, restaurar em
outro aparelho e escolha em conflito (Mais > Seus dados na nuvem).

**Versão 2.7.1**: comprovantes pelo WhatsApp mais confiáveis — o remetente é reconhecido também quando chega como LID
(campos alternativos e mapa LID→PN do Baileys) e em mais formatos de número; quem manda foto sem ter permitido recebe a
instrução (uma vez a cada 10 min); logs de diagnóstico `[wa-in]`/`[comprovantes]` sem conteúdo e com o número mascarado.

**Versão 2.7.0**: despesas pela foto do comprovante mandada ao WhatsApp do Kofre — leitura com IA (Gemini), confirmação
pelo WhatsApp quando há dúvida e importação automática no app (veja “Comprovantes pelo WhatsApp”).

**Versão 2.6.0**: o cliente permite os avisos no WhatsApp com um toque — o app abre a conversa com o número do Kofre
com uma mensagem e um código prontos; ao enviar, o número fica ligado à conta (veja “Permissão pelo WhatsApp”).

**Versão 2.5.0**: WhatsApp por **QR Code ou código de pareamento** (Baileys, não oficial, grátis) no Painel Master →
WhatsApp: o dono conecta o próprio número e os códigos do celular e os alertas saem por ele (veja “WhatsApp por QR Code”).

**Versão 2.4.0**: compartilhar com parceiro/família só por convite — login e senha criados na hora, contas sincronizadas
entre os celulares do grupo (veja “Compartilhamento” abaixo).

**Versão 2.3.0**: conta recorrente mensal (ex.: aluguel) — "🔁 Repete todo mês" na Nova conta.

**Versão 2.1.0**: salário pelo bruto (INSS, IRRF 2026 com a isenção até R$ 5 mil, descontos da empresa e FGTS) e conta pelo valor da parcela. Veja o [CHANGELOG](CHANGELOG.md).

**Versão 2.0.0**: conta com login, assinatura paga (R$ 15/mês, 2 dias grátis) e alertas por WhatsApp/e-mail.
Os **dados financeiros continuam no aparelho** (IndexedDB). O servidor guarda só a conta (nome, e-mail, celular,
foto), a assinatura, os pagamentos e as configurações — e, **apenas se a pessoa ligar os Alertas e autorizar**,
uma cópia mínima das contas (descrição, valor, vencimento, status, categoria) e o total gasto no mês.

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
- **Em breve**: novidades da 2.0 e o que vem depois (dados na nuvem, DDA/Open Finance, pendências no CPF) — sem integração.

### Novo na 2.0 (fluxos copiados/adaptados do MCKBOT)

- **Cadastro** (nome, e-mail, celular, senha com bcrypt) → **código de 6 dígitos no e-mail** → **código de 6 dígitos no
  celular** (WhatsApp Cloud API ou SMS Twilio). A conta só nasce depois dos dois códigos e já começa o **teste grátis de
  2 dias**, sem cartão. Códigos valem 15 min, 5 tentativas, reenvio após 60 s. E-mail já cadastrado recebe o aviso
  “você já tem conta” (não revela quais e-mails existem).
- **Login** por e-mail ou celular; sessão em **cookie httpOnly** (30 dias, hash HMAC no banco) com proteção CSRF;
  bloqueio de 15 min após 5 senhas erradas; limites de tentativas por IP/e-mail.
- **Esqueci minha senha**: link por e-mail válido por **1 hora, uso único**; ao trocar, encerra todas as sessões.
- **Planos públicos** na tela de login (preço e dias de teste lidos do servidor, os mesmos que o Master edita).
- **Assinatura pelo Mercado Pago** (mesma conta CNPJ do MCKBOT), Pix e cartão via **Checkout Pro**: pagamento
  aprovado soma 1 mês a partir do vencimento (ou de agora, se já venceu). Ao vencer, a conta fica **VENCIDA na hora**
  (sem cron) e o app mostra a tela de assinatura com **Pagar** — mas **Exportar backup** continua disponível.
  Webhook com validação **x-signature** (`MP_WEBHOOK_SECRET`), **idempotente por payment id**, e o pagamento é sempre
  **consultado na API do MP** antes de ativar. Estorno/chargeback/cancelamento **desfaz o ciclo**. O retorno do checkout
  (`?payment_id=`) também confirma na hora. Lembrete por e-mail 1 dia antes de vencer (8h–21h).
- **Offline**: o status da assinatura fica em cache por até 72 h (nunca além do vencimento) e é revalidado ao abrir com
  internet, ao voltar para o app e ao reconectar.
- **Master** (`SUPERADMIN_EMAILS`, e-mail confirmado): acesso livre sem pagar e **Painel Master** (modelo do MCKBOT):
  - **Painel**: ativos, em teste, vencidos/bloqueados, novos em 7 e 30 dias, receita do mês, MRR estimado, atividade recente;
  - **Clientes**: busca (nome, e-mail, celular), filtro por status, paginação, **exportar CSV**; detalhe com e-mail/celular
    confirmados, assinatura, vencimento, pagamentos, cupons, último acesso (nenhum dado financeiro do aparelho);
    ações **estender N dias**, **renovar +1 mês**, **reativar teste**, **bloquear/desbloquear**, **reenviar confirmação de e-mail**;
  - **Pagamentos** do Mercado Pago (status e valor), **Renovações** (vencem em 7 dias / vencidos);
  - **Cupons** (percentual ou fixo, validade, limite de usos, só 1º pagamento; aplicados no checkout, uso contado só com
    pagamento aprovado e desfeito no estorno); **Novidades** (pop-up para os usuários logados, com visto/fechado);
  - **Atividade**: auditoria das ações do Master e dos eventos (cadastro, pagamento aprovado, estorno); **Config**: preço e teste.
- **Perfil**: editar nome, trocar senha (pede a atual; encerra as outras sessões), **foto** (reduzida no aparelho para
  até 512×512; o servidor confere os bytes e aceita até 300 KB; guardada no banco).
- **Alertas** (Perfil → Alertas): conectar o **WhatsApp** com **opt-in explícito** e código (ou usar o celular já
  confirmado no cadastro), escolher **canais** (WhatsApp, e-mail) e **avisos**: conta/parcela perto de vencer (dias
  antes configurável, padrão 3, e no dia), **boleto novo cadastrado** e **limite de gastos** (mensal geral e por
  categoria; aviso em 80% e acima de 100%). O painel mostra quanto já foi gasto do limite.
  Com **consentimento na tela**, o app sincroniza só o mínimo; retirar a autorização apaga a cópia do servidor.
  Um **agendador interno** (a cada 15 min) dispara os avisos, **no máximo um por conta, por tipo e por dia**
  (registro único gravado antes do envio), entre 8h e 21h.

Moeda em BRL, datas em dd/mm/aaaa (o campo de data usa esse formato em qualquer idioma do navegador), “hoje” calculado no fuso America/Sao_Paulo.

## Comprovantes pelo WhatsApp (2.7.0)

- O cliente que deu permissão (2.6.0) manda a **foto (ou PDF) do comprovante, cupom, nota ou recibo** para o número do
  Kofre. Precisa de assinatura/teste ativo (Master sempre pode). Até 5 MB por arquivo e 30 por dia
  (`KOFRE_COMPROVANTES_DIA`).
- A IA (Google Gemini, `server/comprovantes/extrator.ts`) lê valor total, data, estabelecimento, categoria e forma de
  pagamento (crédito, débito, Pix, dinheiro…) com a confiança de cada campo. Exemplo: restaurante R$ 85,90 no crédito →
  Descrição "Restaurante", Categoria "Alimentação".
- Tudo confiável: a despesa é lançada e o Kofre responde o resumo (“Responda DESFAZER para cancelar”). Algum campo em
  dúvida: o Kofre mostra o resumo com “?” e pede **SIM** ou uma correção (`valor 85,90 / data 01/12 / categoria
  alimentação / pagamento pix`); **NÃO**/CANCELAR descarta. Pendências vencem em 24 h.
- Duplicados não entram: mesma foto (sha256) ou mesmo gasto (valor + data + estabelecimento) → “Esse comprovante já foi
  enviado em DD/MM”.
- Os dados financeiros continuam no aparelho: o servidor guarda só a caixa de entrada (`ComprovanteLancamento`). Ao
  abrir o app (e ao voltar para ele), as despesas confirmadas são criadas no celular — parcela única já paga, com o
  comprovante anexado, forma de pagamento e **Origem: Comprovante via WhatsApp** — e o servidor marca como importadas.
  Em grupo compartilhado, elas vão para os outros celulares pela sincronização normal. No Início, “Aguardando
  confirmação” permite conferir, corrigir ou cancelar pelo app.
- Privacidade: imagens nunca vão para log e são apagadas do servidor 7 dias depois de importadas/canceladas.
- Variáveis (opcionais): `GEMINI_API_KEY` (liga a leitura; sem ela o Kofre responde que a leitura automática ainda não
  está disponível e o Master → WhatsApp mostra “desativada (falta chave da IA)”), `KOFRE_IA_MODEL` (padrão
  `gemini-2.5-flash-lite`), `KOFRE_COMPROVANTES_DIA` (padrão 30).

## Permissão pelo WhatsApp (2.6.0)

- Pop-up **“Receber avisos no WhatsApp?”** (Permitir no WhatsApp / Agora não) para quem ainda não permitiu, só quando o
  WhatsApp do Kofre está conectado no Master. “Agora não” volta a perguntar depois de 7 dias; quem respondeu SAIR não
  é convidado de novo. Em **Perfil → Alertas**, o botão principal é **Permitir no WhatsApp**; o código pelo número
  (fluxo antigo) fica em “Prefiro receber um código”.
- O app pede `POST /api/alertas/whatsapp/permitir` e abre `https://wa.me/<número do Kofre>?text=…Código: XXXXXX`.
  O código vale 30 minutos e uma vez só. Quando a mensagem chega, o número que mandou fica confirmado, com opt-in, e o
  canal WhatsApp liga; o cliente recebe uma confirmação. Código inválido/expirado: uma ajuda por remetente a cada 10 min.
- O Master → WhatsApp mostra quantos clientes deram permissão. Nenhuma variável de ambiente nova.

## WhatsApp por QR Code (2.5.0)

- **Painel Master → WhatsApp** (só Master): status (desconectado / conectando / aguardando leitura / conectado + número),
  **Conectar por QR Code** (imagem que se renova sozinha), **Conectar por código** (número com DDI → código de 8
  caracteres para *Aparelhos conectados → Conectar com número de telefone*), **Desconectar** (remove o aparelho do
  celular e apaga a sessão), **Enviar mensagem de teste**, chave **Usar WhatsApp para alertas e verificação** e
  **máximo de mensagens por hora**.
- Nenhum número fixo no código: vale o número que o dono parear. Sessão do Baileys (credenciais + chaves do Signal) na
  tabela `WaAuthState`, **cifrada com AES-256-GCM** com chave derivada (HKDF) do `SESSION_SECRET` já existente — nada de
  variável nova. Reinício/“sono” do Render não perde a sessão: ao subir, o servidor reconecta sozinho. Trocar o
  `SESSION_SECRET` invalida a sessão (é só ler o QR de novo). Trava no banco (`WaSession.leaseOwner`) impede duas
  instâncias (deploy) de usarem a sessão ao mesmo tempo; no SIGTERM as chaves pendentes são gravadas antes de sair.
- **Uso**: com a sessão conectada (ou reconectando) e a chave ligada, o provedor do código do celular vira `qr`
  automaticamente, mesmo com `PHONE_VERIFY_PROVIDER=off` (só `twilio`/`console` escolhidos de propósito continuam
  valendo); os Alertas também saem por ele (texto simples, sem modelos da Meta). Desconectado: volta ao comportamento
  anterior (Cloud API se configurada, senão e-mail / sem confirmação do celular). Se o número não tiver WhatsApp ou o
  limite da hora estourar no cadastro, a conta é criada sem confirmar o celular (como antes), sem travar.
- **Proteção contra bloqueio**: uma mensagem por vez, espera aleatória de 3 a 8 s entre elas, máximo por hora (padrão
  60, no Master), códigos com prioridade sobre alertas, horário de silêncio dos alertas (21h–8h), só envia alertas a
  quem confirmou o número **e** deu opt-in, toda mensagem termina com “Responda SAIR para não receber mais”. A resposta
  **SAIR** (ou PARAR/STOP, sozinha) de um cliente desliga o WhatsApp dos Alertas e grava `WaOptOut`; reconectar em
  Perfil → Alertas desfaz. Mensagens de quem não é cliente, grupos, listas, status e canais são ignorados (é o número
  pessoal do dono): não marca online, não baixa histórico.
- Opcionais (todas com padrão): `WA_QR_MAX_PER_HOUR` (padrão inicial do máximo/hora), `WA_QR_MIN_DELAY_MS` /
  `WA_QR_MAX_DELAY_MS` (3000/8000), `WA_QR_SEND_WAIT_MS` (espera a reconexão antes de desistir, 25000),
  `WA_WEB_VERSION` (força a versão do WhatsApp Web se o WhatsApp recusar com 405).

## Compartilhamento (2.4.0)

- Só existe se o dono ligar em **Mais → Compartilhar com parceiro/família**. Sem isso, os dados financeiros continuam
  só no aparelho.
- Com o compartilhamento ligado, contas, parcelas, pagamentos, rendas, recebimentos, tipos de renda e comprovantes
  (até 1,5 MB cada, em base64) ficam na tabela `SharedRecord` do grupo para os aparelhos sincronizarem
  (`/api/compartilhado/sync`). Última gravação vence; exclusão vira lápide. Comprovantes maiores ficam só no aparelho
  de quem lançou.
- O convidado recebe login (`nome.sobrenome.NNN`) e senha gerados pelo servidor, entra com eles (ou com o e-mail, se
  informado) e usa a assinatura do dono. O dono gera nova senha ou remove o acesso a qualquer momento.
- Limitações: conflito simultâneo no mesmo registro fica com a última gravação (relógio do aparelho); a busca usa o
  horário do servidor com 5 s de folga; o Painel Master lista os convidados como clientes comuns.

## Tecnologias

Front: Vite + React + TypeScript · Dexie (IndexedDB) · Recharts · @zxing/browser · pdfjs-dist.
Servidor (`server/`): Node 22 + TypeScript + Express + Prisma (PostgreSQL em produção, SQLite nos testes) ·
bcryptjs · zod · helmet · express-rate-limit · nodemailer. Testes: Vitest + Supertest.
Um único Web Service serve a API em `/api` e o app (`dist/`) na raiz. `GET /healthz` e `GET /api/versao`.

## Como rodar (desenvolvimento)

Pré-requisito: Node.js 22.

```bash
npm install
npm run dev:api    # API em http://localhost:3000 (SQLite local em prisma/sqlite/dev.db)
npm run dev        # app em http://localhost:5173 (chama a API pelo proxy do Vite)
npm test           # testes do app e do servidor (unitários + integração)
npm run typecheck  # TypeScript do app e do servidor
```

Em dev, **e-mails e códigos aparecem no console da API** (nada é enviado). Para virar Master localmente,
rode a API com `SUPERADMIN_EMAILS=seu@email.com`.

> A câmera e a instalação como app exigem **HTTPS** (ou `localhost`).

### Testes de ponta a ponta (opcional)

Playwright não é dependência do projeto (`npm i -D playwright && npx playwright install chromium`).
- `scripts/e2e-conta.mjs`: sobe o servidor compilado com SQLite e percorre login, cadastro com os dois códigos,
  alertas, assinatura vencida, Master e “Esqueci minha senha” (`npm run build && npm run build:server && node scripts/e2e-conta.mjs`).
- `scripts/e2e-screenshots.mjs`: fluxo das funções financeiras (versão 0.1).

## Instalar no Android

1. Abra o endereço publicado no **Chrome**.
2. Menu ⋮ → **Instalar app** (ou “Adicionar à tela inicial”).
3. O Kofre abre em tela cheia e funciona sem internet.

## Publicar no Render (grátis) com PostgreSQL grátis (Supabase)

1. **Banco**: crie um projeto grátis no [Supabase](https://supabase.com) → *Project Settings → Database →
   Connection string* (URI, porta 5432, modo *Session*). Essa é a `DATABASE_URL`.
2. Suba o projeto para um repositório no GitHub.
3. No Render: **New → Blueprint** e aponte para o repositório (usa o `render.yaml`: Web Service Node, plano free,
   `npm ci && npm run build:render`, `npm start`, health check `/healthz`). Ou crie um **Web Service** manualmente
   com esses mesmos comandos.
4. Preencha as variáveis (lista completa em `.env.example`):
   `DATABASE_URL`, `SESSION_SECRET` (o blueprint gera), `PUBLIC_URL` (ex.: `https://minha-caixa-kofre.onrender.com`),
   `SUPERADMIN_EMAILS=maycksilvacf@gmail.com`, `MP_ACCESS_TOKEN`, `MP_WEBHOOK_SECRET`, `BREVO_API_KEY` (ou `SMTP_*`),
   `SMTP_FROM`, `PHONE_VERIFY_PROVIDER`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`.
5. O `npm start` aplica as migrações (`prisma migrate deploy`) e sobe o servidor.
6. **Mercado Pago** (mesma conta do MCKBOT): em *Suas integrações → (aplicação) → Webhooks*, cadastre
   `<PUBLIC_URL>/api/billing/mp/webhook` com o evento **Pagamentos** e copie a *assinatura secreta* para
   `MP_WEBHOOK_SECRET`. Os pagamentos do Kofre usam a referência `kofre|…`, então não se misturam com os do MCKBOT.
7. Entre com o e-mail do Master (depois de confirmar o e-mail no cadastro) e ajuste preço/teste no Painel Master.

> Render Free “dorme” sem acesso: o agendador de alertas e lembretes roda quando o serviço está acordado
> (na próxima rodada, os avisos pendentes do dia saem). Para avisos pontuais, use um monitor (ex.: UptimeRobot)
> chamando `/healthz` a cada 10–15 min, ou um plano pago.

### Modelos do WhatsApp para aprovar na Meta (WhatsApp Manager → Modelos de mensagem, idioma pt_BR)

| Nome | Categoria | Corpo sugerido (variáveis) |
|---|---|---|
| `kofre_codigo_verificacao` | Autenticação | `{{1}} é o seu código de verificação.` + botão “Copiar código” (código do cadastro e da conexão do WhatsApp) |
| `kofre_conta_vence` | Utilidade | `Olá, {{1}}! Sua conta {{2}} de {{3}} vence {{5}}, em {{4}}. Abra o Minha Caixa Kofre para conferir.` |
| `kofre_conta_vence_hoje` | Utilidade | `Olá, {{1}}! Sua conta {{2}} de {{3}} vence hoje. Depois de pagar, marque como paga no app.` |
| `kofre_boleto_novo` | Utilidade | `Olá, {{1}}! O boleto {{2}} de {{3}} foi cadastrado. Próximo vencimento: {{4}}.` |
| `kofre_limite_gastos` | Utilidade | `Olá, {{1}}! Você já usou {{2}} do seu limite de gastos {{3}}: {{4}} de {{5}} neste mês.` |

A ordem das variáveis precisa ser exatamente essa. Se a Meta aprovar com outro nome, informe-o em
`WHATSAPP_TEMPLATE_CODIGO`, `WHATSAPP_TEMPLATE_VENCE`, `WHATSAPP_TEMPLATE_VENCE_HOJE`, `WHATSAPP_TEMPLATE_BOLETO_NOVO`
ou `WHATSAPP_TEMPLATE_LIMITE`. Remetente: o número da empresa na Cloud API (`WHATSAPP_PHONE_NUMBER_ID`).

### Só o app, sem servidor (versão 0.1)

A versão 0.1 (commit `b540b57`) era 100% estática e podia ser publicada como Static Site. A 2.0 precisa do
Web Service acima.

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
  pages/          Painel, Contas, Nova conta, Rendas, Mais, Em breve, Perfil, Alertas, Master
  auth/           login, cadastro com códigos, esqueci/redefinir senha, porta de entrada (AuthGate), tela de assinatura
  lib/api.ts      cliente da API (CSRF) · lib/session.ts cache offline da assinatura · lib/sync.ts sincronização mínima
  sw-template.js  service worker (lista de arquivos injetada no build; nunca guarda /api)
public/           manifest, ícones (cofre com “K”, SVG + PNG)
server/
  auth/           cadastro (código e-mail + celular), login, sessão/CSRF, esqueci senha, Master (SUPERADMIN_EMAILS)
  billing/        Mercado Pago (Checkout Pro, webhook x-signature), regras da assinatura, lembrete de vencimento
  master/         Painel Master (dashboard, clientes, pagamentos, renovações, cupons, WhatsApp, atividade, CSV)
  whatsapp/       2.5.0: WhatsApp por QR Code (Baileys): sessão cifrada no banco, fila com limite, SAIR; 2.6.0: permissão pelo código (optin.ts)
  comprovantes/   2.7.0: comprovantes pelo WhatsApp (leitura com IA, confirmação, caixa de entrada)
  coupons/        cupons de desconto (preço final sempre calculado no servidor)
  novidades/      avisos do Master (pop-up) e marcação de visto
  perfil/         nome, senha, foto
  alertas/        configuração, WhatsApp com opt-in, sincronização mínima, agendador idempotente
  lib/            e-mail (Brevo/SMTP), WhatsApp Cloud API, código por WhatsApp/SMS, utilidades
  __tests__/      integração (Supertest + SQLite, Mercado Pago/WhatsApp/e-mail simulados)
prisma/           schema PostgreSQL + migrações (o SQLite dos testes é gerado a partir dele)
```

## Limitações conhecidas

- Boletos de arrecadação (48 dígitos) não têm campo padrão de vencimento; o app tenta reconhecer uma data
  AAAAMMDD no campo livre e marca como “estimado”. Se não achar, informe a data manualmente.
- O fator de vencimento repete após 22/02/2025; o app escolhe a data (base antiga ou nova) mais próxima de hoje.
- Avisos com o app fechado chegam pelos Alertas (WhatsApp/e-mail), que dependem da sincronização mínima: mudanças
  feitas offline só chegam ao servidor quando o app abre com internet.
- WhatsApp por QR Code é **não oficial** (protocolo do WhatsApp Web): o WhatsApp pode bloquear números que mandam
  mensagens em massa ou recebem denúncias, e desconecta o aparelho se o celular ficar ~14 dias sem internet. Com o
  Render Free dormindo, a conexão cai junto e volta sozinha quando o serviço acorda (o envio espera até 25 s).
- Comprovantes pelo WhatsApp (2.7.0): a leitura por IA pode errar (por isso pede confirmação quando há dúvida); a
  despesa só aparece no app quando ele é aberto com internet; o servidor não reduz a imagem (fotos do WhatsApp já vêm
  comprimidas) e arquivos acima de 1,5 MB viram despesa sem o comprovante anexado. DESFAZER depois que a despesa já
  entrou no app não apaga do celular (é preciso excluir no app).
- Os dados financeiros vivem no navegador do aparelho: limpar dados do Chrome apaga tudo. Faça backup.
- Sem e-mail configurado em produção, cadastro e “Esqueci minha senha” não funcionam (o código não chega).
