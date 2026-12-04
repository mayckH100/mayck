/** v1.63.6: resposta de quem recebeu a mensagem por engano (número ou pessoa errada). Sem gastar IA. */
const CONTATO_ERRADO_RE = /\b(n[uú]mero\s+errado|contato\s+errado|pessoa\s+errada|mandou\s+(pra|para\s+)?(a\s+)?pessoa\s+errada|mensagem\s+errada|foi\s+engano|[eé]\s+engano|por\s+engano|n[aã]o\s+sou\s+(eu|ele|ela|o|a)\b|n[aã]o\s+conhe[cç]o\s+(ningu[eé]m|ess[ea]|voc[eê]s?|nenhum)|n[aã]o\s+[eé]\s+(aqui|esse\s+n[uú]mero|meu\s+n[uú]mero)|n[aã]o\s+tem\s+ningu[eé]m\s+com\s+esse\s+nome|errou\s+o\s+n[uú]mero|engano)\b/i;
export function isContatoErrado(text: string): boolean {
  const t = (text || '').trim();
  return t.length > 0 && t.length <= 200 && CONTATO_ERRADO_RE.test(t);
}
export const TEXTO_CONTATO_ERRADO = 'Ah, entendi! Desculpe o engano, e agradeço por avisar 😊';
