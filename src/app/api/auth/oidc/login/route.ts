import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  buildOidcAuthorizationUrl,
  discoverOidcMetadata,
  generatePkcePair,
  getEffectiveOidcConfig,
  OIDC_TX_COOKIE_NAME,
  OIDC_TX_TTL_SECONDS,
  resolveAppOrigin,
  signOidcTransaction,
} from '@/lib/auth/oidc';
import {
  createDiagnosticReportId,
  diagnoseOidcError,
  saveLastOidcLoginError,
  saveOidcTestReport,
  type OidcDiagnosticReport,
} from '@/lib/auth/oidc-diagnostics';
import { getCurrentSessionUser, isSecureCookieEnabled } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

function truncateParam(value: string, max = 300): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

export async function GET(request: Request) {
  const origin = resolveAppOrigin(request);
  const reqUrl = new URL(request.url);
  const isTestMode = reqUrl.searchParams.get('mode') === 'test';
  const redirectUri = `${origin}/api/auth/oidc/callback`;

  let actorId: string | undefined;
  if (isTestMode) {
    const sessionUser = await getCurrentSessionUser();
    if (!sessionUser) {
      const dest = new URL('/login', origin);
      dest.searchParams.set('sso_error', 'Sign in as an IAM Engineer before running an SSO test.');
      return NextResponse.redirect(dest);
    }
    if (sessionUser.role !== 'iam_engineer') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    actorId = sessionUser.id;
  }

  const config = await getEffectiveOidcConfig();
  const hasRequiredCredentials = Boolean(config.issuerUrl && config.clientId && config.clientSecret);

  if (isTestMode && !hasRequiredCredentials && actorId) {
    const diagnosis = diagnoseOidcError({
      stage: 'discovery',
      error: 'Issuer URL, Client ID, and Client Secret must be saved before running an SSO test.',
    });
    const report: OidcDiagnosticReport = {
      id: createDiagnosticReportId(),
      mode: 'test',
      capturedAt: new Date().toISOString(),
      ok: false,
      issuerUrl: config.issuerUrl,
      clientId: config.clientId,
      requestedScopes: config.scopes,
      grantedScopes: null,
      redirectUri,
      tokenEndpointAuthMethodUsed: 'client_secret_post',
      tokenEndpointAuthMethodsSupported: null,
      steps: [
        {
          stage: 'discovery',
          label: 'Configuration Check',
          status: 'fail',
          detail: diagnosis.rawError,
        },
      ],
      identity: null,
      idTokenHeader: null,
      idTokenClaims: null,
      userInfoClaims: null,
      roleMapping: null,
      diagnosis,
    };
    saveOidcTestReport(actorId, report);
    const dest = new URL('/settings/sso', origin);
    dest.searchParams.set('oidc_test', report.id);
    return NextResponse.redirect(dest);
  }

  if (!isTestMode && !config.enabled) {
    return NextResponse.redirect(
      new URL('/login?sso_error=OIDC+SSO+is+not+configured+on+this+server.', origin),
    );
  }

  try {
    const metadata = await discoverOidcMetadata(config.issuerUrl, isTestMode);
    const state = crypto.randomBytes(24).toString('base64url');
    const nonce = crypto.randomBytes(24).toString('base64url');
    const { codeVerifier, codeChallenge } = generatePkcePair();

    const authUrl = buildOidcAuthorizationUrl({
      authorizationEndpoint: metadata.authorization_endpoint,
      clientId: config.clientId,
      redirectUri,
      scopes: config.scopes,
      state,
      nonce,
      codeChallenge,
    });

    const signedTx = signOidcTransaction({
      state,
      nonce,
      codeVerifier,
      redirectUri,
      expiresAtMs: Date.now() + OIDC_TX_TTL_SECONDS * 1000,
      mode: isTestMode ? 'test' : 'login',
      ...(actorId ? { actorId } : {}),
    });

    const response = NextResponse.redirect(authUrl);
    response.cookies.set(OIDC_TX_COOKIE_NAME, signedTx, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: OIDC_TX_TTL_SECONDS,
      secure: isSecureCookieEnabled(request),
    });
    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to initiate OIDC login';
    const diagnosis = diagnoseOidcError({
      stage: 'discovery',
      error: message,
      redirectUri,
      scopes: config.scopes,
      groupsClaim: config.groupsClaim,
    });
    const report: OidcDiagnosticReport = {
      id: createDiagnosticReportId(),
      mode: isTestMode ? 'test' : 'login_error',
      capturedAt: new Date().toISOString(),
      ok: false,
      issuerUrl: config.issuerUrl,
      clientId: config.clientId,
      requestedScopes: config.scopes,
      grantedScopes: null,
      redirectUri,
      tokenEndpointAuthMethodUsed: 'client_secret_post',
      tokenEndpointAuthMethodsSupported: null,
      steps: [
        {
          stage: 'discovery',
          label: 'OIDC Discovery (.well-known)',
          status: 'fail',
          detail: diagnosis.rawError,
        },
      ],
      identity: null,
      idTokenHeader: null,
      idTokenClaims: null,
      userInfoClaims: null,
      roleMapping: null,
      diagnosis,
    };

    if (isTestMode && actorId) {
      saveOidcTestReport(actorId, report);
      const dest = new URL('/settings/sso', origin);
      dest.searchParams.set('oidc_test', report.id);
      return NextResponse.redirect(dest);
    }

    saveLastOidcLoginError(report);
    const dest = new URL('/login', origin);
    dest.searchParams.set('sso_error', truncateParam(message));
    dest.searchParams.set('sso_hint', truncateParam(diagnosis.hint));
    return NextResponse.redirect(dest);
  }
}
