import { NextResponse } from 'next/server';
import { z } from 'zod';
import { handleAicRouteError } from '@/lib/aic/errors';
import { discoverOidcMetadata } from '@/lib/auth/oidc';
import { HttpRequestError, requireRole } from '@/lib/auth/rbac';

export const dynamic = 'force-dynamic';

const testDiscoveryBodySchema = z.object({
  issuerUrl: z.string().trim().min(1, 'Issuer URL is required').max(512),
});

export async function POST(request: Request) {
  try {
    await requireRole(['iam_engineer']);
    const body = await request.json();
    const { issuerUrl } = testDiscoveryBodySchema.parse(body);

    try {
      const metadata = await discoverOidcMetadata(issuerUrl, true);
      return NextResponse.json(
        {
          ok: true,
          metadata: {
            issuer: metadata.issuer,
            authorizationEndpoint: metadata.authorization_endpoint,
            tokenEndpoint: metadata.token_endpoint,
            jwksUri: metadata.jwks_uri,
            ...(metadata.userinfo_endpoint ? { userinfoEndpoint: metadata.userinfo_endpoint } : {}),
            ...(metadata.scopes_supported ? { scopesSupported: metadata.scopes_supported } : {}),
            ...(metadata.claims_supported ? { claimsSupported: metadata.claims_supported } : {}),
            ...(metadata.token_endpoint_auth_methods_supported
              ? { tokenEndpointAuthMethodsSupported: metadata.token_endpoint_auth_methods_supported }
              : {}),
          },
        },
        { status: 200 },
      );
    } catch (err) {
      if (err instanceof HttpRequestError) {
        throw err;
      }
      throw new HttpRequestError(
        502,
        err instanceof Error ? err.message : 'Unable to discover OIDC endpoints.',
        'OIDC_DISCOVERY_FAILED',
      );
    }
  } catch (err) {
    return handleAicRouteError(err);
  }
}
