import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { assertNfseEncryptionConfigured, nfseConfig } from './config.js';

const ENCRYPTION_VERSION = 'v1';

function getEncryptionKey(): Buffer {
  assertNfseEncryptionConfigured();

  const raw = nfseConfig.certEncryptionKey.trim();
  if (!raw) {
    throw new Error('NFSE_CERT_ENCRYPTION_KEY is empty');
  }

  const base64Decoded = Buffer.from(raw, 'base64');
  if (base64Decoded.length === 32) {
    return base64Decoded;
  }

  const utf8Decoded = Buffer.from(raw, 'utf8');
  if (utf8Decoded.length === 32) {
    return utf8Decoded;
  }

  throw new Error('NFSE_CERT_ENCRYPTION_KEY must be 32 bytes (base64 or plain)');
}

export function encryptSecret(plainText: string): string {
  const key = getEncryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [
    ENCRYPTION_VERSION,
    iv.toString('base64'),
    authTag.toString('base64'),
    encrypted.toString('base64'),
  ].join('.');
}

export function decryptSecret(serialized: string): string {
  const [version, ivBase64, authTagBase64, encryptedBase64] = serialized.split('.');
  if (version !== ENCRYPTION_VERSION || !ivBase64 || !authTagBase64 || !encryptedBase64) {
    throw new Error('Unsupported encrypted secret format');
  }

  const key = getEncryptionKey();
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivBase64, 'base64'));
  decipher.setAuthTag(Buffer.from(authTagBase64, 'base64'));

  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedBase64, 'base64')),
    decipher.final(),
  ]);

  return decrypted.toString('utf8');
}

export function computeCertificateFingerprint(pfxBase64: string): string {
  return createHash('sha256').update(pfxBase64).digest('hex');
}
