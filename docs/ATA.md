# ATA — Minha Caixa Kofre (MCK Kofre)

Registro oficial do projeto, desde o primeiro dia. Serve para qualquer pessoa ou outro Hark retomar o trabalho sem perder contexto. Mantenha esta ata atualizada a cada versão (seção 9) e a cada decisão do dono (seção 4), ao final de cada tarefa e quando os créditos diários do Hark estiverem perto de acabar. Cópias: `docs/ATA.md` na branch `kofre` e `docs/ATA_KOFRE.md` na branch `master` (junto da ATA do MCKBOT) — atualizar as duas.

Este repositório é PÚBLICO: nunca colocar senhas, tokens, chaves, códigos, cartões, endereço residencial ou dados de clientes aqui.

Última atualização: 2026-12-09 03:00 (America/Sao_Paulo), Leandro.

---

## 1. Identificação

- **Produto:** Minha Caixa Kofre (sigla MCK, também chamado "MCK Kofre").
- **Dono / Master:** Mayck Alessandro Silva Hilario — login Master `maycksilvacf@…`.
- **O que é:** app de finanças pessoais (PWA instalável) para cada pessoa controlar o que tem a pagar e a receber.
- **Marca separada.** Não confundir com:
  - MCK DESENVOLVIMENTO DE SISTEMAS LTDA (a empresa do Mayck);
  - MCKBOT (SaaS de atendimento no WhatsApp com IA);
  - Grupo MCK Automação / ERP.
- **Produção:** https://minha-caixa-kofre.onrender.com
- **Código:** repositório GitHub `mayckH100/mayck`, branch **`kofre`**. Clone de trabalho: `/workspace/work/minha-caixa-kofre`.
- **Push:** `git push https://github.com/mayckH100/mayck.git HEAD:kofre`. Token GitHub do Hark venceu em 2026-12-03: desde a 2.9.0 a publicação é por **upload web** feito pelo Mayck (pasta `kofre-X.Y.Z-upload/` com a lista de arquivos).

## 2. Infraestrutura

| Item | Valor |
|---|---|
| Hospedagem | Render Free, serviço `minha-caixa-kofre` (conta Google mayckalessandro.cf…@gmail.com) |
| Deploy | Manual: Manual Deploy > "Deploy a specific commit" (o auto-deploy por push não dispara). Live em ~1–2 min. Migrações Prisma rodam sozinhas no start (`migrate deploy`). |
| Banco | Supabase do MCKBOT, schema separado `kofre` (env `DATABASE_SCHEMA=kofre`). Escolha do Mayck após o captcha do Supabase falhar em 2026-11-30. |
| Conferir deploy | `GET /healthz` e `GET /api/versao` (versão + commit) |
| Monitor | UptimeRobot "Minha Caixa Kofre" em `/healthz`, a cada 5 min (criado em 2026-12-01) |
| Cobrança | Mercado Pago do MCKBOT (mesma conta), R$ 15/mês, teste grátis de 2 dias |
| WhatsApp | Baileys (QR/código de pareamento) pareado no Painel Master. Número: chip pré-pago novo só do Kofre (Mayck vai comprar). |
| IA (leitura de comprovantes) | Google Gemini, nível gratuito, env `GEMINI_API_KEY` já salva no Render (2026-12-03). Chave "Minha Caixa Kofre" no "Default Gemini Project" da conta mayckalessandro.cf…@gmail.com — mesmo projeto da chave "MCK IA" do MCKBOT, então a cota grátis é dividida. O Google recusou criar um projeto separado. A MCK Kofre IA (2.10.0) usa a mesma chave/modelo só para interpretar perguntas. |

**Atenção Render Free:** 750 h/mês por workspace. MCKBOT e Kofre sempre acordados no mesmo workspace esgotam as horas por volta do dia 15 do mês e os dois param até o mês seguinte. Proposta em aberto: separar o Kofre num workspace grátis próprio. Render Free também tem 512 MB de RAM; o Baileys usa ~68 MB carregado e ~154 MB com o socket aberto.

## 3. Arquitetura

