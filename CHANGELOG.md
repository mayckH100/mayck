# Changelog — Minha Caixa Kofre

## 2.11.0 — 09/12/2026

Extrato do banco em PDF, entradas e categorias (pedido do Mayck, 09/12/2026 02:36).

- **Leitura de PDF** (`src/lib/extratoPdf.ts`): extrato com texto, lido no aparelho com o pdf.js (pede a senha se o
  PDF tiver). Linhas remontadas pela posição (y/x); cabeçalho de colunas (Data | Histórico/Lançamentos | Descrição |
  Valor | Débito | Crédito | Saldo); datas dd/mm/aaaa, dd/mm/aa, dd-mm-aaaa, dd/mm (ano pelo período, com virada de ano),
  "01 DEZ 2026", "1 de dezembro de 2026"; valores com "-", "+", "D"/"C", "(+)/(-)", "R$", ou pela coluna; seções
  "Total de entradas/saídas"; palavras (enviado/recebido, compra, pagamento…). Lançamentos quebrados em 2-3 linhas são
  juntados (inclusive a continuação que vem com a data do próximo lançamento, como no Itaú). Saldos, totais e limites
  são ignorados como lançamento, mas servem para conferir (saldo inicial + entradas − saídas = saldo final). Titular
  lido do cabeçalho. PDF de imagem: aviso claro sugerindo PDF do app/site ou OFX. Testado com formatos fictícios de
  Itaú, Nubank, Bradesco, Banco do Brasil, Caixa, Inter, Santander, Mercado Pago e PicPay.
- **Revisão unificada OFX/PDF** (`src/lib/extrato.ts`, `src/components/ExtratoRevisao.tsx`, `src/pages/More.tsx`):
  lista com data, descrição, Entrada/Saída (editável), categoria sugerida por palavras-chave (editável), origem e tipo de
  receita nas entradas, caixa para desmarcar, "já importada" para o que já está no Kofre. Pix/transferência do próprio
  titular vem como **"Transferência entre contas próprias"**: desmarcada, fora dos totais e mostrada à parte. Pix
  devolvido/estorno vira **"Estorno/devolução"**, ligado ao gasto original do mesmo extrato quando achado.
- **Gravação**: saídas = despesa paga (categoria, forma de pagamento, estabelecimento, `origin` 'ofx'/'pdf'); entradas =
  receita única recebida (`origin`, `importId`, `payer`, `category`, `refundOf` — campos novos opcionais em `Income`,
  sem índice, **sem nova versão do Dexie**). Idempotente: `ofx:<conta>:<FITID>` (igual à 2.9.0) e
  `pdf:<hash de data|valor|descrição|nº da repetição no dia>`.
- **Resumo** (revisão e depois de gravar): entradas, saídas, saldo do período, saídas por categoria (ordenado, %),
  entradas por origem; centavos inteiros.
- Categorias novas de despesa no app: Combustível, Assinaturas, Transferências, Impostos, Tarifas bancárias, Saque
  (`EXPENSE_CATEGORIES`, usadas no cadastro de conta e nos limites; a lista do servidor não mudou).
- **Correção — comprovante no Android** (`src/lib/receipts.ts`, `src/components/Receipt.tsx`, `src/lib/comprovantes.ts`):
  arquivo escolhido sem extensão (ex.: "conta de internet casa 11/2026") e com tipo vazio/`application/octet-stream`
  era recusado ("Envie uma foto (imagem) ou um PDF.") e o pagamento ficava sem comprovante. Agora o tipo vem dos
  primeiros bytes (PDF, JPEG, PNG, WEBP, GIF, HEIC/HEIF/AVIF, BMP), com reserva no tipo informado e na extensão; o
  comprovante é gravado com o mime detectado e o nome ganha a extensão (.pdf/.jpg…, "/" vira "-"). A checagem roda ao
  escolher o arquivo ("Tirar foto" e "Foto ou PDF"): se não servir, o erro aparece na hora e nada fica meio anexado;
  o botão de pagar espera a checagem. Comprovantes do WhatsApp também gravam o tipo pelos bytes.
