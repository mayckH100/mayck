import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const hmacSha256Hex = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('hex');
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/**
 * 2.5.0 — cifra de dados guardados no banco (sessão do WhatsApp por QR Code).
 * AES-256-GCM com chave de 32 bytes DERIVADA (HKDF-SHA256) do segredo de sessão que o app já usa
 * (SESSION_SECRET ou JWT_SECRET): nenhuma variável nova é exigida. O rótulo ("purpose") separa chaves
 * de usos diferentes. Trocar o SESSION_SECRET torna o dado ilegível (a sessão do WhatsApp precisa ser pareada de novo).
 * Formato: v1:<iv b64>:<tag b64>:<dados b64>.
 */
const PREFIX = 'v1';
export function deriveKey(purpose: string, secret: string = config.sessionSecret): Buffer {
  if (!secret) throw new Error('Segredo de sessão ausente: não é possível cifrar');
  return Buffer.from(hkdfSync('sha256', secret, 'minha-caixa-kofre', `kofre:${purpose}:v1`, 32));
}

export function encryptText(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [PREFIX, iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

export function decryptText(payload: string, key: Buffer): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== PREFIX) throw new Error('Formato de dado cifrado inválido');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1], 'base64'));
  decipher.setAuthTag(Buffer.from(parts[2], 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64')), decipher.final()]).toString('utf8');
}
