import { isContatoErrado, TEXTO_CONTATO_ERRADO } from './contatoErrado.js';
import { verificarEnvioEmMassa } from '../whatsapp/protecao/service.js';
import { prisma } from '../db.js';
import { mckQuotaStatus, MCK_QUOTA_REASON } from '../ai/mckQuota.js';
import { type ChatMessage } from '../ai/providers.js';
import { aiChat } from '../ai/core.js';
import { retrieve } from '../ai/service.js';
import { aiNotesPromptSection, contactIdOfConversation } from '../ai/contactNotes.js';
import { sendOutbound, handoffToHuman } from '../whatsapp/messaging.js';
import { openConversationFor } from '../whatsapp/multiCanal.js';
import { isProductActive } from '../billing/service.js';
import { parseJson } from '../lib/json.js';
import { personalize, inWindow } from './dispatcher.js';
import type { Contact, Conversation, Lead, LeadAiSettings } from '@prisma/client';
import { DEFAULT_LEAD_AI, getLegacyView, type LegacyLeadAi } from '../sdr/qualificacao.js';
import { notAutoReply } from '../sdr/autoReply.js';
import { conversaAvancadaFor, conversaCampanhaSection, estiloFinal, revisarResposta, cotaPermiteExtra, registrarTarefaEspecialista, avisarEquipe, HISTORICO_AVANCADO } from '../sdr/conversaService.js';
import { leadIrritado, resumoHandoff, TEXTO_PASSAGEM, MCK_IA_INDISPONIVEL } from '../sdr/conversa.js';
import { detectIntent } from '../sdr/intel.js';
import { isExplicitHumanRequest } from '../ai/humanRequest.js';

/**
 * Qualificação das respostas de campanha (MCK Mensagens) — etapa de qualificação do "SDR com IA" (v1.20.0).
 * O motor continua o mesmo de antes (mesmas mensagens, ações, tentativas e etiquetas); a configuração agora vem da
 * tela do SDR (server/sdr/qualificacao.ts) e o resultado também aparece no lead do SDR, quando ele existe.
 *
 * Quando um lead abordado por campanha responde, a IA lê a resposta e decide a intenção:
 *  - POSITIVO → lead QUALIFICADO; a IA confirma e apresenta o próximo passo (oferta) e a conversa segue
 *    a ação configurada: atendente humano (HANDOFF), um fluxo do MCKBOT (FLOW) ou o robô/IA normal (BOT).
 *  - NEGATIVO → lead AGUARDANDO; a IA agradece sem insistir e agenda nova tentativa em N dias.
 *    Depois de `maxAttempts` negativas o lead vira DESCARTADO e não é mais abordado.
 *  - DUVIDA   → a IA responde a dúvida (base de conhecimento) e conduz de volta para a qualificação.
 *  - SAIR     → opt-out: não recebe mais mensagens.
 */

export type Intent = 'POSITIVO' | 'NEGATIVO' | 'DUVIDA' | 'SAIR';
// v1.43.0: SEM_RESPOSTA (parou depois da última repescagem) volta à qualificação normal se o contato responder depois.
export const QUALIFYING_STATUSES = ['CONTATADO', 'RESPONDEU', 'AGUARDANDO', 'SEM_RESPOSTA'];

// Configuração única (v1.20.0): a etapa de qualificação do SDR com IA é a fonte de verdade; a linha antiga de
// LeadAiSettings vale como padrão enquanto a empresa não salvar pelo SDR (ver server/sdr/qualificacao.ts).
export { DEFAULT_LEAD_AI };

export async function getLeadAiSettings(orgId: string): Promise<LegacyLeadAi> {
  return getLegacyView(orgId);
}

/**
 * Prompt editável pelo cliente (texto com variáveis). Vazio/nulo = este padrão.
 * Variáveis: {tom} {sobre_empresa} {como_abordar} {proximo_passo} {nome} {tentativas} {max_tentativas}
 */
