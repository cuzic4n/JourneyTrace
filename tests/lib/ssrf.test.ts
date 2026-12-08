import { describe, expect, it } from 'vitest';
import { validateTenantFqdn } from '@/lib/security/ssrf';

describe('validateTenantFqdn', () => {
  it('accepts valid HTTPS public AIC hostname', async () => {
    const res = await validateTenantFqdn('openam-demo.forgeblocks.com', {
      resolveAddresses: async () => ['34.120.10.5'],
    });
    expect(res).toEqual({
      hostname: 'openam-demo.forgeblocks.com',
      origin: 'https://openam-demo.forgeblocks.com',
    });
  });

  it('normalizes explicit https:// origin and uppercase hostname', async () => {
    const res = await validateTenantFqdn('https://OpenAM-Demo.ForgeBlocks.com', {
      resolveAddresses: async () => ['34.120.10.5'],
    });
    expect(res).toEqual({
      hostname: 'openam-demo.forgeblocks.com',
      origin: 'https://openam-demo.forgeblocks.com',
    });
  });

  it.each([
    'http://openam-demo.forgeblocks.com',
    'https://localhost',
    'https://127.0.0.1',
    'https://10.0.0.1',
    'https://169.254.169.254',
    'https://[::1]',
    'https://user:pass@openam-demo.forgeblocks.com',
    'https://openam-demo.forgeblocks.com/am',
    'https://openam-demo.forgeblocks.com:8443',
    'https://postgres',
    'https://100.64.0.1',
    'https://[fe80::1]',
    '',
  ])('rejects unsafe target %s', async (input) => {
    await expect(
      validateTenantFqdn(input, { resolveAddresses: async () => ['127.0.0.1'] }),
    ).rejects.toThrow();
  });

  it.each([
    '127.0.0.1',
    '10.20.30.40',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.10',
    '100.64.0.5',
    '169.254.169.254',
    '0.0.0.0',
    '::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
  ])('rejects hostname whose DNS resolves to blocked address %s', async (address) => {
    await expect(
      validateTenantFqdn('evil.example.com', { resolveAddresses: async () => [address] }),
    ).rejects.toThrow();
  });

  it('rejects hostname that resolves to no addresses', async () => {
    await expect(
      validateTenantFqdn('empty.example.com', { resolveAddresses: async () => [] }),
    ).rejects.toThrow();
  });
});
