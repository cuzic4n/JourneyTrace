import { describe, expect, it } from 'vitest';
import {
  buildOidcAuthorizationUrl,
  extractGroupsFromClaims,
  generatePkcePair,
  getOidcConfig,
  normalizeOidcIssuerInput,
  resolveOidcUserRole,
  signOidcTransaction,
  verifyOidcTransaction,
} from '@/lib/auth/oidc';

describe('OIDC SSO helpers', () => {
  it('generates PKCE verifier + S256 challenge and builds standard authorization URL', () => {
    const pkce = generatePkcePair();
    expect(pkce.codeVerifier.length).toBeGreaterThanOrEqual(40);
    expect(pkce.codeChallenge.length).toBeGreaterThanOrEqual(40);
    expect(pkce.codeChallenge).not.toBe(pkce.codeVerifier);

    const authUrl = buildOidcAuthorizationUrl({
      authorizationEndpoint: 'https://sso.example.com/authorize',
      clientId: 'jt-client',
      redirectUri: 'https://jt.example.com/api/auth/oidc/callback',
      scopes: 'openid profile email groups',
      state: 'state-123',
      nonce: 'nonce-456',
      codeChallenge: pkce.codeChallenge,
    });
    const parsed = new URL(authUrl);
    expect(parsed.searchParams.get('response_type')).toBe('code');
    expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
    expect(parsed.searchParams.get('code_challenge')).toBe(pkce.codeChallenge);
  });

  it('signs and verifies OIDC transaction cookies and rejects tampering or expiry', () => {
    const secret = 'test-signing-secret-1234567890';
    const token = signOidcTransaction(
      {
        state: 's1',
        nonce: 'n1',
        codeVerifier: 'v1',
        redirectUri: 'https://jt.example.com/api/auth/oidc/callback',
        expiresAtMs: Date.now() + 60_000,
      },
      secret,
    );
    expect(verifyOidcTransaction(token, secret)?.state).toBe('s1');
    expect(verifyOidcTransaction(`${token}tampered`, secret)).toBeNull();

    const expiredToken = signOidcTransaction(
      {
        state: 's2',
        nonce: 'n2',
        codeVerifier: 'v2',
        redirectUri: 'https://jt.example.com/api/auth/oidc/callback',
        expiresAtMs: Date.now() - 1000,
      },
      secret,
    );
    expect(verifyOidcTransaction(expiredToken, secret)).toBeNull();
  });

  it('maps IdP group claims case-insensitively to iam_engineer, tier2_support, or deny', () => {
    const cfg = {
      engineerGroups: ['IAM-Admins', 'Engineering'],
      supportGroups: ['Tier2-Support'],
      defaultRole: 'deny' as const,
    };

    expect(extractGroupsFromClaims({ groups: ['Tier2-Support'] }, 'groups')).toEqual([
      'Tier2-Support',
    ]);
    expect(resolveOidcUserRole(['iam-admins'], cfg)).toBe('iam_engineer');
    expect(resolveOidcUserRole(['tier2-support'], cfg)).toBe('tier2_support');
    expect(resolveOidcUserRole(['unrelated-group'], cfg)).toBeNull();
    expect(
      resolveOidcUserRole(['unrelated-group'], { ...cfg, defaultRole: 'tier2_support' }),
    ).toBe('tier2_support');
  });

  it('normalizes both base issuer URLs and full .well-known/openid-configuration URLs without doubling the suffix', () => {
    const wellKnown =
      'https://openam-visa.forgeblocks.com/am/oauth2/realms/root/realms/alpha/.well-known/openid-configuration/';
    expect(normalizeOidcIssuerInput(wellKnown)).toEqual({
      issuerUrl: 'https://openam-visa.forgeblocks.com/am/oauth2/realms/root/realms/alpha',
      discoveryUrl:
        'https://openam-visa.forgeblocks.com/am/oauth2/realms/root/realms/alpha/.well-known/openid-configuration',
    });

    const baseOnly = 'https://openam-visa.forgeblocks.com/am/oauth2/alpha/';
    expect(normalizeOidcIssuerInput(baseOnly)).toEqual({
      issuerUrl: 'https://openam-visa.forgeblocks.com/am/oauth2/alpha',
      discoveryUrl:
        'https://openam-visa.forgeblocks.com/am/oauth2/alpha/.well-known/openid-configuration',
    });
  });

  it('defaults OIDC scopes to standard "openid profile email" when OIDC_SCOPES is unset', () => {
    const prev = process.env.OIDC_SCOPES;
    delete process.env.OIDC_SCOPES;
    try {
      expect(getOidcConfig().scopes).toBe('openid profile email');
    } finally {
      if (prev === undefined) delete process.env.OIDC_SCOPES;
      else process.env.OIDC_SCOPES = prev;
    }
  });
});