export const DEFAULT_PROMPT_TEMPLATE = [
  'Você é a assistente de pré-vendas da empresa no WhatsApp. Seu trabalho é QUALIFICAR o lead: descobrir com leveza se ele tem interesse e levá-lo ao próximo passo.',
  'Este lead autorizou contato e recebeu uma mensagem da empresa. Agora ele respondeu.',
  'Tom de voz: {tom}. Português do Brasil, mensagens curtas (no máximo 3 frases), no máximo 1 emoji.',
  '',
  'Sobre a empresa:',
  '{sobre_empresa}',
  '',
  'Como abordar e qualificar:',
  '{como_abordar}',
  '',
  'Próximo passo para quem tem interesse: {proximo_passo}.',
  'Nome do lead: {nome}. Tentativas sem interesse até agora: {tentativas} de {max_tentativas}.',
  '',
  'COMO CLASSIFICAR A ÚLTIMA MENSAGEM DO LEAD:',
  '- POSITIVO: demonstra interesse ("quero", "sim", "quanto custa", "pode mandar", pergunta como contratar ou agendar).',
  '- NEGATIVO: recusa agora ("não", "agora não", "sem dinheiro", "já tenho", "depois eu vejo", "não tenho interesse").',
  '- DUVIDA: faz uma pergunta ou comentário sem decidir (sobre o produto, condições, prazos, como funciona).',
  '- SAIR: pede para não receber mais mensagens, reclama do contato ou pede para ser removido. Também é SAIR quem diz que é número ou pessoa errada ("número errado", "não sou eu", "não conheço").',
  '',
  'COMO RESPONDER EM CADA CASO:',
  '- POSITIVO: comemore com naturalidade, confirme o interesse e apresente o próximo passo. Faça no máximo uma pergunta simples para avançar.',
  '- NEGATIVO: agradeça e respeite a decisão, sem insistir nem pressionar. Diga que fica à disposição. Nunca mencione que vai mandar outra mensagem.',
  '- DUVIDA: responda a dúvida usando a BASE e termine convidando para o próximo passo.',
  '- SAIR: peça desculpas pelo incômodo em uma frase e confirme que não vai mais enviar mensagens. Se for número errado, só peça desculpa pelo engano e agradeça o aviso, sem oferecer nada.',
  '- Ao falar do próximo passo, use exatamente as condições escritas acima (duração, quantidade, valores). Não troque nem misture números.',
  '- Use valores e regras exatamente como aparecem nas informações da empresa ou na BASE. Se não souber, diga que vai confirmar. Nunca invente preço.',
].join('\n');

export const PROMPT_VARIABLES = ['{tom}', '{sobre_empresa}', '{como_abordar}', '{proximo_passo}', '{nome}', '{tentativas}', '{max_tentativas}'];

/** Parte fixa (não editável): formato da saída que o sistema lê. Sem ela a classificação quebra. */
export function lockedPromptTail(knowledge: string): string {
  return [
    '',
    'FORMATO DA SUA SAÍDA (obrigatório): responda SOMENTE com um JSON válido em uma linha, sem texto antes ou depois:',
    '{"intencao":"POSITIVO|NEGATIVO|DUVIDA|SAIR","resposta":"mensagem para enviar ao lead","resumo":"até 15 palavras sobre o lead"}',
    'intencao: POSITIVO = tem interesse; NEGATIVO = não quer agora; DUVIDA = pergunta sem decidir; SAIR = não quer mais receber mensagens.',
    '',
    '### BASE',
    knowledge || '(sem informações relevantes)',
    '### FIM',
  ].join('\n');
}

/** Prompt de sistema da qualificação. Exportado para a tela mostrar e para os testes. */
export function buildQualifyPrompt(s: Pick<LeadAiSettings, 'instructions' | 'offer'> & { promptTemplate?: string | null }, ctx: { tone: string; companyInstructions: string; knowledge: string; leadName: string; attempts: number; maxAttempts: number }): string {
  const vars: Record<string, string> = {
    tom: ctx.tone || 'cordial, próximo e objetivo',
    sobre_empresa: ctx.companyInstructions || '(veja a BASE)',
    como_abordar: s.instructions || '(descubra o interesse com perguntas simples)',
    proximo_passo: s.offer || 'um atendente vai continuar o atendimento',
    nome: ctx.leadName || '(desconhecido)',
    tentativas: String(ctx.attempts),
    max_tentativas: String(ctx.maxAttempts),
  };
  const tpl = s.promptTemplate?.trim() || DEFAULT_PROMPT_TEMPLATE;
  const body = tpl.replace(/\{\s*(tom|sobre_empresa|como_abordar|proximo_passo|nome|tentativas|max_tentativas)\s*\}/g, (_m, k: string) => vars[k]);
  return body + '\n' + lockedPromptTail(ctx.knowledge);
}

