import { afterEach, describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, hashTarget } from '@/lib/crypto/secrets';

describe('secrets', () => {
  const originalKey = process.env.TENANT_ENCRYPTION_KEY;

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.TENANT_ENCRYPTION_KEY;
    } else {
      process.env.TENANT_ENCRYPTION_KEY = originalKey;
    }
  });

  it('round-trips AES-256-GCM ciphertext with random IVs', () => {
    process.env.TENANT_ENCRYPTION_KEY = '0'.repeat(64);
    const a = encryptSecret('super-secret-jwk');
    const b = encryptSecret('super-secret-jwk');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^v1:[^:]+:[^:]+:[^:]+$/);
    expect(a).not.toContain('super-secret-jwk');
    expect(decryptSecret(a)).toBe('super-secret-jwk');
  });

  it('supports 32-byte base64 TENANT_ENCRYPTION_KEY', () => {
    process.env.TENANT_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    const encrypted = encryptSecret('log-api-secret');
    expect(decryptSecret(encrypted)).toBe('log-api-secret');
  });

  it('throws when TENANT_ENCRYPTION_KEY is missing or invalid length', () => {
    delete process.env.TENANT_ENCRYPTION_KEY;
    expect(() => encryptSecret('secret')).toThrow();

    process.env.TENANT_ENCRYPTION_KEY = 'abcd';
    expect(() => encryptSecret('secret')).toThrow();
  });

  it('throws on tampered auth tag or ciphertext', () => {
    process.env.TENANT_ENCRYPTION_KEY = '0'.repeat(64);
    const enc = encryptSecret('secret');
    const tampered = enc.slice(0, -2) + (enc.endsWith('aa') ? 'bb' : 'aa');
    expect(() => decryptSecret(tampered)).toThrow();
  });

  it('throws on malformed payload', () => {
    process.env.TENANT_ENCRYPTION_KEY = '0'.repeat(64);
    expect(() => decryptSecret('v2:aa:bb:cc')).toThrow();
    expect(() => decryptSecret('not-encrypted')).toThrow();
  });

  it('produces deterministic SHA-256 hex digest via hashTarget', () => {
    expect(hashTarget('Alice@Example.com')).toBe(hashTarget('alice@example.com'));
    expect(hashTarget('  Alice@Example.com  ')).toBe(hashTarget('alice@example.com'));
    expect(hashTarget('alice@example.com')).toMatch(/^[a-f0-9]{64}$/);
  });
});
