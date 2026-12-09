import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { recordAuditLog } from '@/lib/audit';
import {
  discoverOidcMetadata,
  exchangeAndVerifyOidcCallback,
  getEffectiveOidcConfig,
  OIDC_TX_COOKIE_NAME,
  resolveAppOrigin,
  resolveOidcUserRole,
  upsertOidcUser,
  verifyOidcTransaction,
} from '@/lib/auth/oidc';
import {
  attachSessionCookie,
  createSession,
  isSecureCookieEnabled,
} from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

function redirectWithSsoError(origin: string, message: string, request: Request): NextResponse {
  const dest = new URL('/login', origin);
  dest.searchParams.set('sso_error', message);
  const res = NextResponse.redirect(dest);
  res.cookies.set(OIDC_TX_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
    secure: isSecureCookieEnabled(request),
  });
  return res;
}

export async function GET(request: Request) {
  const origin = resolveAppOrigin(request);
  const config = await getEffectiveOidcConfig();
  if (!config.enabled) {
    return redirectWithSsoError(origin, 'OIDC SSO is not configured on this server.', request);
  }

  const reqUrl = new URL(request.url);
  const providerError = reqUrl.searchParams.get('error_description') ?? reqUrl.searchParams.get('error');
  if (providerError) {
    return redirectWithSsoError(origin, `Identity provider error: ${providerError}`, request);
  }

  const code = reqUrl.searchParams.get('code')?.trim();
  const returnedState = reqUrl.searchParams.get('state')?.trim();
  if (!code || !returnedState) {
    return redirectWithSsoError(origin, 'Missing OIDC authorization code or state.', request);
  }

  const cookieStore = await cookies();
  const txCookie = cookieStore.get(OIDC_TX_COOKIE_NAME)?.value ?? '';
  const tx = verifyOidcTransaction(txCookie);
  if (!tx || tx.state !== returnedState) {
    return redirectWithSsoError(origin, 'OIDC login session expired or failed state verification.', request);
  }

  try {
    const metadata = await discoverOidcMetadata(config.issuerUrl);
    const identity = await exchangeAndVerifyOidcCallback({
      config,
      metadata,
      code,
      redirectUri: tx.redirectUri,
      codeVerifier: tx.codeVerifier,
      expectedNonce: tx.nonce,
    });

    const role = resolveOidcUserRole(identity.groups, config);
    if (!role) {
      return redirectWithSsoError(
        origin,
        'Your SSO account is not a member of an authorized JourneyTrace role group.',
        request,
      );
    }

    const user = await upsertOidcUser({
      email: identity.email,
      name: identity.name,
      role,
    });

    const session = await createSession(user.id);
    await recordAuditLog({
      actor: user,
      action: 'auth.oidc_login',
      targetIdentifier: user.email,
    });

    const response = NextResponse.redirect(new URL('/', origin));
    attachSessionCookie(response, session.token, request);
    response.cookies.set(OIDC_TX_COOKIE_NAME, '', {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
      secure: isSecureCookieEnabled(request),
    });
    return response;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'OIDC sign-in failed.';
    return redirectWithSsoError(origin, message, request);
  }
}