- **Front:** Vite + React + TypeScript, PWA com service worker offline.
- **Dados financeiros ficam NO APARELHO** (IndexedDB via Dexie). Versões do banco local: v2 (payments), v3 (recorrência), v4 (uuid/updatedAt/dirty para sincronizar).
- **Exceção:** quando o dono liga o compartilhamento (2.4.0), as contas do grupo ficam no servidor (tabela `SharedRecord`, sincronização "a última gravação vence", com lápides).
- **Servidor:** Node + Express + Prisma (Postgres em produção, SQLite nos testes; `prisma/sqlite/schema.prisma` é gerado por `scripts/sqlite-schema.mjs`).
- **Servidor guarda:** usuários, login, assinatura, painel Master, alertas, sessão do WhatsApp (cifrada AES-256-GCM, chave HKDF do `SESSION_SECRET`), grupos compartilhados.
- **Migrações:** 0001 init · 0002 … · 0003_master · 0004 compartilhamento · 0005_whatsapp_qr · 0006 opt-in WhatsApp (2.6.0) · 0007 comprovantes (2.7.0) · 0008 dados na nuvem (2.8.0).
- **MCK Kofre IA (2.10.0):** `POST /api/ia/chat` só interpreta a pergunta (IA ou regras em português) e devolve a intenção validada com período em datas de São Paulo; o app calcula em centavos sobre os dados do aparelho (`src/lib/ia/calculo.ts`) e monta o texto. A IA nunca recebe valores. 30 perguntas/h por usuário (memória). Somente leitura. 2.10.1: resposta só 10 s após o envio (atraso no app, `src/lib/ia/atraso.ts`, `VITE_KOFRE_IA_ATRASO_MS`, padrão 10000), com "digitando..." e uma pergunta por vez.
- **Pastas-chave:** `server/ia/*` (intencao, regras, modelo, routes), `src/lib/ia/*`, `src/components/KofreIA.tsx`, `server/whatsapp/*` (manager, optout), `server/alertas/*`, `server/master/*`, `src/pages/*` (Alertas, Master…), `src/lib/changelog.ts`, `src/lib/folha/tabelas.ts`.
- **Início em abas (2.10.2):** `src/lib/abertos.ts` (`abertoDoMes`, `dividaTotal`, centavos via `remainingCents`), `src/components/AbertosAbas.tsx`, `src/lib/useHoje.ts` (hoje em São Paulo, reconfere a cada minuto/ao voltar).
- **Extrato do banco (2.11.0):** `src/lib/extratoPdf.ts` (PDF → linhas por posição → lançamentos; `rowsFromLines` para testes), `src/lib/extrato.ts` (revisão unificada OFX/PDF, categorias por palavras-chave, Pix próprio, estorno, resumo, gravação idempotente `ofx:`/`pdf:<hash>`), `src/components/ExtratoRevisao.tsx`. Receitas importadas usam campos opcionais novos em `Income` (`origin`, `importId`, `payer`, `category`, `refundOf`) sem índice — sem versão nova do Dexie. Categorias extras só no app: `EXPENSE_CATEGORIES` (`src/lib/categories.ts`); `CATEGORIES` continua igual à lista do servidor.
- **Comprovantes (2.11.0):** tipo detectado pelos bytes em `src/lib/receipts.ts` (`detectReceiptType`/`normalizeReceiptFile`), porque no Android o arquivo pode vir sem extensão e sem tipo.
- **Onde fica a versão (atualizar tudo junto):** `package.json`, `src/lib/changelog.ts` (APP_VERSION + entrada), `CHANGELOG.md`, `server/lib/versao.ts`, `server/__tests__/auth.test.ts`, `src/lib/__tests__/changelog.test.ts`, `README.md`.

## 4. Decisões do dono (com data)