- Sem mudança no servidor nem migração.

## 2.10.2 — 09/12/2026

Início em abas: "Este mês" e "Dívida total" (pedido do Mayck, 09/12/2026).

- **App** (`src/lib/abertos.ts`, `src/components/AbertosAbas.tsx`, `src/lib/useHoje.ts`, `src/pages/Dashboard.tsx`):
  - **Este mês** (aba padrão): em aberto das parcelas/contas com vencimento no mês atual (America/Sao_Paulo), com a
    lista. Vencidas de meses anteriores aparecem num destaque "Vencidas" com valor separado, **não somado** ao do mês.
    O "hoje" é reconferido a cada minuto e ao voltar para o app, então a aba vira de mês sozinha.
  - **Dívida total**: tudo o que falta pagar, de todos os meses (vencidas incluídas), agrupado por mês com subtotal.
  - Os quadros "Em aberto no mês" e "Vencidas" saíram do topo (agora nas abas); o topo fica com saldo, a receber e a pagar.
  - Centavos inteiros com `remainingCents` (parciais contam só o restante). A aba escolhida não é lembrada.
- Sem mudança no servidor nem migração. Inclui a 2.10.1.

## 2.10.1 — 07/12/2026

MCK Kofre IA: resposta com atraso mínimo de 10 s (pedido do Mayck).

- **App** (`src/lib/ia/atraso.ts`, `src/components/KofreIA.tsx`): a resposta só aparece 10 s depois do envio da
  pergunta; se o cálculo terminar antes, espera o restante; se demorar mais, não soma. Indicador "MCK Kofre IA está
  digitando..." na janela. Atraso só no cliente (o servidor não segura a conexão). Configurável por
  `VITE_KOFRE_IA_ATRASO_MS` no build (padrão `10000`). Interface livre: minimizar/fechar durante a espera; envio de
  nova pergunta (campo, botão e sugestões) bloqueado até a resposta.
- Sem mudança no servidor nem migração.

## 2.10.0 — 07/12/2026

MCK Kofre IA (assistente financeira, somente consulta).

- **App**: botão flutuante "IA" no canto inferior direito de todas as telas logadas (acima da barra inferior; o conteúdo
  ganhou espaço embaixo para não ficar coberto). Janela de chat preta/vermelha/branca com minimizar, expandir e fechar,
  sem sair da página. Histórico curto só nesta aba (últimas 10 trocas + 2 últimas intenções), por usuário.
- **Servidor**: `POST /api/ia/chat` (login + assinatura ativa). Só INTERPRETA: devolve a intenção validada (zod) —
  métrica (soma, média, média diária, contagem, maior, menor, comparação, agrupamento), período em datas absolutas no
  fuso America/Sao_Paulo e filtros (categoria, forma de pagamento/cartão, nome do cartão/banco, estabelecimento,
  status pago/pendente). Usa a mesma IA da leitura de comprovantes (`GEMINI_API_KEY`/`KOFRE_IA_MODEL`), que recebe só
  a pergunta e o contexto, nunca valores. Sem IA ou com erro dela, parser por regras em português. Limite de 30
  perguntas/hora por usuário (memória). Corpo com ids de usuário/empresa é ignorado (usa a sessão). Nenhuma rota de
  alteração. Ao cliente, erro único "MCK IA indisponível no momento", sem nome de provedor; nada da pergunta em log.
- **Cálculo** (`src/lib/ia/calculo.ts`): como os dados financeiros ficam no aparelho, os valores são calculados no app
  sobre as parcelas/contas reais da pessoa (e do grupo compartilhado), em centavos inteiros; o texto é montado só com
  esses números (total, período, nº de lançamentos, filtro; "não encontrei registros" quando vazio).
- Sem migração Prisma.

## 2.9.0 — 07/12/2026

Importar extrato do banco (OFX).

- **App**: cartão "Importar extrato do banco" em Mais. Lê o OFX no aparelho (CHARSET 1252 ou UTF-8), mostra quantos
  gastos novos e o total, e lança cada saída como conta paga de parcela única (`origin: 'ofx'`, forma de pagamento
  deduzida da descrição, banco do `<ORG>`). Entradas são ignoradas. `importId` `ofx:<ACCTID>:<FITID>` evita duplicar.
