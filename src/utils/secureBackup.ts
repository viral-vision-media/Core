/**
 * v4 encrypted backup — AES-GCM with a PBKDF2-SHA-256 key (WebCrypto, on-device).
 * File shape is plain JSON so a user can see what it is, but the payload is unreadable
 * without the passphrase. There is no recovery: forget the phrase, lose the backup.
 */
import { now as clockNow } from './clock';

export const ENC_FORMAT = 'core-enc';
export const ENC_ITERATIONS = 150_000;
export const MIN_PASSPHRASE = 6;

export interface EncryptedBackup {
  format: typeof ENC_FORMAT;
  v: 1;
  salt: string; // base64
  iv: string; // base64
  iterations: number;
  data: string; // base64 ciphertext
  createdAt: string;
}

export class DecryptError extends Error {
  constructor(message = 'Wrong passphrase or damaged file.') {
    super(message);
    this.name = 'DecryptError';
  }
}

const b64 = (bytes: Uint8Array) => {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
};
const unb64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

function cryptoApi(): Crypto {
  const c = globalThis.crypto;
  if (!c?.subtle) throw new DecryptError('This device does not support encrypted backups.');
  return c;
}

async function deriveKey(pass: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const subtle = cryptoApi().subtle;
  const material = await subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export function isEncryptedBackup(value: unknown): value is EncryptedBackup {
  return Boolean(value) && typeof value === 'object' && (value as { format?: unknown }).format === ENC_FORMAT && typeof (value as { data?: unknown }).data === 'string';
}

export function passphraseProblem(pass: string): string | null {
  if (pass.length < MIN_PASSPHRASE) return `Use at least ${MIN_PASSPHRASE} characters.`;
  if (/^(password|123456|qwerty|core|abcdef)/i.test(pass)) return 'That passphrase is too easy to guess.';
  return null;
}

export async function encryptText(plain: string, passphrase: string, iterations = ENC_ITERATIONS): Promise<EncryptedBackup> {
  const problem = passphraseProblem(passphrase);
  if (problem) throw new DecryptError(problem);
  const salt = cryptoApi().getRandomValues(new Uint8Array(16));
  const iv = cryptoApi().getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt, iterations);
  const cipher = await cryptoApi().subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, new TextEncoder().encode(plain));
  return { format: ENC_FORMAT, v: 1, salt: b64(salt), iv: b64(iv), iterations, data: b64(new Uint8Array(cipher)), createdAt: clockNow().toISOString() };
}

export async function decryptText(bundle: EncryptedBackup, passphrase: string): Promise<string> {
  if (!isEncryptedBackup(bundle)) throw new DecryptError('Not an encrypted Core backup.');
  try {
    const key = await deriveKey(passphrase, unb64(bundle.salt), Math.max(1000, Number(bundle.iterations) || ENC_ITERATIONS));
    const plain = await cryptoApi().subtle.decrypt({ name: 'AES-GCM', iv: unb64(bundle.iv) as BufferSource }, key, unb64(bundle.data) as BufferSource);
    return new TextDecoder().decode(plain);
  } catch {
    throw new DecryptError();
  }
}
