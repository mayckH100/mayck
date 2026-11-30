# Changelog — Minha Caixa Kofre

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