- Sem mudança no servidor nem no banco de dados. Conexão automática com o banco (Open Finance via agregador) fica para
  depois, por depender de contratação.

## 2.8.0 — 05/12/2026

Seus dados na nuvem.

- **Servidor**: tabela `DadosNuvem` (migração `0008_dados_nuvem`), uma cópia por usuário com o mesmo JSON do backup em
  arquivo, compactada (gzip) e cifrada (AES-256-GCM, chave HKDF `dados-nuvem` do segredo de sessão). Rotas `/api/nuvem`
  (GET info, GET /dados, PUT com `baseRev` e 409 em conflito, DELETE), com login e assinatura ativa; limite de 20 MB.
- **App**: cartão "Seus dados na nuvem" em Mais (salvar automaticamente, salvar agora, restaurar, apagar, escolha em
  conflito); envio automático 20 s depois das mudanças; num aparelho vazio, oferece restaurar ao entrar.
- Tela "Em breve" passa a listar só DDA/Open Finance e pendências no CPF.
- **Alertas em resumo único**: quando a mesma rodada tem mais de um aviso, vai uma mensagem no WhatsApp (e um e-mail)
  organizada em seções (vencem hoje, vencem por data com subtotal, total a pagar, boletos novos, limite de gastos).
  Idempotência continua por item (`AlertLog`). Pela Cloud API (modelos da Meta) segue um modelo por aviso.

## 2.7.1 — 03/12/2026

Correção: fotos de comprovante sem resposta nenhuma.

- **Diagnóstico**: logs `[wa-in]` em cada saída de `handleIncoming` (fromMe, grupo/lista/canal, sem conteúdo/stub de
  decifração, sem foto/PDF ou texto longo, número não resolvido — com o tipo do JID e se havia `remoteJidAlt`/`senderPn`/
  `participantAlt` — e número resolvido) e `[comprovantes]` na cadeia permissão/SAIR/comprovante (nenhuma conta vinculada
  com o nº de formas tentadas, SAIR, sem assinatura, limite, arquivo grande, sem chave da IA, duplicado, criado). Nunca o
  conteúdo; número só com os 4 últimos dígitos.
- **Remetente** (`resolveSenderPhone`): tenta `remoteJid`, `key.remoteJidAlt`, `key.senderPn`, `key.participantAlt`,
  `key.participantPn` e o mapa LID→PN (`signalRepository.lidMapping.getPNForLID`, com e sem o aparelho); aceita PN
  `@hosted`.
- **Conta** (`findSender`): variantes do número também sem o 55 (com/sem o 9) e, se nada bater, os 8 últimos dígitos entre
  os números confirmados com permissão (só com um único resultado). Master (superadmin ou `SUPERADMIN_EMAILS`) sempre passa
  na checagem de assinatura.
- **Sem permissão**: foto/PDF de número não vinculado recebe, no máximo uma vez a cada 10 min, "Recebi sua foto! Para
  lançar comprovantes pelo WhatsApp, abra o Minha Caixa Kofre > Mais > Alertas > Permitir no WhatsApp e envie a mensagem
  com o código. Depois é só mandar a foto de novo." Quem pediu SAIR não recebe nada.
- Testes: `server/__tests__/wa-inbound.test.ts`.

## 2.7.0 — 03/12/2026

Despesas pela foto do comprovante enviada ao WhatsApp do Kofre (leitura com IA).

- **Recebimento** (`server/whatsapp/manager.ts`): fotos e PDFs (até 5 MB) de conversas individuais, baixados com
  `downloadMediaMessage` do Baileys só quando quem mandou é cliente com permissão (2.6.0), sem SAIR, com assinatura/teste
  ativo (ou Master). Contatos pessoais do dono continuam ignorados.