- **2026-11-29** — Criar um app de finanças pessoais separado do MCKBOT e do ERP. Nome escolhido: **Minha Caixa Kofre** (iniciais MCK).
- **2026-11-29** — Recursos pedidos: gráfico a receber/a pagar, fontes de renda (salário, renda extra, benefício), parcelamento automático, comprovante obrigatório ao dar baixa, pop-up de boleto pendente no centro da tela.
- **2026-11-29** — Publicar de graça. Assinatura **R$ 15/mês**, **teste grátis de 2 dias**, cobrança pelo **Mercado Pago do MCKBOT**. Login, confirmação de e-mail/telefone, pagamento e vencimento iguais ao MCKBOT. Mayck é o **Master**.
- **2026-11-30** — Banco: usar o Supabase do MCKBOT com schema `kofre`.
- **2026-11-30** — Painel Master no modelo do MCKBOT, para acompanhar todos os clientes.
- **2026-11-30** — Folha: salário líquido a partir do bruto (INSS, IRRF), FGTS 8% só informativo, descontos configuráveis (VT 6% limitado ao benefício, combustível, VR/VA, saúde, odonto, pensão, consignado, sindical, outros) em R$ ou %.
- **2026-12-01** — Formato padrão de conta: **valor da parcela × nº de parcelas**, total calculado.
- **2026-12-01** — Conta recorrente mensal (ex.: aluguel) com ativar/desativar; convite para parceiro/família com login e senha gerados.
- **2026-12-01** — Buscar boletos automaticamente pelo CPF/CNPJ: **fora por enquanto** (exige DDA/Open Finance/Serasa pagos). Não contratar sem OK.
- **2026-12-02** — WhatsApp para alertas por QR/código (Baileys, não oficial, grátis, risco de bloqueio aceito). **Não usar o número particular.** Mayck vai comprar um **chip pré-pago só para o Kofre**. Ativar no WhatsApp comum (o Business falhou no pareamento).
- **2026-12-02** — Os clientes devem **dar permissão** para receber mensagens (o cliente inicia a conversa), para proteger o número contra bloqueio.
- **2026-12-07** — **MCK Kofre IA** (2.10.0): assistente flutuante só de consulta/análise das despesas, nas cores preto/vermelho/branco; valores sempre calculados, nunca inventados; sem nome do provedor para o cliente. Publicação autorizada ao terminar (upload web). Migração Prisma só com OK dele.
- **2026-12-07** — MCK Kofre IA com **delay de 10 s** na resposta (2.10.1), indicador "digitando...", atraso no app e não no servidor.
- **2026-12-09** — Início com abas **"Este mês"** (padrão: em aberto com vencimento no mês atual de São Paulo, vira sozinho de mês) e **"Dívida total"** (tudo não pago, por mês). Decisão registrada (Leandro, a pedido): vencidas de **meses anteriores** aparecem em "Este mês" num destaque "Vencidas" com valor **separado, não somado** ao do mês; vencidas do próprio mês contam no mês. Aba escolhida não é lembrada. Total geral só na aba 2.
- **2026-12-09** — **Extrato em PDF** além de OFX (2.11.0): ler o PDF e tratar entradas e saídas, de onde veio cada entrada, para onde foi cada saída, por categoria; revisão antes de gravar; entradas viram receitas. Ajuste do Mayck: Pix enviado/recebido do **próprio titular** = categoria "Transferência entre contas próprias", fora dos totais de entradas/saídas e mostrado à parte. Pix devolvido = entrada "Estorno/devolução", ligada ao gasto original quando achado. Testes só com extratos fictícios (repositório público).
- **2026-12-09** — Bug no Android: comprovante sem extensão recusado ao pagar parcela — corrigido na mesma 2.11.0 (tipo pelos bytes).
- **2026-12-03** — Lançar despesas mandando **foto do comprovante pelo WhatsApp**: IA/OCR lê valor, data, estabelecimento, categoria e forma de pagamento; pede confirmação quando houver dúvida; bloqueia duplicados. Aprovada a criação de chave **gratuita** do Google Gemini só para o Kofre.

## 5. Regras permanentes

- Publicar versões do Kofre está autorizado pelo Mayck.
- **Nada pago** sem OK dele (planos, upgrade, chip, Ads, faturamento do Google AI Studio). Se aparecer cobrança, parar e perguntar.
- **Captcha/verificação de robô:** parar e perguntar a ele antes de resolver.
- Nunca ler, imprimir ou reportar valores de envs. Não mexer em `MASTER_KEY`, credenciais do Mercado Pago nem SMTP Brevo (são do MCKBOT).
- Não guardar dados de clientes no cofre do Hark.
- Mayck prefere respostas curtas, em português do Brasil, com datas absolutas.
- Atualizar todo ano as tabelas de INSS/IRRF em `src/lib/folha/tabelas.ts`.

## 6. WhatsApp — como funciona

- Master entra com `maycksilvacf@…` > Mais > Perfil > **🛡️ Painel Master** > aba **WhatsApp**: Conectar por QR Code ou por código, Desconectar, mensagem de teste, chave "Usar WhatsApp para alertas e verificação", máximo por hora.
- Anti-bloqueio: fila única, 3–8 s aleatórios entre mensagens, 60/h por padrão, prioridade para códigos, rodapé "Responda SAIR", SAIR/PARAR/STOP desliga o cliente, silêncio 21h–8h.
- Alertas só vão para quem confirmou o número e aceitou (opt-in).
- 2.6.0: pop-up "Receber avisos no WhatsApp?" > o cliente toca em Permitir > abre o WhatsApp com o número do Kofre e um código > o cliente envia > o servidor vincula o número e responde confirmando.
- Limitações: Render Free dorme e derruba a conexão até acordar; trocar `SESSION_SECRET` invalida a sessão (precisa parear de novo); comprovantes acima de 1,5 MB ficam só no aparelho.

