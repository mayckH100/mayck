# Changelog — Minha Caixa Kofre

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