- **Leitura** (`server/comprovantes/extrator.ts`): Google Gemini pela API REST (`GEMINI_API_KEY`, modelo em
  `KOFRE_IA_MODEL`, padrão `gemini-2.5-flash-lite`), JSON estruturado com valor total, data, estabelecimento, descrição,
  categoria, forma de pagamento (crédito, débito, Pix, dinheiro, boleto, outro) e confiança de cada campo. Interface
  `Extractor` (simulada nos testes). Sem a chave: resposta educada "leitura automática ainda não está disponível" e o
  Master → WhatsApp mostra "Leitura de comprovantes: desativada (falta chave da IA)".
- **Fluxo** (`server/comprovantes/service.ts`): tudo confiável (≥ 0,75) → "✅ Despesa lançada: … Responda DESFAZER
  para cancelar."; algo em dúvida → resumo com "?" e "Responda SIM para lançar, ou corrija assim: valor 85,90 / data
  01/12 / categoria alimentação / pagamento pix" (vale 24 h). SIM, NÃO/CANCELAR, DESFAZER e correções. Duplicados por
  sha256 da imagem e por valor+data+estabelecimento ("Esse comprovante já foi enviado em DD/MM"). Limite diário por
  cliente (`KOFRE_COMPROVANTES_DIA`, padrão 30), uma leitura por vez, respostas pela fila com limite. Imagens não vão
  para log; ficam no servidor só até 7 dias depois de importar/cancelar (limpeza de hora em hora).
- **Caixa de entrada** (migração `0007_comprovantes_whatsapp`, `ComprovanteLancamento`) e rotas
  `GET /api/comprovantes`, `GET /:id/arquivo`, `POST /:id/importado`, `POST /:id/confirmar`, `POST /:id/cancelar`
  (`server/comprovantes/routes.ts`).
- **App**: ao abrir e ao voltar, importa os confirmados (`src/lib/comprovantes.ts`): conta de parcela única já paga na
  data do comprovante, comprovante anexado ao pagamento, forma de pagamento e "Origem: Comprovante via WhatsApp"
  (IndexedDB v5: `paymentMethod`, `origin`, `merchant`, `importId`; sem importar duas vezes). Em grupo compartilhado, a
  sincronização 2.4.0 leva a despesa aos outros celulares. Aviso "2 despesas chegaram pelo WhatsApp". No Início, cartão
  "Aguardando confirmação" para conferir, corrigir ou cancelar. Nova categoria **Alimentação**.
- Testes: `server/__tests__/comprovantes.test.ts`, `src/lib/__tests__/comprovantes.test.ts`.

## 2.6.0 — 03/12/2026

Permissão do cliente para receber avisos no WhatsApp com um toque (opt-in iniciado pelo cliente).

- **Código de permissão** (`server/whatsapp/optin.ts`, migração `0006_whatsapp_optin`): tabela `WaOptInToken`
  (código de 6 caracteres sem 0/O/1/I/L e com pelo menos um número, válido por 30 min, uso único; pedir outro invalida
  o anterior) e `AlertSettings.waPromptDismissedAt`.
- **Rotas** (`server/alertas/routes.ts`): `POST /api/alertas/whatsapp/permitir` → `{ code, link, expiresAt }` com
  `https://wa.me/<número do Kofre>?text=Quero receber os avisos do Kofre. Código: XXXXXX` (409 se o WhatsApp do Kofre
  não estiver disponível); `GET /api/alertas/whatsapp/convite` → `{ eligible }` (WhatsApp do Kofre disponível, sem
  permissão, sem "Agora não" nos últimos 7 dias, sem SAIR); `POST /api/alertas/whatsapp/convite/dispensar`. O fluxo
  antigo (`/whatsapp/iniciar` + `/confirmar` + `/usar-cadastro`) continua como alternativa.
- **Mensagem recebida** (tratada antes do SAIR em `server/app.ts`): código válido → o número que mandou fica ligado à
  conta (`waPhone`, `waVerifiedAt`, `waOptInAt`, canal WhatsApp ligado, SAIR antigo desfeito), auditoria
  `whatsapp.optin` e uma resposta de confirmação. Código inválido/expirado/usado por outro número → uma mensagem de
  ajuda por remetente a cada 10 min. Conversas comuns do dono continuam ignoradas. Textos recebidos lidos até 120
  caracteres (antes 40).
