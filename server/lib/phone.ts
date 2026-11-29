import { env, isProd, isTest } from '../config.js';
import { maskCelular } from './celular.js';

/**
 * Envio do código de confirmação do celular (cadastro).
 * O MCKBOT confirma só o e-mail por código e guarda o celular validado no formato; aqui o mesmo fluxo de código
 * (6 dígitos, 15 min, 5 tentativas, reenvio com espera) é repetido para o celular, por um provedor plugável:
 *
 *  PHONE_VERIFY_PROVIDER=
 *   - whatsapp → WhatsApp Cloud API oficial (Meta): WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID,
 *                WHATSAPP_TEMPLATE (modelo de AUTENTICAÇÃO aprovado, padrão "codigo_verificacao"),
 *                WHATSAPP_TEMPLATE_LANG (padrão "pt_BR"), WHATSAPP_GRAPH_VERSION (padrão "v21.0").
 *   - twilio   → SMS pela Twilio: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM (número remetente).
 *   - console  → só escreve o código no log (padrão fora de produção).
 *   - off      → não confirma o celular (padrão em produção quando nada foi configurado; o celular fica salvo
 *                sem confirmação e um aviso sai no log).
 * Nos testes, os códigos vão para a caixa em memória `phoneOutbox` (nada é enviado de verdade).
 */
export type PhoneProvider = 'whatsapp' | 'twilio' | 'console' | 'off';
export interface PhoneMessage { to: string; code: string; provider: PhoneProvider }
export const phoneOutbox: PhoneMessage[] = [];

export function phoneProvider(): PhoneProvider {
  const v = env('PHONE_VERIFY_PROVIDER').toLowerCase();
  if (v === 'whatsapp' || v === 'twilio' || v === 'console' || v === 'off') return v;
  return isProd() ? 'off' : 'console';
}
export const phoneVerificationEnabled = () => phoneProvider() !== 'off';
/** Canal mostrado na tela ("WhatsApp" ou "SMS"). */
export const phoneChannelLabel = () => (phoneProvider() === 'twilio' ? 'SMS' : 'WhatsApp');

async function viaWhatsApp(to: string, code: string) {
  const token = env('WHATSAPP_TOKEN');
  const phoneId = env('WHATSAPP_PHONE_NUMBER_ID');
  if (!token || !phoneId) throw new Error('WhatsApp não configurado (WHATSAPP_TOKEN e WHATSAPP_PHONE_NUMBER_ID)');
  const version = env('WHATSAPP_GRAPH_VERSION') || 'v21.0';
  const res = await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp', to, type: 'template',
      template: {
        name: env('WHATSAPP_TEMPLATE') || 'codigo_verificacao',
        language: { code: env('WHATSAPP_TEMPLATE_LANG') || 'pt_BR' },
        // Modelo de autenticação: o código vai no corpo e no botão "copiar código".
        components: [
          { type: 'body', parameters: [{ type: 'text', text: code }] },
          { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] },
        ],
      },
    }),
  });
  if (!res.ok) throw new Error(`WhatsApp Cloud API ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

async function viaTwilio(to: string, code: string) {
  const sid = env('TWILIO_ACCOUNT_SID');
  const tok = env('TWILIO_AUTH_TOKEN');
  const from = env('TWILIO_FROM');
  if (!sid || !tok || !from) throw new Error('Twilio não configurada (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM)');
  const body = new URLSearchParams({ To: `+${to}`, From: from, Body: `Minha Caixa Kofre: seu código de confirmação é ${code}. Vale por 15 minutos. Não compartilhe.` });
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: 'POST',
    headers: { authorization: 'Basic ' + Buffer.from(`${sid}:${tok}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  if (!res.ok) throw new Error(`Twilio ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

/** Envia o código. Nunca lança: devolve false se falhou (a tela permite reenviar). Nunca registra o código em produção. */
export async function sendPhoneCode(to: string, code: string): Promise<boolean> {
  const provider = phoneProvider();
  if (isTest()) { phoneOutbox.push({ to, code, provider }); return true; }
  try {
    if (provider === 'whatsapp') await viaWhatsApp(to, code);
    else if (provider === 'twilio') await viaTwilio(to, code);
    else if (provider === 'console') console.info(`[telefone:dev] código ${code} para ${maskCelular(to)}`);
    else return false;
    if (provider !== 'console') console.info(`[telefone] código enviado para ${maskCelular(to)} (${provider})`);
    return true;
  } catch (e) {
    console.error(`[telefone] falha ao enviar código para ${maskCelular(to)}:`, (e as Error).message);
    return false;
  }
}
