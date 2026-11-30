import crypto from 'node:crypto';
import { getRequiredEnv } from './config.ts';

const ARABIC_INDIC_MAP: Record<string, string> = {
  '\u0660': '0',
  '\u0661': '1',
  '\u0662': '2',
  '\u0663': '3',
  '\u0664': '4',
  '\u0665': '5',
  '\u0666': '6',
  '\u0667': '7',
  '\u0668': '8',
  '\u0669': '9',
  '\u06F0': '0',
  '\u06F1': '1',
  '\u06F2': '2',
  '\u06F3': '3',
  '\u06F4': '4',
  '\u06F5': '5',
  '\u06F6': '6',
  '\u06F7': '7',
  '\u06F8': '8',
  '\u06F9': '9',
};

export function normalizeDigits(input: string): string {
  return input
    .trim()
    .replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (ch) => ARABIC_INDIC_MAP[ch] ?? ch);
}

export function isValidNationalId(normalized: string): boolean {
  return /^\d{9}$/.test(normalized);
}

export function normalizeJordanianPhone(input: string): {
  valid: boolean;
  normalized: string | null;
} {
  const digitsNormalized = normalizeDigits(input).replace(/[\s\-()]/g, '');
  if (!digitsNormalized) {
    return { valid: true, normalized: null };
  }
  if (/^07\d{8}$/.test(digitsNormalized) || /^\+9627\d{8}$/.test(digitsNormalized)) {
    return { valid: true, normalized: digitsNormalized };
  }
  return { valid: false, normalized: null };
}

export function hmacId(nationalId: string): string {
  const key = getRequiredEnv('DATA_KEY');
  return crypto.createHmac('sha256', key).update(nationalId, 'utf8').digest('hex');
}

export function hashIp(ip: string): string {
  const key = getRequiredEnv('DATA_KEY');
  return crypto.createHmac('sha256', key).update(`ip:${ip}`, 'utf8').digest('hex');
}

export function hashBrowserToken(token: string): string {
  const key = getRequiredEnv('DATA_KEY');
  return crypto.createHmac('sha256', key).update(`browser:${token}`, 'utf8').digest('hex');
}

export function createSignedBrowserCookieValue(): { token: string; value: string } {
  const key = getRequiredEnv('DATA_KEY');
  const token = crypto.randomBytes(16).toString('hex');
  const sig = crypto.createHmac('sha256', key).update(`cookie:${token}`, 'utf8').digest('hex');
  return { token, value: `${token}.${sig}` };
}

export function verifySignedBrowserCookieValue(raw: string): string | null {
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0) return null;
  const token = raw.slice(0, dotIdx);
  const providedSig = raw.slice(dotIdx + 1);
  if (!/^[0-9a-f]{32}$/.test(token) || !/^[0-9a-f]{64}$/.test(providedSig)) {
    return null;
  }

  const key = getRequiredEnv('DATA_KEY');
  const expectedSig = crypto
    .createHmac('sha256', key)
    .update(`cookie:${token}`, 'utf8')
    .digest('hex');

  const a = Buffer.from(providedSig, 'hex');
  const b = Buffer.from(expectedSig, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  return token;
}

let cachedEncKey: Buffer | null = null;
let cachedRawEncKey: string | null = null;

export function getEncryptionKey(): Buffer {
  const raw = getRequiredEnv('ENC_KEY');
  if (cachedEncKey && cachedRawEncKey === raw) {
    return cachedEncKey;
  }

  let keyBuf: Buffer | null = null;

  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    keyBuf = Buffer.from(raw, 'hex');
  } else if (Buffer.byteLength(raw, 'utf8') === 32) {
    keyBuf = Buffer.from(raw, 'utf8');
  } else {
    const b64 = Buffer.from(raw, 'base64');
    if (b64.length === 32) {
      keyBuf = b64;
    }
  }

  if (!keyBuf || keyBuf.length !== 32) {
    throw new Error('ENC_KEY must decode to exactly 32 bytes (AES-256-GCM)');
  }

  cachedEncKey = keyBuf;
  cachedRawEncKey = raw;
  return keyBuf;
}

export function encryptField(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptField(encoded: string): string {
  const parts = encoded.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted field format');
  }
  const key = getEncryptionKey();
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const ciphertext = Buffer.from(parts[3], 'base64');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

const FILE_MAGIC = Buffer.from('ENC1', 'ascii');

export function encryptBuffer(plaintext: Buffer): Buffer {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([FILE_MAGIC, iv, tag, encrypted]);
}

export function decryptBuffer(payload: Buffer): Buffer {
  if (payload.length < FILE_MAGIC.length + 12 + 16) {
    throw new Error('Invalid encrypted file payload');
  }
  const header = payload.subarray(0, 4);
  if (!header.equals(FILE_MAGIC)) {
    throw new Error('Invalid encrypted file header');
  }
  const key = getEncryptionKey();
  const iv = payload.subarray(4, 16);
  const tag = payload.subarray(16, 32);
  const ciphertext = payload.subarray(32);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function timingSafeCompareSecret(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const b = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(a, b);
}
