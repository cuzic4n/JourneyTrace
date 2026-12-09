import { afterEach, describe, expect, it } from 'vitest';
import {
  analyzeOidcRoleMapping,
  clearLastOidcLoginError,
  createDiagnosticReportId,
  deleteOidcTestReport,
  diagnoseOidcError,
  getLastOidcLoginError,
  getOidcTestReport,
  sanitizeClaimsForInspector,
  saveLastOidcLoginError,
  saveOidcTestReport,
  type OidcDiagnosticReport,
} from '@/lib/auth/oidc-diagnostics';

describe('OIDC federation diagnostics & error catcher', () => {
  afterEach(() => {
    clearLastOidcLoginError();
  });

  it('diagnoses "Invalid authentication method for accessing this endpoint." as token_auth_method_mismatch with client_secret_post hint', () => {
    const diag = diagnoseOidcError({
      stage: 'token_exchange',
      error: 'invalid_client',
      errorDescription: 'Invalid authentication method for accessing this endpoint.',
      httpStatus: 400,
      tokenEndpointAuthMethodsSupported: ['client_secret_basic', 'client_secret_post'],
    });

    expect(diag.code).toBe('token_auth_method_mismatch');
    expect(diag.hint).toContain('client_secret_post');
    expect(diag.hint).toContain('Basic');
    expect(diag.rawError).toContain('Invalid authentication method for accessing this endpoint.');
    expect(diag.checklist.some((item) => item.includes('client_secret_post'))).toBe(true);
  });

  it('classifies invalid_scope, redirect_uri_mismatch, invalid_client, invalid_grant, missing_email_claim, role_denied, and state_or_cookie_expired', () => {
    expect(
      diagnoseOidcError({
        stage: 'authorize_callback',
        error: 'invalid_scope',
        errorDescription: 'Unknown scope groups',
        scopes: 'openid profile email groups',
      }).code,
    ).toBe('invalid_scope');

    expect(
      diagnoseOidcError({
        stage: 'authorize_callback',
        error: 'redirect_uri_mismatch',
        redirectUri: 'https://jt.example.com/api/auth/oidc/callback',
      }).code,
    ).toBe('redirect_uri_mismatch');

    expect(
      diagnoseOidcError({
        stage: 'token_exchange',
        error: 'invalid_client',
        errorDescription: 'Client authentication failed',
      }).code,
    ).toBe('invalid_client');

    expect(
      diagnoseOidcError({
        stage: 'token_exchange',
        error: 'invalid_grant',
        errorDescription: 'Invalid code_verifier',
      }).code,
    ).toBe('invalid_grant_or_pkce');

    expect(
      diagnoseOidcError({
        stage: 'id_token_verify',
        error: 'OIDC ID token did not include an email claim',
      }).code,
    ).toBe('missing_email_claim');

    expect(
      diagnoseOidcError({
        stage: 'role_mapping',
        error: 'Your SSO account is not a member of an authorized JourneyTrace role group.',
        groupsClaim: 'groups',
      }).code,
    ).toBe('role_denied');

    expect(
      diagnoseOidcError({
        stage: 'state_verify',
        error: 'OIDC login session expired or failed state verification.',
      }).code,
    ).toBe('state_or_cookie_expired');
  });

  it('warns clearly when groups claim is absent and login falls back silently, while detecting candidate claims', () => {
    const analysis = analyzeOidcRoleMapping({
      idTokenClaims: {
        sub: 'user-123',
        email: 'engineer@example.com',
        roles: ['IAM-Admins', 'Identity-Ops'],
      },
      userInfoClaims: {
        sub: 'user-123',
        memberOf: ['Helpdesk'],
      },
      config: {
        groupsClaim: 'groups',
        engineerGroups: ['IAM-Admins'],
        supportGroups: ['Helpdesk'],
        defaultRole: 'tier2_support',
      },
    });

    expect(analysis.groupsClaimFoundIn).toBe('none');
    expect(analysis.effectiveGroups).toEqual([]);
    expect(analysis.matchedRule).toBe('fallback_role');
    expect(analysis.resolvedRole).toBe('tier2_support');
    expect(analysis.usedFallback).toBe(true);
    expect(analysis.warning).toContain('No "groups" claim was present');
    expect(analysis.warning).toContain('Fallback Role (tier2_support)');
    expect(analysis.candidateGroupClaims).toEqual([
      { claimName: 'roles', source: 'id_token', values: ['IAM-Admins', 'Identity-Ops'] },
      { claimName: 'memberOf', source: 'userinfo', values: ['Helpdesk'] },
    ]);
  });

  it('detects empty groups claim array vs UserInfo-only groups vs matched engineer group', () => {
    const emptyClaim = analyzeOidcRoleMapping({
      idTokenClaims: { sub: 'u1', email: 'u1@example.com', groups: [] },
      userInfoClaims: null,
      config: {
        groupsClaim: 'groups',
        engineerGroups: ['Admins'],
        supportGroups: [],
        defaultRole: 'tier2_support',
      },
    });
    expect(emptyClaim.groupsClaimFoundIn).toBe('id_token');
    expect(emptyClaim.usedFallback).toBe(true);
    expect(emptyClaim.warning).toContain('contained 0 group values');

    const matchedFromUserInfo = analyzeOidcRoleMapping({
      idTokenClaims: { sub: 'u2', email: 'u2@example.com' },
      userInfoClaims: { sub: 'u2', groups: ['iam-admins'] },
      config: {
        groupsClaim: 'groups',
        engineerGroups: ['IAM-Admins'],
        supportGroups: [],
        defaultRole: 'deny',
      },
    });
    expect(matchedFromUserInfo.groupsClaimFoundIn).toBe('userinfo');
    expect(matchedFromUserInfo.matchedRule).toBe('engineer_group');
    expect(matchedFromUserInfo.resolvedRole).toBe('iam_engineer');
    expect(matchedFromUserInfo.usedFallback).toBe(false);
    expect(matchedFromUserInfo.warning).toBeNull();
  });

  it('sanitizes secret/token keys from claims and enforces actor isolation on ephemeral test reports', () => {
    const sanitized = sanitizeClaimsForInspector({
      sub: 'user-1',
      email: 'alice@example.com',
      access_token: 'raw-secret-token',
      refresh_token: 'raw-refresh',
      id_token: 'raw-jwt',
      client_secret: 'super-secret',
      longText: 'a'.repeat(600),
    });

    expect(sanitized).not.toHaveProperty('access_token');
    expect(sanitized).not.toHaveProperty('refresh_token');
    expect(sanitized).not.toHaveProperty('id_token');
    expect(sanitized).not.toHaveProperty('client_secret');
    expect(sanitized?.email).toBe('alice@example.com');
    expect(String(sanitized?.longText)).toContain('(truncated)');

    const report: OidcDiagnosticReport = {
      id: createDiagnosticReportId(),
      mode: 'test',
      capturedAt: new Date().toISOString(),
      ok: true,
      issuerUrl: 'https://sso.example.com',
      clientId: 'client-1',
      requestedScopes: 'openid profile email',
      grantedScopes: 'openid profile email',
      redirectUri: 'https://jt.example.com/api/auth/oidc/callback',
      tokenEndpointAuthMethodUsed: 'client_secret_post',
      tokenEndpointAuthMethodsSupported: ['client_secret_post'],
      steps: [],
      identity: { email: 'alice@example.com', name: 'Alice', sub: 'user-1' },
      idTokenHeader: { alg: 'RS256', kid: 'k1' },
      idTokenClaims: sanitized,
      userInfoClaims: null,
      roleMapping: null,
      diagnosis: null,
    };

    saveOidcTestReport('actor-1', report);
    expect(getOidcTestReport(report.id, 'actor-1')?.id).toBe(report.id);
    expect(getOidcTestReport(report.id, 'actor-2')).toBeNull();

    deleteOidcTestReport(report.id, 'actor-1');
    expect(getOidcTestReport(report.id, 'actor-1')).toBeNull();

    saveLastOidcLoginError({ ...report, mode: 'login_error', ok: false });
    expect(getLastOidcLoginError()?.mode).toBe('login_error');
    clearLastOidcLoginError();
    expect(getLastOidcLoginError()).toBeNull();
  });
});
