/**
 * Novidades de cada versão, mostradas uma vez no app depois da atualização ("O que há de novo").
 * Ao lançar uma versão: suba "version" no package.json, ajuste APP_VERSION e adicione a entrada no topo (e no CHANGELOG.md).
 */
export const APP_VERSION = '2.11.0';

export interface ChangelogEntry { versao: string; data: string; titulo: string; itens: string[] }
export const CHANGELOG: ChangelogEntry[] = [
  {
    versao: '2.11.0',
    data: '2026-12-09',
    titulo: 'Extrato em PDF, entradas e categorias',
    itens: [
      'Em Mais > Importar extrato, agora vale o PDF do banco além do OFX (PDF com texto; foto ou PDF escaneado não dá para ler).',
      'Antes de gravar você revisa cada lançamento: Entrada ou Saída, categoria, quem pagou e o tipo de receita. Desmarque o que não quiser.',
      'Saídas viram gastos pagos em Contas, por categoria; entradas viram receitas recebidas em Rendas, com a origem. Pix entre contas suas fica à parte.',
      'Resumo do período: entradas, saídas, saldo, gastos por categoria e entradas por origem. Nada é lançado duas vezes.',
      'Correção: no Android, comprovante em PDF ou foto sem extensão no nome agora é aceito ao pagar uma parcela.',
    ],
  },
  {
    versao: '2.10.2',
    data: '2026-12-09',
    titulo: 'Início: Este mês x Dívida total',
    itens: [
      'Na tela Início, a aba "Este mês" mostra só o que falta pagar das contas que vencem neste mês, com a lista delas. Vira sozinha no mês seguinte.',
      'Contas de meses anteriores ainda não pagas aparecem à parte, como "Vencidas", sem somar no valor do mês.',
      'A aba "Dívida total" mostra tudo o que falta pagar, de todos os meses, separado por mês.',
    ],
  },
  {
    versao: '2.10.1',
    data: '2026-12-07',
    titulo: 'MCK Kofre IA: resposta com calma',
    itens: [
      'Depois de enviar a pergunta, a MCK Kofre IA mostra "digitando..." e responde em cerca de 10 segundos.',
      'Enquanto isso você pode minimizar ou fechar a janela; a resposta fica lá quando você voltar. Uma pergunta por vez.',
    ],
  },
  {
    versao: '2.10.0',
    data: '2026-12-07',
    titulo: 'MCK Kofre IA: pergunte sobre seus gastos',
    itens: [
      'Toque no botão IA, no canto de baixo da tela, e pergunte: "quanto gastei este mês?", "e com alimentação em novembro?", "qual foi minha maior despesa?", "compare com o mês passado".',
      'A resposta traz o total, o período, quantos lançamentos entraram e o filtro usado. Os valores são calculados com os seus lançamentos, no seu aparelho.',
      'A MCK Kofre IA só consulta: não cria, altera nem apaga nada. Você pode minimizar, expandir ou fechar a janela sem sair da página.',
    ],
  },
  {
    versao: '2.9.0',
    data: '2026-12-07',
    titulo: 'Importe o extrato do seu banco',
    itens: [
      'Baixe o extrato em OFX no app do seu banco e importe em Mais > Importar extrato do banco: cada saída vira um gasto pago em Contas.',
      'A forma de pagamento (Pix, débito, boleto, saque) vem da descrição do extrato, e você pode editar depois.',
      'Importou o mesmo período de novo? O Kofre pula o que já estava lá. O arquivo é lido só no seu aparelho.',
    ],
  },
  {
    versao: '2.8.0',
    data: '2026-12-05',
    titulo: 'Seus dados na nuvem',
    itens: [
      'Agora você pode guardar uma cópia cifrada dos seus dados na sua conta, com os comprovantes: Mais > Seus dados na nuvem.',
      'Ligue "Salvar automaticamente" e cada mudança vai para a nuvem sozinha. Trocou de celular? Entre na sua conta e o Kofre oferece restaurar tudo.',
      'Usando em dois aparelhos, se um salvar antes do outro o Kofre pausa e pergunta qual cópia vale, sem apagar nada sem você escolher.',
      'Avisos de contas agora chegam num resumo só: em vez de uma mensagem por conta, uma mensagem organizada por data de vencimento, com o total a pagar.',
    ],
  },
  {
    versao: '2.7.1',
    data: '2026-12-03',
    titulo: 'Comprovantes pelo WhatsApp mais confiáveis',
    itens: [
      'O Kofre agora reconhece o seu número em mais casos ao receber a foto do comprovante (inclusive contas antigas do WhatsApp).',
      'Mandou a foto sem ter ligado o WhatsApp? O Kofre responde explicando como permitir: Mais > Alertas > Permitir no WhatsApp.',
    ],
  },
  {
    versao: '2.7.0',
    data: '2026-12-03',
    titulo: 'Despesas pela foto do comprovante no WhatsApp',
    itens: [
      'Mande a foto do comprovante, cupom, nota ou recibo para o WhatsApp do Kofre: a despesa é lançada sozinha, já paga, com valor, data, categoria e forma de pagamento.',
      'Se algum dado ficar em dúvida, o Kofre pergunta antes: responda SIM ou corrija (ex.: valor 85,90 / pagamento pix). Errou? Responda DESFAZER.',
      'As despesas aparecem no app ao abrir, com o comprovante anexado e a origem "Comprovante via WhatsApp". Comprovante repetido não entra duas vezes.',
      'No Início, "Aguardando confirmação" mostra o que falta conferir. Nova categoria: Alimentação.',
    ],
  },
  {
    versao: '2.6.0',
    data: '2026-12-03',
    titulo: 'Avisos no WhatsApp com um toque',
    itens: [
      'Agora dá para permitir os avisos do Kofre no WhatsApp com um toque: o WhatsApp abre com uma mensagem pronta, é só enviar.',
      'O número que enviar a mensagem passa a receber os avisos (conta vencendo, boleto novo e limite de gastos).',
      'Prefere do jeito antigo? Em Perfil → Alertas, toque em "Prefiro receber um código".',
      'Para parar quando quiser, responda SAIR na conversa.',
    ],
  },
  {
    versao: '2.5.0',
    data: '2026-12-02',
    titulo: 'Códigos e avisos pelo WhatsApp',
    itens: [
      'O código de confirmação do celular e os alertas (conta vencendo, boleto novo, limite de gastos) agora podem chegar direto no seu WhatsApp.',
      'Os avisos só vão para quem confirmou o celular e ligou o WhatsApp em Perfil → Alertas.',
      'Não quer mais receber? É só responder SAIR na conversa. Para voltar, ligue de novo em Perfil → Alertas.',
    ],
  },
  {
    versao: '2.4.0',
    data: '2026-12-02',
    titulo: 'Controle a dois: convide quem divide as contas com você',
    itens: [
      'Em Mais → "👥 Compartilhar com parceiro/família", ligue o compartilhamento e convide quem você quiser só pelo nome.',
      'O Kofre cria o login e a senha da pessoa na hora: é só copiar ou enviar pelo WhatsApp. Ela não precisa se cadastrar nem pagar.',
      'Quem entra pelo convite vê as mesmas contas e rendas e também pode lançar contas e pagamentos. Tudo atualiza sozinho nos celulares.',
      'Você pode gerar uma senha nova ou remover o acesso de alguém quando quiser. Quem foi convidado pode criar a própria senha no Perfil.',
      'Sem compartilhamento ligado, nada muda: seus dados continuam só no seu aparelho.',
    ],
  },
  {
    versao: '2.3.0',
    data: '2026-12-02',
    titulo: 'Conta que se repete todo mês',
    itens: [
      'Na Nova conta, ligue "🔁 Repete todo mês" para contas como aluguel, condomínio ou internet: é só informar o valor mensal e o dia do vencimento.',
      'A conta entra sozinha todo mês no mesmo dia, até você desativar. Se o dia não existir no mês (ex.: 31), ela vence no último dia.',
      'Na lista, essas contas aparecem com o selo "🔁 Mensal" e os meses como "mês 1", "mês 2"…',
      'Ao editar, mude o valor ou o dia para os próximos meses (os pagos não mudam), desative ou reative a recorrência.',
      'O Início já conta os próximos meses da conta mensal na previsão de 6 meses.',
    ],
  },
  {
    versao: '2.2.4',
    data: '2026-12-01',
    titulo: 'Parcelas pagas: ver comprovante e reabrir',
    itens: [
      'Parcela paga agora tem os botões "Ver comprovante" e "Voltar para em aberto".',
      'Voltar para em aberto apaga os pagamentos e comprovantes daquela parcela (com confirmação).',
      'Na edição da conta, as parcelas pagas também têm "Comprovante" e "Em aberto".',
    ],
  },
  {
    versao: '2.2.3',
    data: '2026-12-01',
    titulo: 'Instale o app no celular',
    itens: [
      'Novo botão "Instalar o app" no Início e em Mais: o Kofre ganha ícone na tela do celular e abre como aplicativo.',
      'No iPhone, o botão mostra o passo a passo pelo Safari.',
    ],
  },
  {
    versao: '2.2.2',
    data: '2026-12-01',
    titulo: 'Pagamento mais rápido',
    itens: [
      'Pagar ou registrar pagamento parcial agora fecha na hora, mesmo em contas com muitas parcelas.',
      'Contas grandes mostram 24 parcelas por vez (as em aberto primeiro), com o botão "Mostrar mais parcelas".',
    ],
  },
  {
    versao: '2.2.1',
    data: '2026-12-01',
    titulo: 'Nº de parcelas mais fácil de digitar',
    itens: [
      'Agora dá para apagar e digitar qualquer nº de parcelas (ex.: 250) sem o número pular para 420.',
      'Limite de parcelas ampliado para 600.',
    ],
  },
  {
    versao: '2.2.0',
    data: '2026-12-01',
    titulo: 'Pagamento parcial e comprovantes por parcela',
    itens: [
      'Nova conta: preencha só o valor da parcela e o nº de parcelas. O total aparece na hora (ex.: 10x de R$ 100,00 = Total R$ 1.000,00). Quer digitar o total? Toque em “Prefiro informar o valor total”.',
      'Cada parcela agora tem 3 botões: Pagar, Pago parcial e Comprovantes.',
      'Pago parcial: lance o 1º pagamento com o comprovante, depois o 2º, quantos precisar. A barra mostra quanto já foi pago (ex.: R$ 500 de R$ 1.500).',
      'Quando a soma dos pagamentos chega ao valor da parcela, ela dá baixa sozinha como Paga. Com todas pagas, a conta fica Quitada.',
      'Comprovantes: veja todos os pagamentos da parcela, abra o comprovante em tela cheia, baixe ou compartilhe, e exclua um pagamento lançado errado.',
      'Início, alertas e previsões contam só o que falta pagar das parcelas parciais. Suas baixas antigas foram mantidas, com os comprovantes.',
    ],
  },
  {
    versao: '2.1.1',
    data: '2026-12-01',
    titulo: 'Mais fácil de tocar e de editar',
    itens: [
      'Rendas: toque em qualquer parte da renda (inclusive no valor) para editar. Os botões Salvar alterações e Excluir ficam claros, e excluir pede confirmação.',
      'Início: os próximos recebimentos abrem a renda com um toque.',
      'Recebimentos: a renda “todo dia 30” aparece certinho no dia 30; em meses sem dia 30 ou 31 vale o último dia do mês. Renda que ainda vai começar mostra o 1º recebimento.',
      'Contas: toque na conta para editar descrição, valor, parcelas, vencimento e categoria, ou para excluir. Parcelas já pagas e comprovantes não mudam.',
      'Tipos de renda (Mais): renomeie e exclua os seus tipos. Se o tipo estiver em uso, as rendas passam para “Outro”.',
      'Tela Mais organizada: Perfil, Alertas e Em breve em linhas fáceis de tocar.',
    ],
  },
  {
    versao: '2.1.0',
    data: '2026-11-30',
    titulo: 'Salário pelo bruto e contas pelo valor da parcela',
    itens: [
      'Rendas: cadastre o salário pelo valor BRUTO. O app calcula o INSS (tabela 2026), o imposto de renda (com a isenção até R$ 5.000 e a redução até R$ 7.350), os descontos da empresa e mostra o líquido e o FGTS.',
      'Descontos da empresa: vale-transporte (6%, limitado ao vale recebido), combustível, refeição/alimentação, planos de saúde e odontológico, pensão alimentícia, consignado, contribuição sindical e outros, em R$ ou %.',
      'Nova conta: informe o valor da parcela e o número de parcelas; o app calcula o total sozinho (ex.: 12x de R$ 1.500,00 = R$ 18.000,00).',
      'Tudo continua guardado só no seu aparelho.',
    ],
  },
];

/** Compara versões "x.y.z". */
export function compareVersions(a: string, b: string) {
  const pa = a.split('.').map(Number); const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}

/** Entradas que a pessoa ainda não viu (mais novas que a última versão vista). Sem versão vista: só a atual. */
export function unseenEntries(lastSeen: string | null | undefined, entries = CHANGELOG): ChangelogEntry[] {
  if (!lastSeen) return entries.filter((e) => e.versao === APP_VERSION);
  return entries.filter((e) => compareVersions(e.versao, lastSeen) > 0);
}