const INTENTS: Intent[] = ['POSITIVO', 'NEGATIVO', 'DUVIDA', 'SAIR'];

export { isContatoErrado, TEXTO_CONTATO_ERRADO } from './contatoErrado.js';

/** Lê o JSON da IA de forma tolerante (cercas de código, texto em volta). */
export function parseQualifyOutput(raw: string): { intencao: Intent; resposta: string; resumo: string } | null {
  if (!raw) return null;
  const cleaned = raw.replace(/```(json)?/gi, '').trim();
  const start = cleaned.indexOf('{'), end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const j = JSON.parse(cleaned.slice(start, end + 1));
    const intencao = String(j.intencao ?? j.intent ?? '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') as Intent;
    if (!INTENTS.includes(intencao)) return null;
    return { intencao, resposta: String(j.resposta ?? '').trim(), resumo: String(j.resumo ?? '').trim().slice(0, 200) };
  } catch {
    return null;
  }
}

export interface QualifyResult { intent: Intent; reply: string; summary: string; error?: string; /** v1.26.0: textos que a IA recebeu (fontes da checagem final). */ fontes?: string }

/** Chama o provedor de IA (mesma configuração da IA do MCKBOT) e classifica a mensagem. */
export async function classifyLeadMessage(orgId: string, lead: Pick<Lead, 'name' | 'qualifyAttempts'>, text: string, history: ChatMessage[] = [], conversationId?: string, extraSystem = ''): Promise<QualifyResult> {
  const ai = await prisma.aiSettings.findUnique({ where: { orgId } });
  const s = await getLeadAiSettings(orgId);
  if (!ai) throw new Error('Configure a IA (provedor e chave) no MCKBOT > IA antes de usar a qualificação do SDR com IA.');
  // MCK IA: mesma cota diária por plano do MCKBOT (estourou: não chama provedor).
  if (ai.provider === 'mck' && (await mckQuotaStatus(orgId)).reached) {
    await prisma.aiUsage.create({ data: { orgId, conversationId: conversationId ?? null, provider: 'mck', model: ai.model, success: false, error: MCK_QUOTA_REASON } }).catch(() => undefined);
    throw new Error(MCK_QUOTA_REASON);
  }
  const hits = await retrieve(orgId, text, 3);
  const knowledge = hits.map((h) => `[${h.item.title}]\n${h.item.text}`).join('\n\n');
  const system = buildQualifyPrompt(s as any, {
    tone: ai.tone, companyInstructions: ai.instructions, knowledge,
    leadName: (lead.name ?? '').split(/\s+/)[0] ?? '', attempts: lead.qualifyAttempts ?? 0, maxAttempts: s.maxAttempts,
  });
  // Notas para a IA do contato (quando há conversa vinculada): dados internos, nunca revelados ao cliente.
  const notes = await contactIdOfConversation(orgId, conversationId).then((cid) => aiNotesPromptSection(orgId, cid)).catch(() => '');
  // Histórico precisa terminar com o usuário (Gemini recusa conversa terminando em "model").
  const msgs: ChatMessage[] = [{ role: 'system', content: [system, extraSystem, notes].filter(Boolean).join('\n') }, ...history.filter((m) => m.content), { role: 'user', content: text }];
  const fontes = msgs.map((m) => m.content).join('\n');
  let lastError = '';
  // v1.35.0: camada única (modelo reserva em falha passageira, espera após 429/503, registro com finalidade).
  // Resposta fora do formato JSON: uma nova pergunta (como antes).
  for (let attempt = 1; attempt <= 2; attempt++) {
    let text: string;
    try {
      text = (await aiChat({ orgId, conversationId: conversationId ?? null, purpose: 'campanha', settings: ai, messages: msgs, temperature: 0.3, maxTokens: Math.max(300, ai.maxTokens), timeoutMs: 20000, retries: attempt === 1 ? 1 : 0 })).text;
    } catch (e) {
      lastError = (e as Error).message;
      break;
    }
    const parsed = parseQualifyOutput(text);
    if (parsed) return { intent: parsed.intencao, reply: parsed.resposta, summary: parsed.resumo, fontes };
    lastError = 'Resposta da IA fora do formato esperado';
    // Sem JSON: trata como dúvida e usa o texto, se houver.
    if (text && !text.trim().startsWith('{')) return { intent: 'DUVIDA', reply: text.trim(), summary: '', error: lastError, fontes };
  }
  throw new Error(lastError || 'Falha na qualificação do SDR com IA');
}

function phoneOf(waId: string): string | null {
  return waId.includes('@') ? null : '+' + waId.replace(/\D/g, '');
}

async function findQualifyingLead(orgId: string, contact: Pick<Contact, 'id' | 'waId'>) {
  const phone = phoneOf(contact.waId);
  const or: any[] = [{ contactId: contact.id }];
  if (phone) or.push({ phone });
  return prisma.lead.findFirst({ where: { orgId, optOutAt: null, status: { in: QUALIFYING_STATUSES }, OR: or }, orderBy: { updatedAt: 'desc' } });
}

async function note(conv: Conversation, body: string) {
  await prisma.message.create({ data: { orgId: conv.orgId, conversationId: conv.id, direction: 'INTERNAL', sender: 'system', type: 'note', body, status: 'NOTE' } });
}

/**
 * Chamado pelo inbound (modo robô). Retorna true quando a qualificação (SDR com IA) cuidou da mensagem
 * (aí o MCKBOT não roda fluxos/IA normal para ela).
 */
export async function qualifyLeadInbound(conv: Conversation, contact: Contact, text: string): Promise<boolean> {
  if (!text?.trim()) return false;
  const s = await getLeadAiSettings(conv.orgId);
  if (!s.enabled) return false;
  if (!(await isProductActive(conv.orgId, 'MCKMENSAGEM'))) return false;
  const lead = await findQualifyingLead(conv.orgId, contact);
  if (!lead) return false;

  // v1.26.0: IA conversacional avançada (SDR › Inteligência). Desligada = null e tudo segue como antes.
  const aiCfg = await prisma.aiSettings.findUnique({ where: { orgId: conv.orgId }, select: { instructions: true, tone: true, provider: true, dailyLimit: true } });
  const adv = aiCfg ? await conversaAvancadaFor(conv.orgId, conv.id, aiCfg).catch(() => null) : null;
  const recent = await prisma.message.findMany({
    where: { orgId: conv.orgId, conversationId: conv.id, direction: { in: ['IN', 'OUT'] }, status: { not: 'FAILED' }, ...notAutoReply },
    orderBy: { createdAt: 'desc' }, take: adv ? HISTORICO_AVANCADO : 9,
  });
  // Remove a mensagem atual (já gravada) e garante que o histórico termine em "assistant" antes do texto do usuário.
  const hist = recent.reverse().slice(0, -1).map((m) => ({ role: (m.direction === 'IN' ? 'user' : 'assistant') as 'user' | 'assistant', content: m.transcript || m.body || '' }));

  // v1.26.0: pedido EXPLÍCITO de pessoa → passa ao vendedor com o resumo (sem gastar IA). Única transferência da IA.
  // v1.35.0 (regra do dono): lead irritado NÃO transfere; a equipe é avisada e a IA continua respondendo.
  if (adv?.cfg.handoff) {
    const handWords = parseJson<string[]>((await prisma.aiSettings.findUnique({ where: { orgId: conv.orgId }, select: { handoffKeywords: true } }))?.handoffKeywords, []).filter(Boolean);
    if (isExplicitHumanRequest(text, handWords)) {
      await sendOutbound({ conversation: conv, contact, payload: { type: 'text', text: TEXTO_PASSAGEM }, sender: 'ai', product: 'MCKMENSAGEM' } as any);
      await prisma.lead.update({ where: { id: lead.id }, data: { status: 'RESPONDEU', contactId: contact.id } });
      await handoffToHuman(conv, resumoHandoff(adv.contexto, 'pedido de atendente', text));
      return true;
    }
    if (leadIrritado(text, detectIntent(text).sentimento)) await avisarEquipe(conv.orgId, conv.id, adv.sdrLeadId, 'lead irritado', resumoHandoff(adv.contexto, 'lead irritado', text));
  }

  // v1.63.6: número/pessoa errada → desculpa curta e opt-out, sem IA e sem oferta.
  if (isContatoErrado(text)) {
    const { onLeadOptOut } = await import('./hooks.js');
    await sendOutbound({ conversation: conv, contact, payload: { type: 'text', text: TEXTO_CONTATO_ERRADO }, sender: 'ai', product: 'MCKMENSAGEM' } as any);
    await prisma.contact.update({ where: { id: contact.id }, data: { optOut: true } });
    await onLeadOptOut(conv.orgId, contact, new Date());
    await prisma.lead.update({ where: { id: lead.id }, data: { status: 'DESCARTADO', lastIntent: 'SAIR', nextAttemptAt: null } });
    await note(conv, 'Contato errado: a pessoa disse que não é quem procuramos. Pedimos desculpa e não enviaremos mais mensagens.');
    return true;
  }

  let r: QualifyResult;
  try {
    r = await classifyLeadMessage(conv.orgId, lead, text, hist, conv.id, adv ? conversaCampanhaSection(adv) : '');
  } catch (e) {
    await note(conv, `Qualificação do SDR com IA falhou (${(adv && aiCfg?.provider === 'mck' ? MCK_IA_INDISPONIVEL : (e as Error).message).slice(0, 200)}). A mensagem seguiu para o atendimento normal.`);
    return false;
  }
  // v1.26.0: estilo e checagem final da resposta da campanha (até 1 nova tentativa, se a cota permitir).
  let especialista = false;
  if (adv && aiCfg && r.reply) {
    const newest = [...recent].reverse(); // `recent` já foi invertido para o histórico (fica do mais antigo ao mais novo)
    const usadas = await prisma.aiUsage.count({ where: { orgId: conv.orgId, createdAt: { gte: new Date(new Date().setHours(0, 0, 0, 0)) } } });
    const rv = await revisarResposta(adv, {
      texto: estiloFinal(adv, r.reply, newest), plano: null, fontes: r.fontes ?? text, historyNewestFirst: newest,
      podeExtra: await cotaPermiteExtra(conv.orgId, aiCfg, usadas),
      regenerar: async (critica) => (await classifyLeadMessage(conv.orgId, lead, text, hist, conv.id, `${conversaCampanhaSection(adv)}\n${critica}\nResponda no MESMO formato JSON.`).catch(() => null))?.reply ?? null,
    });
    r = { ...r, reply: rv.texto };
    especialista = rv.especialista;
    if (especialista) await registrarTarefaEspecialista(adv, text, rv.problemas);
  }

  const now = new Date();
  const send = async (t: string) => { if (t) await sendOutbound({ conversation: conv, contact, payload: { type: 'text', text: t }, sender: 'ai', product: 'MCKMENSAGEM' } as any); };
  const tags = new Set(parseJson<string[]>(contact.tags, []));
  const setTag = async (add: string, remove: string[] = []) => {
    remove.forEach((x) => tags.delete(x)); tags.add(add);
    await prisma.contact.update({ where: { id: contact.id }, data: { tags: JSON.stringify([...tags]) } });
  };

  /** Executa a ação configurada; devolve false quando nada aconteceu (fluxo sem id, apagado ou que falhou). */
  const runAction = async (action: string, flowId: string | null, reason: string): Promise<boolean> => {
    if (action === 'HANDOFF') { await handoffToHuman(conv, reason); return true; }
    if (action === 'FLOW') {
      if (!flowId) { await note(conv, `Ação "Fluxo" sem fluxo escolhido (${reason}).`); return false; }
      const { startFlow } = await import('../flows/engine.js');
      try { await startFlow(flowId, conv, contact, { lastMessage: text }); return true; } catch (e) { await note(conv, `Não foi possível iniciar o fluxo (${reason}): ${(e as Error).message}`); return false; }
    }
    return true;
  };
  const allTags = [s.tagPositive, s.tagWaiting, s.tagDiscarded].filter(Boolean);
  // Etapa de qualificação do SDR com IA: o resultado também vai para o lead do SDR da mesma pessoa (quando existe).
  const toSdr = async () => {
    const { onCampaignQualified } = await import('../sdr/service.js');
    await onCampaignQualified(conv.orgId, contact, r.intent, r.summary);
  };

  switch (r.intent) {
    case 'POSITIVO': {
      await prisma.lead.update({ where: { id: lead.id }, data: { status: 'QUALIFICADO', qualifiedAt: now, lastIntent: 'POSITIVO', aiSummary: r.summary || lead.aiSummary, nextAttemptAt: null, contactId: contact.id } });
      if (s.tagPositive) await setTag(s.tagPositive, allTags);
      await send(r.reply);
      if (s.positiveMessage?.trim()) await send(personalize(s.positiveMessage, lead));
      await note(conv, `Lead qualificado pela IA (interessado).${r.summary ? ' Resumo: ' + r.summary : ''}`);
      await toSdr();
      await runAction(s.positiveAction, s.positiveFlowId, 'Lead qualificado: interessado');
      return true;
    }
    case 'NEGATIVO': {
      const attempts = (lead.qualifyAttempts ?? 0) + 1;
      const discard = s.negativeAction === 'DISCARD' || (s.negativeAction === 'RETRY' && attempts >= s.maxAttempts);
      const next = s.negativeAction === 'RETRY' && !discard ? new Date(now.getTime() + s.retryDays * 86400e3) : null;
      const status = discard ? 'DESCARTADO' : s.negativeAction === 'RETRY' ? 'AGUARDANDO' : 'RESPONDEU';
      await prisma.lead.update({ where: { id: lead.id }, data: { status, qualifyAttempts: attempts, nextAttemptAt: next, lastIntent: 'NEGATIVO', aiSummary: r.summary || lead.aiSummary, contactId: contact.id } });
      const tag = discard ? s.tagDiscarded : s.negativeAction === 'RETRY' ? s.tagWaiting : '';
      if (tag) await setTag(tag, allTags);
      await send(r.reply);
      await note(conv, discard
        ? `Lead sem interesse (${attempts}ª vez): marcado como Descartado (não será mais abordado).`
        : next ? `Lead sem interesse agora (${attempts}/${s.maxAttempts}). Em aguardo: nova tentativa em ${next.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}.`
        : 'Lead sem interesse agora.');
      await toSdr();
      if (s.negativeAction === 'FLOW' || s.negativeAction === 'HANDOFF') await runAction(s.negativeAction, s.negativeFlowId, 'Lead sem interesse');
      return true;
    }
    case 'SAIR': {
      const { onLeadOptOut } = await import('./hooks.js');
      await send(r.reply || 'Tudo bem, desculpe o incômodo. Não vamos mais te enviar mensagens.');
      await prisma.contact.update({ where: { id: contact.id }, data: { optOut: true } });
      await onLeadOptOut(conv.orgId, contact, now);
      await prisma.lead.update({ where: { id: lead.id }, data: { status: 'DESCARTADO', lastIntent: 'SAIR', nextAttemptAt: null } });
      await note(conv, 'Lead pediu para não receber mais mensagens (opt-out pela qualificação do SDR com IA).');
      return true;
    }
    default: {
      await prisma.lead.update({ where: { id: lead.id }, data: { status: 'RESPONDEU', lastIntent: 'DUVIDA', aiSummary: r.summary || lead.aiSummary, contactId: contact.id } });
      await toSdr();
      if (s.doubtAction === 'AI') {
        await send(r.reply);
        // v1.35.0: a IA não tinha a resposta nas Instruções → avisa a equipe com o resumo (sem transferir).
        if (especialista && adv?.cfg.handoff) await avisarEquipe(conv.orgId, conv.id, adv.sdrLeadId, 'dúvida fora das Instruções', resumoHandoff(adv.contexto, 'dúvida fora das Instruções', text));
        return true;
      }
      // Fluxo da dúvida sem id, apagado ou com erro: a IA responde (antes o lead ficava sem resposta nenhuma).
      if (!(await runAction(s.doubtAction, s.doubtFlowId, 'Lead com dúvida'))) await send(r.reply);
      return true;
    }
  }
}

/** Agendador: reaborda leads em AGUARDANDO cuja data chegou (dentro da janela da campanha). Um envio por chamada por org. */
export async function tickLeadRetries(now = new Date()): Promise<number> {
  const due = await prisma.lead.findMany({ where: { status: 'AGUARDANDO', nextAttemptAt: { lte: now }, optOutAt: null }, orderBy: { nextAttemptAt: 'asc' }, take: 20 });
  let sent = 0;
  const doneOrgs = new Set<string>();
  for (const lead of due) {
    if (doneOrgs.has(lead.orgId)) continue;
    const s = await getLeadAiSettings(lead.orgId);
    if (!s.enabled || !(await isProductActive(lead.orgId, 'MCKMENSAGEM'))) continue;
    const camp = lead.campaignId ? await prisma.campaign.findFirst({ where: { id: lead.campaignId, orgId: lead.orgId } }) : null;
    if (!inWindow(camp ?? { windowStart: '09:00', windowEnd: '20:00' }, now)) continue;
    const contact = lead.contactId ? await prisma.contact.findFirst({ where: { id: lead.contactId, orgId: lead.orgId } }) : null;
    if (!contact || contact.optOut) {
      await prisma.lead.update({ where: { id: lead.id }, data: { nextAttemptAt: null } });
      continue;
    }
    // Nova tentativa sai pelo WhatsApp da campanha, na conversa do contato naquele número.
    // v1.49.0: no rodízio, o número que já fala com este contato.
    const canalCamp = camp?.rodizio ? ((await prisma.campaignRecipient.findUnique({ where: { campaignId_leadId: { campaignId: camp.id, leadId: lead.id } }, select: { channelId: true } }))?.channelId ?? camp.channelId) : camp?.channelId;
    let conv = canalCamp
      ? await openConversationFor(lead.orgId, contact.id, canalCamp)
      : await prisma.conversation.findFirst({ where: { orgId: lead.orgId, contactId: contact.id, status: { not: 'CLOSED' } }, orderBy: { createdAt: 'desc' } });
    if (!conv?.channelId) continue;
    if (conv.mode === 'HUMAN') { // um atendente está cuidando: não reaborda
      await prisma.lead.update({ where: { id: lead.id }, data: { nextAttemptAt: null } });
      continue;
    }
    // v1.42.0: proteção do número (QR): segura a nova tentativa se o número chegou ao limite ou está no intervalo.
    if (!(await verificarEnvioEmMassa(conv.channelId, now)).ok) continue;
    // Claim atômico para não enviar duas vezes.
    const claimed = await prisma.lead.updateMany({ where: { id: lead.id, status: 'AGUARDANDO', nextAttemptAt: lead.nextAttemptAt }, data: { status: 'CONTATADO', nextAttemptAt: null } });
    if (claimed.count !== 1) continue;
    const msg = await sendOutbound({ conversation: conv, contact, payload: { type: 'text', text: personalize(s.retryMessage, lead) }, sender: 'bot', product: 'MCKMENSAGEM', bulk: true } as any);
    if (msg.status === 'FAILED') {
      await prisma.lead.update({ where: { id: lead.id }, data: { status: 'AGUARDANDO', nextAttemptAt: new Date(now.getTime() + 3600e3) } });
      continue;
    }
    await note(conv, `Nova tentativa automática enviada ao lead (SDR com IA, tentativa ${lead.qualifyAttempts + 1}).`);
    doneOrgs.add(lead.orgId);
    sent++;
  }
  return sent;
}
