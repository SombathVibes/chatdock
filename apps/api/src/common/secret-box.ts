import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Encrypts secrets (like Facebook Page tokens) before they are stored in the database,
 * so a database backup alone does not leak them. Key: TOKEN_ENCRYPTION_KEY in .env.
 */
function key() {
  const raw = process.env.TOKEN_ENCRYPTION_KEY?.trim();
  if (!raw) throw new Error('TOKEN_ENCRYPTION_KEY is not set in the API settings (.env).');
  // Any length of key text works: hash it to the 32 bytes AES-256 needs.
  return createHash('sha256').update(raw).digest();
}

export function hasEncryptionKey() {
  return Boolean(process.env.TOKEN_ENCRYPTION_KEY?.trim());
}

export function encrypt(plain: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1:${Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')}`;
}

export function decrypt(sealed: string) {
  if (!sealed.startsWith('v1:')) throw new Error('Unknown secret format');
  const data = Buffer.from(sealed.slice(3), 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key(), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
}