- **App**: pop-up "Receber avisos no WhatsApp?" (`src/components/WhatsAppInvite.tsx`, botões "Permitir no WhatsApp" e
  "Agora não"; espera as Novidades fecharem); em Perfil → Alertas o botão principal "Permitir no WhatsApp" e o fluxo
  antigo em "Prefiro receber um código"; a tela atualiza ao voltar do WhatsApp (`visibilitychange`).
- **Master → WhatsApp**: número de clientes com permissão.
- Testes: `server/__tests__/whatsapp-optin.test.ts`.

## 2.5.0 — 02/12/2026

WhatsApp por QR Code ou código de pareamento (Baileys 7.0.0-rc14, não oficial, grátis), conectado pelo Master.

- **Painel Master → WhatsApp** (`src/pages/Master.tsx`, `server/master/whatsapp.ts`; só superadmin): status
  (desconectado/conectando/aguardando leitura/conectado + número), **Conectar por QR Code** (data URL PNG, atualiza a
  cada 2 s enquanto conecta), **Conectar por código** (número com DDI → código `ABCD-1234`, nunca gravado em log ou
  auditoria), **Desconectar** (logout no celular + sessão apagada), **Enviar mensagem de teste**, chave **Usar WhatsApp
  para alertas e verificação** (ligada por padrão) e **máximo por hora**. Rotas `GET /api/master/whatsapp`,
  `POST /conectar-qr`, `POST /conectar-codigo`, `POST /desconectar`, `POST /teste`, `PUT /config`; auditoria
  `master.whatsapp.*`.
- **Sessão no banco, cifrada** (`server/whatsapp/authState.ts`, migração `0005_whatsapp_qr`): `WaAuthState`
  (credenciais e chaves do Signal, AES-256-GCM com chave derivada por HKDF do `SESSION_SECRET`/`JWT_SECRET` — nenhuma
  variável nova), `WaSession` (estado, número, configurações, trava entre instâncias) e `WaOptOut`. Reconexão
  automática ao subir (`qrManager.init()`), espera exponencial, desligamento limpo no SIGTERM. Mesmo desenho do MCKBOT.
- **Provedor "qr"** (`server/lib/phone.ts`): conectado (ou reconectando) + chave ligada → códigos do celular e código
  de conexão dos Alertas saem pelo WhatsApp por QR, mesmo com `PHONE_VERIFY_PROVIDER=off`. Alertas
  (`server/alertas/service.ts`) em texto simples com rodapé do SAIR. Desconectado: comportamento anterior, sem erro.
  Cadastro com número sem WhatsApp / limite estourado: conta criada sem confirmar o celular (não trava).
- **Anti-bloqueio** (`server/whatsapp/limiter.ts`): fila única, espera aleatória de 3–8 s, máximo por hora (padrão 60,
  configurável), códigos com prioridade, recusa imediata quando estoura (cai no e-mail). Só envia alertas a quem
  confirmou e aceitou; resposta **SAIR**/PARAR/STOP de cliente desliga o WhatsApp dos Alertas e confirma uma vez
  (`server/whatsapp/optout.ts`); reconectar nos Alertas desfaz. Grupos, listas, status, canais e não clientes são
  ignorados; não marca online e não baixa histórico (número pessoal).
- Testes: `server/__tests__/whatsapp-qr.test.ts` (Baileys simulado) — cifra, estado no banco, limite, provedor,
  cadastro, alertas, SAIR, rotas do Master, pareamento por código e restauração no boot.

## 2.4.0 — 02/12/2026

Convite para parceiro/família com contas compartilhadas (só por convite).