## 7. Comprovantes pelo WhatsApp (2.7.0, no ar desde 2026-12-03)

Fluxo: o cliente manda a foto > o Gemini extrai valor, data, estabelecimento, categoria e pagamento com nível de confiança > se tudo estiver seguro, lança e responde o resumo (DESFAZER cancela); se houver dúvida, pede SIM ou correção > duplicado (mesma imagem ou mesmo valor+data+estabelecimento) é recusado > como os dados ficam no aparelho, o servidor guarda numa caixa de entrada (`ComprovanteLancamento`) e o app importa ao abrir, com origem "Comprovante via WhatsApp".

## 8. Pendências

1. Mayck comprar o chip e parear no Master (WhatsApp comum).
2. Testar 2.6.0/2.7.0 com o chip pareado e comprovantes reais (leitura do Gemini não testada ao vivo).
3. Separar o Kofre do MCKBOT no Render antes do dia ~15 (horas do plano grátis).
4. Mayck testar as versões 2.2.4 a 2.5.0 e mandar prints.
5. Play Store (oferecido, não feito).
6. Boletos automáticos por CPF/CNPJ: só com OK e orçamento.
7. Renovar o token GitHub do Hark (venceu 2026-12-03) ou seguir com upload web.
8. Extrato PDF (2.11.0): Mayck testar com PDFs de outros bancos; cada banco novo que falhar vira teste fictício no mesmo formato. Extrato importado em OFX e depois em PDF do mesmo período duplica (ids diferentes) — avisar/evitar numa próxima versão se ele pedir.
9. MCK Kofre IA: testar ao vivo com a chave do Render; o app não tem cadastro de cartão (nome/final) — "cartão" usa forma de pagamento crédito/débito, categoria Cartão e o texto do banco/descrição. Cadastro de cartões exigiria campo novo no app (sem migração no servidor).

## 9. Histórico de versões

