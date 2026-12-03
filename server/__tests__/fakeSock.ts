import { EventEmitter } from 'node:events';
import type { QrSocket } from '../whatsapp/manager.js';

/** Socket do Baileys simulado (2.6.0+): nada sai para a rede. Igual ao de whatsapp-qr.test.ts. */
export class FakeSock extends EventEmitter implements QrSocket {
  ev = this as unknown as QrSocket['ev'];
  sent: { jid: string; text: string }[] = [];
  user = { id: '5511988887777:3@s.whatsapp.net' };
  async sendMessage(jid: string, content: any) {
    this.sent.push({ jid, text: content.text });
    return { key: { id: `MSG${this.sent.length}` }, message: { conversation: content.text } };
  }
  end() { /* ok */ }
  async onWhatsApp(...phones: string[]) { return phones.map((p) => ({ jid: `${p}@s.whatsapp.net`, exists: !p.endsWith('0000') })); }
}
