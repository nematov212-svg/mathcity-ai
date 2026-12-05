import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { config } from '../config/env.js';

function decodeKey(value: string, name: string): Buffer {
  const key = Buffer.from(value.trim(), 'base64');
  if (key.length !== 32) {
    throw new Error(`${name} must be a base64-encoded 32-byte key`);
  }
  return key;
}

function requiredKey(value: string, name: string): Buffer {
  if (!value) throw new Error(`${name} is not configured`);
  return decodeKey(value, name);
}

export function hashGooglePlayToken(token: string): string {
  const key = requiredKey(config.googlePlayTokenHashKey, 'GOOGLE_PLAY_TOKEN_HASH_KEY');
  return createHmac('sha256', key).update(token).digest('base64url');
}

export function encryptGooglePlayToken(token: string): string {
  const key = requiredKey(config.googlePlayTokenEncryptionKey, 'GOOGLE_PLAY_TOKEN_ENCRYPTION_KEY');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
}

export function decryptGooglePlayToken(encryptedToken: string): string {
  const key = requiredKey(config.googlePlayTokenEncryptionKey, 'GOOGLE_PLAY_TOKEN_ENCRYPTION_KEY');
  const [version, ivText, tagText, ciphertextText, extra] = encryptedToken.split('.');
  if (version !== 'v1' || !ivText || !tagText || !ciphertextText || extra) {
    throw new Error('Stored Google Play token has an invalid encrypted format');
  }

  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivText, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextText, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

export function createGooglePlayAccountId(userId: string): string {
  const key = requiredKey(config.googlePlayAccountIdKey, 'GOOGLE_PLAY_ACCOUNT_ID_KEY');
  return createHmac('sha256', key).update(`mathcity-google-play:${userId}`).digest('hex');
}