- **Mais → "👥 Compartilhar com parceiro/família"** (`src/pages/Compartilhar.tsx`): o dono liga o compartilhamento (confirmação explica que os dados financeiros passam a ficar no servidor para serem compartilhados) e convida pelo nome (e-mail e celular opcionais). O servidor cria a conta do convidado na hora: **login** `nome.sobrenome.NNN` (sem acento; também entra pelo e-mail, se informado) e **senha legível de 10 caracteres** (sem 0/O/1/l/I), com bcrypt como o resto do login. A senha aparece **uma vez** num cartão com **Copiar** e **Enviar pelo WhatsApp** (wa.me com o texto do convite e o link do app). Lista de pessoas com **Gerar nova senha** (encerra as sessões dela) e **Remover acesso** (desativa a conta na hora). **Parar de compartilhar** remove todos e apaga a cópia do servidor.
- **Acesso do convidado** segue a assinatura do dono (sem cobrança separada; `source: MEMBRO`, `sharedBy`): dono vencido → convidado vê "acesso compartilhado pausado"; checkout recusado para convidado. Master não muda. Login aceita "e-mail, celular ou login". Convidado com senha do convite vê o aviso "Criar minha senha" (Perfil); `mustChangePassword` some ao trocar ou redefinir.
- **Servidor** (`server/compartilhado/routes.ts`, migração `0004_compartilhado`): `Household`, `HouseholdMember` (dono/membro, um grupo por pessoa), `SharedRecord` (um registro por linha do app, JSON, lápide `deleted`, `clientUpdatedAt`, `serverUpdatedAt`) e `User.login`/`User.mustChangePassword`. Rotas `GET /api/compartilhado`, `POST /ativar`, `POST /convites`, `POST /membros/:id/senha`, `DELETE /membros/:id`, `DELETE /`, `GET /sync?since=&after=` (páginas de 300) e `POST /sync` (até 500 mudanças, última gravação vence; JSON até 8 MB só nessa rota). E-mails internos de convidados sem e-mail usam o domínio reservado `membro.kofre.invalid` e nunca são enviados.
- **App** (`src/lib/db.ts` IndexedDB v4, `src/lib/shared.ts`): `uuid`, `updatedAt` e `dirty` em tipos de renda, rendas, recebimentos, contas, parcelas, pagamentos e comprovantes (linhas antigas ganham uuid na migração; tipos padrão com uuid fixo, ex.: `builtin-salario`). Ganchos do Dexie marcam o que mudou neste aparelho; dados vindos de outro aparelho não voltam. Referências viajam como uuid e são refeitas no id local. Exclusões viram lápides. Sincroniza ao abrir, ao voltar para o app, ao reconectar, a cada 30 s e 1,5 s depois de cada mudança. Comprovantes até 1,5 MB vão em base64; maiores ficam só no aparelho de quem lançou (aviso no visualizador). Meses de conta recorrente têm uuid fixo por conta + mês (dois aparelhos não duplicam).
- **Primeira vez num aparelho que já tem dados**: pergunta "Juntar com o compartilhado" ou "Usar só o compartilhado" (com atalho para exportar o backup antes).
- Sem grupo, nada muda: os dados financeiros continuam só no aparelho.

## 2.3.0 — 02/12/2026

- **Conta recorrente mensal** (ex.: aluguel): chave "🔁 Repete todo mês" na Nova conta. Ligada, some o nº de parcelas e os atalhos (À vista/2x/3x…), o campo vira "Valor mensal" e a data "Vencimento (dia do mês)"; o quadro do total explica que a conta entra todo mês no mesmo dia até ser desativada.
- **Dados** (`src/lib/db.ts`, IndexedDB versão 3, contas existentes intactas): `Bill.recurrence = 'mensal'`, `recurringActive` (1/0), `recurringDay`, `recurringStart`, `recurringAmountCents`, `recurringFrom` (reativação) e `recurringEndedAt`. Parcelas da conta mensal têm `total = 0` (sem fim) e `number` = nº do mês desde o início.
- **Geração preguiçosa** (`src/lib/recurring.ts`, `ensureRecurringInstallments`): ao abrir o app, ao voltar para ele, no Início e em Contas, cria os meses que faltam do início até o **mês seguinte** ao atual (America/Sao_Paulo), sem duplicar (execução única + transação). Dia 31 cai no último dia dos meses curtos.
- **Lista**: selo "🔁 Mensal", "Mensal · R$ X por mês (dia N)", "N de M meses pagos · próximo dd/mm/aaaa", parcelas como "Mês N"/"mês N". Conta mensal ativa nunca aparece como Quitada.
- **Edição**: valor e dia valem para os meses em aberto do mês atual em diante e para os próximos (meses pagos não mudam). **Desativar recorrência** (com confirmação; opção de apagar os meses futuros sem pagamento) e **Reativar recorrência** (volta do mês atual, ou do próximo se o dia já passou; o período desativado não é criado).
- **Início**: a previsão de 6 meses inclui os meses futuros da conta mensal (projeção sem gravar, `projectRecurring`). Pendências e alertas usam os meses já gerados (o mês seguinte sempre existe). Sincronização dos Alertas manda "(mensal)" na descrição.
- **Backup**: os campos novos vão no JSON; backups antigos continuam importando.

