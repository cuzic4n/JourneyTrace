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
import { isSecureCookieEnabled } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const origin = resolveAppOrigin(request);
  const config = await getEffectiveOidcConfig();
  if (!config.enabled) {
    return NextResponse.redirect(
      new URL('/login?sso_error=OIDC+SSO+is+not+configured+on+this+server.', origin),
    );
  }

  try {
    const metadata = await discoverOidcMetadata(config.issuerUrl);
    const state = crypto.randomBytes(24).toString('base64url');
    const nonce = crypto.randomBytes(24).toString('base64url');
    const { codeVerifier, codeChallenge } = generatePkcePair();
    const redirectUri = `${origin}/api/auth/oidc/callback`;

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
    const dest = new URL('/login', origin);
    dest.searchParams.set('sso_error', message);
    return NextResponse.redirect(dest);
  }
}