| Versão | Data | Commit | O que mudou | Status |
|---|---|---|---|---|
| 1.0 | 2026-11-29 | b540b57 | App inicial: dados locais, parcelamento, comprovante obrigatório, leitor de boleto (linha/câmera/PDF), pop-up de pendências, backup JSON | local |
| 2.0 | 2026-11-29/30 | bc8d8f3 | Servidor: login com código por e-mail e celular, assinatura Mercado Pago, alertas, Master, /healthz e /api/versao | no ar 2026-11-30 |
| 2.1.0 | 2026-11-30 | 110dc0e | Painel Master estilo MCKBOT, conta pelo valor da parcela, salário pelo bruto (INSS/IRRF 2026, descontos) | no ar |
| 2.1.1 | 2026-12-01 | d48dade | Tela Mais em lista; editar/excluir rendas, tipos e contas | no ar |
| 2.2.0 | 2026-12-01 | a965d4e | Pagar, Pago parcial e Comprovantes por parcela; baixa automática | no ar |
| 2.2.1 | 2026-12-01 | 8f36d43 | Nº de parcelas digitável, limite 600 | no ar |
| 2.2.2 | 2026-12-01 | 3e725bd | Lentidão em contas grandes corrigida; 24 parcelas por vez | no ar |
| 2.2.3 | 2026-12-01 | 4e3172d | Botão "Instalar o app" | no ar |
| 2.2.4 | 2026-12-01 | 42565a9 | Ver comprovante e Voltar para em aberto | no ar |
| 2.3.0 | 2026-12-02 | 59bac25 | Conta recorrente mensal | no ar |
| 2.4.0 | 2026-12-02 | cbb55d1 | Convite parceiro/família, contas compartilhadas | no ar |
| 2.5.0 | 2026-12-02 | 1dbbbe9 | WhatsApp por QR/código no Master (Baileys) | no ar |
| 2.6.0 | 2026-12-03 | 548140c | Permissão do cliente para avisos no WhatsApp: pop-up + botão "Permitir no WhatsApp" (wa.me com código de 6 caracteres, 30 min), número ligado ao receber a mensagem; fluxo antigo em "Prefiro receber um código"; Master conta clientes com permissão | no ar (junto com 2.7.0) |
| 2.7.0 | 2026-12-03 | 9f7cb03 | Despesas por foto de comprovante no WhatsApp: leitura Gemini com confiança por campo, SIM/correção/DESFAZER, duplicados (hash e valor+data+local), caixa de entrada no servidor e importação no app (conta paga + comprovante + origem); categoria Alimentação. Precisa de GEMINI_API_KEY | no ar 2026-12-03 00:41 |
| 2.7.1 | 2026-12-03 | 3660bfe | Remetente por LID, variantes de número, logs [wa-in]/[comprovantes], instrução para foto sem permissão | anterior (deploy 2026-12-03 01:27, dep-dc8euas9v7es73900pe0; testes 218/218) |
| 2.8.0 | 2026-12-05 | f8c14bb | Seus dados na nuvem: tabela `DadosNuvem` (migração 0008), `/api/nuvem` (cópia gzip + AES-256-GCM, rev/409, 20 MB, assinatura ativa), cartão em Mais, salvar automático, restaurar em aparelho novo, escolha em conflito; avisos em resumo único (uma mensagem por rodada, seções por data, subtotal e total). Pedidos do Mayck 2026-12-05 05:00 e 08:20 | anterior (deploy 2026-12-05, dep-dca3i92vcj2c73dbhd2g; testes 221/221) — Leandro |
| 2.9.0 | 2026-12-07 | db7013a (local 6dda357) | Importar extrato do banco (OFX) em Mais: leitura no aparelho, saídas viram contas pagas (`origin: 'ofx'`, forma de pagamento pela descrição), sem duplicar (`importId` ofx:ACCTID:FITID). Sem servidor/migração. Pedido do Mayck 2026-12-07 01:10 | **produção atual** — upload web e publicado em 2026-12-07 (OK do Mayck 01:38; testes 224/224) — Leandro |
| 2.10.0 | 2026-12-07 | 2d11a63 (local aa656e7/8d4f64f, árvore igual) | MCK Kofre IA: botão flutuante + chat (minimizar/expandir/fechar), `/api/ia/chat` só interpreta (IA ou regras), cálculo em centavos no aparelho, contexto curto da conversa, limite 30/h, somente leitura. Sem migração. Testes focados 18/18, typecheck e build ok | enviada por upload web ao GitHub (2d11a63); deploy a confirmar — Leandro |
| 2.10.1 | 2026-12-07 | (commit local sobre 2d11a63) | MCK Kofre IA: resposta só após 10 s do envio (espera o restante; se demorar mais, não soma), "digitando...", atraso no cliente (constante configurável, padrão 10000 ms), minimizar/fechar durante a espera, envio bloqueado até responder. Sem servidor/migração. Testes focados ok, typecheck e build ok | incluída no upload da 2.10.2 — Leandro |
| 2.10.2 | 2026-12-09 | 5176280 (local 7a58590) | Início em abas "Este mês" (vencidas de meses anteriores à parte, não somadas) e "Dívida total" (por mês); hoje em São Paulo com virada automática. Sem servidor/migração. Typecheck, build e teste focado ok | publicada no GitHub por upload web (5176280) — Leandro |
| 2.11.0 | 2026-12-09 | (commits locais sobre 7a58590) | Importar extrato em **PDF** (parser genérico por posição; Itaú, Nubank, Bradesco, BB, Caixa, Inter, Santander, Mercado Pago, PicPay) e OFX com **revisão** (Entrada/Saída, categoria, origem, tipo de receita, desmarcar, "já importada"); saídas = despesas pagas por categoria, entradas = receitas recebidas; Pix próprio fora dos totais; estorno ligado ao gasto; resumo do período. Correção do comprovante sem extensão no Android (tipo pelos bytes). Sem servidor/migração/Dexie novo. Testes `src` 153/153 + server comprovantes/ia/versão ok, typecheck e build ok; extrato real do Mayck conferido só localmente (320 lançamentos, saldo bate) | pronta para upload web (`kofre-2.11.0-upload/`); sem push/deploy — Leandro |

## 10. Como retomar (checklist para outro Hark)

1. `cd /workspace/work/minha-caixa-kofre && git fetch && git status` (branch `kofre`).
2. Ler esta ata, o `README.md` e o `CHANGELOG.md`.
3. `npm test`, `npm run typecheck`, `npm run build` antes de qualquer commit.
4. Subir a versão em todos os arquivos da seção 3.
5. Push para `kofre` (ou upload web), deploy manual do commit no Render, conferir `/api/versao`.
6. Acrescentar a linha na seção 9 e qualquer decisão nova na seção 4.