## 2.2.4 — 01/12/2026

- **Parcela paga**: botões "👁 Ver comprovante" e "↩ Voltar para em aberto" (no lugar de Pagar/Pago parcial desativados). Reabrir apaga todos os pagamentos e comprovantes da parcela com confirmação (`reopenInstallment`).
- Diálogo Comprovantes: botão "Voltar para em aberto".
- Edição da conta ("Confira as parcelas"): parcelas pagas com "Comprovante" e "Em aberto".

## 2.2.3 — 01/12/2026

- **Instalar o app**: botão "📲 Instalar o app" no Início (cartão) e em Mais. No Android/Chrome abre o convite nativo de instalação (`beforeinstallprompt`, capturado em `main.tsx`); sem convite ou no iPhone, mostra o passo a passo. Some quando o app já está instalado.

## 2.2.2 — 01/12/2026

- **Pagamento lento** (ficava em "Salvando…" no celular com contas grandes, ex.: 250 + 48 parcelas): cada linha de parcela fazia a própria consulta de comprovantes no IndexedDB, e cada pagamento disparava centenas de consultas. Agora há uma consulta única (`usePaymentCounts`) e o diálogo fecha logo após gravar, sem nova leitura.
- Contas grandes mostram 24 parcelas por vez (em aberto primeiro) com "Mostrar mais parcelas".

## 2.2.1 — 01/12/2026

- **Nº de parcelas**: o campo virou texto numérico com estado próprio. Antes, apagar o campo voltava para 1, e digitar "250" virava "1250", que era limitado a 420. Agora é possível apagar e digitar livremente, e o valor é validado ao sair do campo (1 a 600).
- Limite de parcelas: de 420 para 600 (`installments.ts`).

## 2.2.0 — 01/12/2026

Pagamento parcial, baixa automática e comprovantes por parcela.

- **Nova conta / edição**: o padrão é “Valor da parcela” + “Nº de parcelas”, com o total calculado ao vivo
  (“Total: R$ 1.000,00 · 10x de R$ 100,00 = R$ 1.000,00”) e salvo. “Prefiro informar o valor total” fica como link
  discreto. Parcela única: o valor da parcela é o total. A lista de contas e o detalhe mostram “12x de R$ 1.500,00 =
  R$ 18.000,00”.
- **3 botões em toda parcela** (`InstallmentRow`): **Pagar** (quita o restante, data padrão hoje em America/Sao_Paulo,
  comprovante foto/PDF opcional e incentivado), **Pago parcial** (valor > 0 e ≤ restante, data e comprovante) e
  **Comprovantes (N)** (lista de pagamentos com miniatura, tela cheia, baixar/compartilhar, total pago, restante e
  excluir com confirmação).
- **Status** Em aberto / Parcial (barra “R$ 500,00 de R$ 1.500,00”) / Paga. Baixa automática quando a soma dos
  pagamentos ≥ valor da parcela (centavos inteiros); excluir um pagamento reabre a parcela. Conta com todas as parcelas
  pagas aparece como **Quitada**.
