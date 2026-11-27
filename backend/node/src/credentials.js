import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const deriveKey = promisify(scrypt);
const SCRYPT = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt, 32, SCRYPT);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function passwordMatches(password, hash) {
  const valid = /^[0-9a-f]{32}:[0-9a-f]{64}$/.test(hash ?? '');
  const [salt, key] = valid ? hash.split(':').map((value) => Buffer.from(value, 'hex'))
    : [Buffer.alloc(16), Buffer.alloc(32)];
  const candidate = await deriveKey(password, salt, key.length, SCRYPT);
  return timingSafeEqual(candidate, key) && valid;
}

export function newSessionToken() {
  return randomBytes(32).toString('base64url');
}

export function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}
