import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { recordAuditLog } from '@/lib/audit';
import {
  discoverOidcMetadata,
  exchangeAndInspectOidcCallback,
  getEffectiveOidcConfig,
  OIDC_TX_COOKIE_NAME,
  resolveAppOrigin,
  resolveOidcUserRole,
  upsertOidcUser,
  verifyOidcTransaction,
  type OidcDiscoveryMetadata,
} from '@/lib/auth/oidc';
import {
  createDiagnosticReportId,
  diagnoseOidcError,
  OidcFlowError,
  saveLastOidcLoginError,
  saveOidcTestReport,
  type OidcDiagnosticReport,
  type OidcDiagnosticStep,
  type OidcErrorDiagnosis,
} from '@/lib/auth/oidc-diagnostics';
import {
  attachSessionCookie,
  createSession,
  getCurrentSessionUser,
  isSecureCookieEnabled,
} from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

function truncateParam(value: string, max = 300): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function clearTxCookie(res: NextResponse, request: Request) {
  res.cookies.set(OIDC_TX_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
    secure: isSecureCookieEnabled(request),
  });
}

function redirectWithSsoError(
  origin: string,
  message: string,
  request: Request,
  hint?: string | null,
): NextResponse {
  const dest = new URL('/login', origin);
  dest.searchParams.set('sso_error', truncateParam(message));
  if (hint?.trim()) {
    dest.searchParams.set('sso_hint', truncateParam(hint.trim()));
  }
  const res = NextResponse.redirect(dest);
  clearTxCookie(res, request);
  return res;
}

