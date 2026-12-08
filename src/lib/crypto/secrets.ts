import crypto from 'node:crypto';

const KEY_BYTES = 32;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const PAYLOAD_VERSION = 'v1';

function getEncryptionKey(): Buffer {
  const raw = process.env.TENANT_ENCRYPTION_KEY?.trim();
  if (!raw) {
    throw new Error('TENANT_ENCRYPTION_KEY environment variable is required');
  }

  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }

  if (/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    const decoded = Buffer.from(raw, 'base64');
    if (decoded.length === KEY_BYTES) {
      return decoded;
    }
  }

  throw new Error(
    'TENANT_ENCRYPTION_KEY must be a 32-byte key encoded as 64 hex characters or base64',
  );
}

/** Encrypts a tenant secret using AES-256-GCM envelope format `v1:<iv>:<tag>:<ciphertext>`. */
export function encryptSecret(plaintext: string): string {
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${PAYLOAD_VERSION}:${iv.toString('hex')}:${authTag.toString('hex')}:${ciphertext.toString('hex')}`;
}

/** Decrypts an AES-256-GCM secret encoded in `v1:<iv>:<tag>:<ciphertext>` format. */
export function decryptSecret(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== PAYLOAD_VERSION) {
    throw new Error('Invalid encrypted secret payload format');
  }

  const [, ivHex, tagHex, ciphertextHex] = parts;
  if (
    ivHex.length !== IV_BYTES * 2 ||
    tagHex.length !== AUTH_TAG_BYTES * 2 ||
    !/^[0-9a-fA-F]+$/.test(ivHex) ||
    !/^[0-9a-fA-F]+$/.test(tagHex) ||
    ciphertextHex.length % 2 !== 0 ||
    (ciphertextHex.length > 0 && !/^[0-9a-fA-F]+$/.test(ciphertextHex))
  ) {
    throw new Error('Malformed encrypted secret payload');
  }

  const key = getEncryptionKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));

  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(ciphertextHex, 'hex')),
    decipher.final(),
  ]);
  return plaintext.toString('utf8');
}

/** Normalizes (trim + lowercase) an identifier and computes its SHA-256 hex digest. */
export function hashTarget(value: string): string {
  const normalized = value.trim().toLowerCase();
  return crypto.createHash('sha256').update(normalized, 'utf8').digest('hex');
}