- **Restante nas contas do app**: Início (“Em aberto no mês”, vencidas), pendências, previsão mensal (`emAberto`) e a
  sincronização dos Alertas usam só o que falta das parcelas parciais.
- **Dados** (`src/lib/db.ts`, `src/lib/payments.ts`): nova tabela `payments` (IndexedDB versão 2). A migração transforma
  cada parcela já paga em um pagamento único do valor dela, na data da baixa, com o mesmo comprovante. Backup versão 2
  exporta/importa os pagamentos; backup antigo (versão 1) é convertido do mesmo jeito na importação.
- Testes com fake-indexeddb: soma parcial, baixa automática, excesso recusado, excluir pagamento reabrindo a parcela,
  migração, backup v1/v2 e total calculado.

## 2.1.1 — 01/12/2026

Correções a partir dos testes no celular (Android).

- **Tela Mais**: “Perfil e assinatura”, “Alertas” e “Em breve” viraram linhas de lista (componente `ListRow`): ícone, título
  e subtítulo empilhados, seta › e área de toque inteira. Antes o `.as-link` zerava fundo, borda e padding e colava
  título e subtítulo.
- **Rendas**: a linha inteira (inclusive o valor) abre a edição, com seta ›. No modal, “Salvar alterações” e “Excluir”
  (com confirmação dentro do app). O Início (“Próximos recebimentos”) abre a renda do mesmo jeito.
- **Recebimentos próximos e recentes** (`src/lib/incomeSchedule.ts`): teste confirma que a renda “todo dia 30” aparece
  em 30/11 no fuso America/Sao_Paulo; meses sem dia 30/31 usam o último dia do mês; renda com início futuro mostra o
  1º recebimento em vez de “Sem recebimentos”. A lista de cadastradas mostra “a partir de” / “encerrada em”.
- **Tipos de renda**: renomear e excluir os tipos criados pelo usuário (`src/lib/incomeTypes.ts`), com botões grandes.
  Tipo em uso: as rendas passam para “Outro”. Os tipos padrão ficam protegidos, com explicação.
- **Contas**: edição completa (descrição, valor da parcela ou total, nº de parcelas, 1º vencimento, categoria, banco,
  linha digitável) com revisão das parcelas; parcelas pagas e comprovantes são preservados
  (`src/lib/billEdit.ts`). Excluir com confirmação. A linha inteira abre a edição; “Ver parcelas e pagar” expande.
- Testes novos com fake-indexeddb: janela de recebimentos, tipos de renda e edição de conta.

## 2.1.0 — 30/11/2026

**Para os usuários**
- **Salário pelo bruto** (Rendas → Nova → “Salário bruto (CLT)”): INSS progressivo de 2026 com teto, IRRF mensal de 2026
  com a redução da Lei 15.270/2025 (zera até R$ 5.000, reduz até R$ 7.350), dedução por dependente ou desconto simplificado
  (o que for maior), FGTS de 8% como informação e descontos da empresa (vale-transporte 6% limitado ao benefício,
  combustível, refeição/alimentação, saúde, odonto, pensão alimentícia judicial — que reduz a base do IR —, consignado,
  contribuição sindical e “outro”), em R$ ou %. A renda é salva pelo **líquido**, com o bruto e o demonstrativo guardados
  só no aparelho.
- **Nova conta pelo valor da parcela**: com mais de 1 parcela, o padrão é informar o valor de cada parcela; o total é
  calculado sozinho (“12x de R$ 1.500,00 = R$ 18.000,00, 1º vencimento 30/11/2026”), sem erro de centavos. Ainda dá para
  informar o total.
- Tela “O que há de novo” na primeira abertura depois da atualização.

**Painel Master**
- Dashboard, clientes (busca, filtro, paginação, detalhe e ações), pagamentos do Mercado Pago, renovações, cupons de
  desconto no checkout, novidades em pop-up, atividade/auditoria e exportação CSV.

Tabelas da folha: `src/lib/folha/tabelas.ts` (fontes oficiais anotadas no arquivo).

## 2.0.0
- Conta com login, assinatura paga (Mercado Pago), Master, Perfil e Alertas por WhatsApp/e-mail.