export async function GET(request: Request) {
  const origin = resolveAppOrigin(request);
  const reqUrl = new URL(request.url);
  const config = await getEffectiveOidcConfig();
  const fallbackRedirectUri = `${origin}/api/auth/oidc/callback`;

  const cookieStore = await cookies();
  const txCookie = cookieStore.get(OIDC_TX_COOKIE_NAME)?.value ?? '';
  const tx = verifyOidcTransaction(txCookie);
  const isTestMode = tx?.mode === 'test';
  const effectiveRedirectUri = tx?.redirectUri || fallbackRedirectUri;

  const finishTestRedirect = async (
    actor: NonNullable<Awaited<ReturnType<typeof getCurrentSessionUser>>>,
    report: OidcDiagnosticReport,
  ) => {
    saveOidcTestReport(actor.id, report);
    await recordAuditLog({
      actor,
      action: 'sso.test',
      targetIdentifier: report.identity?.email || config.issuerUrl || 'oidc',
    });
    const dest = new URL('/settings/sso', origin);
    dest.searchParams.set('oidc_test', report.id);
    const res = NextResponse.redirect(dest);
    clearTxCookie(res, request);
    return res;
  };

  const recordLoginFailure = (params: {
    diagnosis: OidcErrorDiagnosis;
    steps: OidcDiagnosticStep[];
    metadata?: OidcDiscoveryMetadata | null;
    grantedScopes?: string | null;
  }) => {
    saveLastOidcLoginError({
      id: createDiagnosticReportId(),
      mode: 'login_error',
      capturedAt: new Date().toISOString(),
      ok: false,
      issuerUrl: config.issuerUrl,
      clientId: config.clientId,
      requestedScopes: config.scopes,
      grantedScopes: params.grantedScopes ?? null,
      redirectUri: effectiveRedirectUri,
      tokenEndpointAuthMethodUsed: 'client_secret_post',
      tokenEndpointAuthMethodsSupported:
        params.metadata?.token_endpoint_auth_methods_supported ?? null,
      steps: params.steps,
      // Keep error reports saved for /settings/sso free of end-user PII or decoded claims
      identity: null,
      idTokenHeader: null,
      idTokenClaims: null,
      userInfoClaims: null,
      roleMapping: null,
      diagnosis: params.diagnosis,
    });
  };

  if (isTestMode) {
    const sessionUser = await getCurrentSessionUser();
    if (!sessionUser || sessionUser.role !== 'iam_engineer' || sessionUser.id !== tx?.actorId) {
      return redirectWithSsoError(
        origin,
        'OIDC test session verification failed.',
        request,
        'Stay signed in as the same IAM Engineer who initiated the SSO test.',
      );
    }

    const providerErr = reqUrl.searchParams.get('error')?.trim();
    const providerDesc = reqUrl.searchParams.get('error_description')?.trim();
    if (providerErr || providerDesc) {
      const diagnosis = diagnoseOidcError({
        stage: 'authorize_callback',
        error: providerErr,
        errorDescription: providerDesc,
        redirectUri: effectiveRedirectUri,
        scopes: config.scopes,
        groupsClaim: config.groupsClaim,
      });
      return finishTestRedirect(sessionUser, {
        id: createDiagnosticReportId(),
        mode: 'test',
        capturedAt: new Date().toISOString(),
        ok: false,
        issuerUrl: config.issuerUrl,
        clientId: config.clientId,
        requestedScopes: config.scopes,
        grantedScopes: null,
        redirectUri: effectiveRedirectUri,
        tokenEndpointAuthMethodUsed: 'client_secret_post',
        tokenEndpointAuthMethodsSupported: null,
        steps: [
          {
            stage: 'authorize_callback',
            label: 'Authorization Callback',
            status: 'fail',
            detail: `IdP returned error: ${diagnosis.rawError}`,
          },
        ],
        identity: null,
        idTokenHeader: null,
        idTokenClaims: null,
        userInfoClaims: null,
        roleMapping: null,
        diagnosis,
      });
    }

    const code = reqUrl.searchParams.get('code')?.trim();
    const returnedState = reqUrl.searchParams.get('state')?.trim();
    if (!code || !returnedState || !tx || tx.state !== returnedState) {
      const diagnosis = diagnoseOidcError({
        stage: 'state_verify',
        error:
          !code || !returnedState
            ? 'Missing OIDC authorization code or state.'
            : 'OIDC login session expired or failed state verification.',
        redirectUri: effectiveRedirectUri,
      });
      return finishTestRedirect(sessionUser, {
        id: createDiagnosticReportId(),
        mode: 'test',
        capturedAt: new Date().toISOString(),
        ok: false,
        issuerUrl: config.issuerUrl,
        clientId: config.clientId,
        requestedScopes: config.scopes,
        grantedScopes: null,
        redirectUri: effectiveRedirectUri,
        tokenEndpointAuthMethodUsed: 'client_secret_post',
        tokenEndpointAuthMethodsSupported: null,
        steps: [
          {
            stage: 'state_verify',
            label: 'Callback & State Verification',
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
      });
    }

    const hasTestCreds = Boolean(config.issuerUrl && config.clientId && config.clientSecret);
    if (!hasTestCreds) {
      const diagnosis = diagnoseOidcError({
        stage: 'discovery',
        error: 'OIDC SSO configuration is incomplete.',
      });
      return finishTestRedirect(sessionUser, {
        id: createDiagnosticReportId(),
        mode: 'test',
        capturedAt: new Date().toISOString(),
        ok: false,
        issuerUrl: config.issuerUrl,
        clientId: config.clientId,
        requestedScopes: config.scopes,
        grantedScopes: null,
        redirectUri: effectiveRedirectUri,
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
      });
    }

    const steps: OidcDiagnosticStep[] = [
      {
        stage: 'authorize_callback',
        label: 'Authorization Callback & PKCE State',
        status: 'pass',
        detail: 'Received authorization code and verified state cookie.',
      },
    ];

    let metadata: OidcDiscoveryMetadata;
    const discoveryStart = Date.now();
    try {
      metadata = await discoverOidcMetadata(config.issuerUrl, true);
      steps.push({
        stage: 'discovery',
        label: 'OIDC Discovery (.well-known)',
        status: 'pass',
        durationMs: Date.now() - discoveryStart,
        detail: `Resolved endpoints for issuer ${metadata.issuer}.`,
      });
    } catch (err) {
      const diagnosis = diagnoseOidcError({
        stage: 'discovery',
        error: err instanceof Error ? err.message : 'Unable to discover OIDC metadata',
        redirectUri: effectiveRedirectUri,
        scopes: config.scopes,
      });
      steps.push({
        stage: 'discovery',
        label: 'OIDC Discovery (.well-known)',
        status: 'fail',
        durationMs: Date.now() - discoveryStart,
        detail: diagnosis.rawError,
      });
      return finishTestRedirect(sessionUser, {
        id: createDiagnosticReportId(),
        mode: 'test',
        capturedAt: new Date().toISOString(),
        ok: false,
        issuerUrl: config.issuerUrl,
        clientId: config.clientId,
        requestedScopes: config.scopes,
        grantedScopes: null,
        redirectUri: effectiveRedirectUri,
        tokenEndpointAuthMethodUsed: 'client_secret_post',
        tokenEndpointAuthMethodsSupported: null,
        steps,
        identity: null,
        idTokenHeader: null,
        idTokenClaims: null,
        userInfoClaims: null,
        roleMapping: null,
        diagnosis,
      });
    }

    try {
      const inspected = await exchangeAndInspectOidcCallback({
        config,
        metadata,
        code,
        redirectUri: tx.redirectUri,
        codeVerifier: tx.codeVerifier,
        expectedNonce: tx.nonce,
        alwaysFetchUserInfo: true,
      });

      return finishTestRedirect(sessionUser, {
        id: createDiagnosticReportId(),
        mode: 'test',
        capturedAt: new Date().toISOString(),
        ok: inspected.ok,
        issuerUrl: config.issuerUrl,
        clientId: config.clientId,
        requestedScopes: config.scopes,
        grantedScopes: inspected.grantedScopes,
        redirectUri: tx.redirectUri,
        tokenEndpointAuthMethodUsed: 'client_secret_post',
        tokenEndpointAuthMethodsSupported:
          metadata.token_endpoint_auth_methods_supported ?? null,
        steps: [...steps, ...inspected.steps],
        identity: inspected.identity,
        idTokenHeader: inspected.idTokenHeader,
        idTokenClaims: inspected.idTokenClaims,
        userInfoClaims: inspected.userInfoClaims,
        roleMapping: inspected.roleMapping,
        diagnosis: inspected.diagnosis,
      });
    } catch (err) {
      const diagnosis =
        err instanceof OidcFlowError
          ? err.diagnosis
          : diagnoseOidcError({
              stage: 'token_exchange',
              error: err instanceof Error ? err.message : 'OIDC test failed unexpectedly.',
              redirectUri: tx.redirectUri,
              scopes: config.scopes,
              groupsClaim: config.groupsClaim,
              tokenEndpointAuthMethodsSupported: metadata.token_endpoint_auth_methods_supported,
            });
      return finishTestRedirect(sessionUser, {
        id: createDiagnosticReportId(),
        mode: 'test',
        capturedAt: new Date().toISOString(),
        ok: false,
        issuerUrl: config.issuerUrl,
        clientId: config.clientId,
        requestedScopes: config.scopes,
        grantedScopes: null,
        redirectUri: tx.redirectUri,
        tokenEndpointAuthMethodUsed: 'client_secret_post',
        tokenEndpointAuthMethodsSupported:
          metadata.token_endpoint_auth_methods_supported ?? null,
        steps: [
          ...steps,
          {
            stage: 'token_exchange',
            label: 'Token Exchange & Verification',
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
      });
    }
  }

  // Normal interactive SSO login flow
  if (!config.enabled) {
    return redirectWithSsoError(origin, 'OIDC SSO is not configured on this server.', request);
  }

  const providerErr = reqUrl.searchParams.get('error')?.trim();
  const providerDesc = reqUrl.searchParams.get('error_description')?.trim();
  if (providerErr || providerDesc) {
    const diagnosis = diagnoseOidcError({
      stage: 'authorize_callback',
      error: providerErr,
      errorDescription: providerDesc,
      redirectUri: effectiveRedirectUri,
      scopes: config.scopes,
      groupsClaim: config.groupsClaim,
    });
    recordLoginFailure({
      diagnosis,
      steps: [
        {
          stage: 'authorize_callback',
          label: 'Authorization Callback',
          status: 'fail',
          detail: diagnosis.rawError,
        },
      ],
    });
    return redirectWithSsoError(
      origin,
      `Identity provider error: ${providerDesc ?? providerErr}`,
      request,
      diagnosis.hint,
    );
  }

  const code = reqUrl.searchParams.get('code')?.trim();
  const returnedState = reqUrl.searchParams.get('state')?.trim();
  if (!code || !returnedState) {
    const diagnosis = diagnoseOidcError({
      stage: 'state_verify',
      error: 'Missing OIDC authorization code or state.',
      redirectUri: effectiveRedirectUri,
    });
    recordLoginFailure({
      diagnosis,
      steps: [
        {
          stage: 'state_verify',
          label: 'Callback & State Verification',
          status: 'fail',
          detail: diagnosis.rawError,
        },
      ],
    });
    return redirectWithSsoError(
      origin,
      'Missing OIDC authorization code or state.',
      request,
      diagnosis.hint,
    );
  }

  if (!tx || tx.state !== returnedState) {
    const diagnosis = diagnoseOidcError({
      stage: 'state_verify',
      error: 'OIDC login session expired or failed state verification.',
      redirectUri: effectiveRedirectUri,
    });
    recordLoginFailure({
      diagnosis,
      steps: [
        {
          stage: 'state_verify',
          label: 'Callback & State Verification',
          status: 'fail',
          detail: diagnosis.rawError,
        },
      ],
    });
    return redirectWithSsoError(
      origin,
      'OIDC login session expired or failed state verification.',
      request,
      diagnosis.hint,
    );
  }

  let metadata: OidcDiscoveryMetadata | null = null;
  try {
    metadata = await discoverOidcMetadata(config.issuerUrl);
    const inspected = await exchangeAndInspectOidcCallback({
      config,
      metadata,
      code,
      redirectUri: tx.redirectUri,
      codeVerifier: tx.codeVerifier,
      expectedNonce: tx.nonce,
      alwaysFetchUserInfo: false,
    });

    if (!inspected.ok || !inspected.identity) {
      const diagnosis =
        inspected.diagnosis ??
        diagnoseOidcError({
          stage: 'token_exchange',
          error: 'OIDC sign-in failed.',
          redirectUri: tx.redirectUri,
          scopes: config.scopes,
          groupsClaim: config.groupsClaim,
          tokenEndpointAuthMethodsSupported: metadata.token_endpoint_auth_methods_supported,
        });
      recordLoginFailure({
        diagnosis,
        steps: inspected.steps,
        metadata,
        grantedScopes: inspected.grantedScopes,
      });
      const userFacingError =
        diagnosis.code === 'role_denied'
          ? 'Your SSO account is not a member of an authorized JourneyTrace role group.'
          : diagnosis.rawError;
      return redirectWithSsoError(origin, userFacingError, request, diagnosis.hint);
    }

    const role = resolveOidcUserRole(inspected.groups, config);
    if (!role) {
      const diagnosis = diagnoseOidcError({
        stage: 'role_mapping',
        error: 'Your SSO account is not a member of an authorized JourneyTrace role group.',
        groupsClaim: config.groupsClaim,
      });
      recordLoginFailure({
        diagnosis,
        steps: inspected.steps,
        metadata,
        grantedScopes: inspected.grantedScopes,
      });
      return redirectWithSsoError(
        origin,
        'Your SSO account is not a member of an authorized JourneyTrace role group.',
        request,
        diagnosis.hint,
      );
    }

    const user = await upsertOidcUser({
      email: inspected.identity.email,
      name: inspected.identity.name,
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
    clearTxCookie(response, request);
    return response;
  } catch (err) {
    const diagnosis =
      err instanceof OidcFlowError
        ? err.diagnosis
        : diagnoseOidcError({
            stage: metadata ? 'token_exchange' : 'discovery',
            error: err instanceof Error ? err.message : 'OIDC sign-in failed.',
            redirectUri: tx.redirectUri,
            scopes: config.scopes,
            groupsClaim: config.groupsClaim,
            tokenEndpointAuthMethodsSupported: metadata?.token_endpoint_auth_methods_supported,
          });
    const steps =
      err instanceof OidcFlowError && err.steps.length > 0
        ? err.steps
        : [
            {
              stage: metadata ? ('token_exchange' as const) : ('discovery' as const),
              label: metadata ? 'Token Exchange' : 'OIDC Discovery (.well-known)',
              status: 'fail' as const,
              detail: diagnosis.rawError,
            },
          ];
    recordLoginFailure({ diagnosis, steps, metadata });
    return redirectWithSsoError(origin, diagnosis.rawError, request, diagnosis.hint);
  }
}
