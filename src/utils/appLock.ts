/**
 * v3 PIN lock — the PIN never leaves the device and is stored only as a salted hash in its own
 * localStorage key, so backups and exports never contain it.
 * Unit-tested in tests/v3.test.ts.
 */
import { now as clockNow } from './clock';

const PIN_KEY = 'core_pin_v1';
const ROUNDS = 1500;

export interface PinRecord {
  salt: string; // hex
  hash: string; // hex
  rounds: number;
  createdAt: string;
}

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4,8}$/.test(pin);
}

export function hasPin(): boolean {
  try {
    return Boolean(localStorage.getItem(PIN_KEY));
  } catch {
    return false;
  }
}

export function readPinRecord(): PinRecord | null {
  try {
    const raw = localStorage.getItem(PIN_KEY);
    return raw ? (JSON.parse(raw) as PinRecord) : null;
  } catch {
    return null;
  }
}

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(buf);
  else for (let i = 0; i < bytes; i++) buf[i] = Math.floor(Math.random() * 256);
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function digest(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Insecure context fallback (never on Capacitor / HTTPS): FNV-1a, still salted + iterated.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export async function derivePin(pin: string, salt: string, rounds = ROUNDS): Promise<string> {
  let current = `${salt}:${pin}`;
  for (let i = 0; i < rounds; i++) current = await digest(`${current}:${i}`);
  return current;
}

export async function setPin(pin: string): Promise<boolean> {
  if (!isValidPinFormat(pin)) return false;
  const salt = randomHex(16);
  const record: PinRecord = { salt, hash: await derivePin(pin, salt), rounds: ROUNDS, createdAt: clockNow().toISOString() };
  try {
    localStorage.setItem(PIN_KEY, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

export async function verifyPin(pin: string): Promise<boolean> {
  const record = readPinRecord();
  if (!record || !isValidPinFormat(pin)) return false;
  const candidate = await derivePin(pin, record.salt, record.rounds || ROUNDS);
  return constantTimeEqual(candidate, record.hash);
}

export function clearPin(): void {
  try {
    localStorage.removeItem(PIN_KEY);
  } catch {
    // Ignore
  }
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
