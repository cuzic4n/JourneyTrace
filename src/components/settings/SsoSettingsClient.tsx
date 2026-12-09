'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { UserRole } from '@/db/schema';
import type { SafeOidcSettingsView } from '@/lib/auth/oidc';
import type { OidcDiagnosticReport } from '@/lib/auth/oidc-diagnostics';
import { OidcDiagnosticsPanel } from './OidcDiagnosticsPanel';

interface SsoSettingsClientProps {
  initialSettings: SafeOidcSettingsView;
  callbackUrl: string;
  configuredAppBaseUrl: string | null;
  initialTestReport?: OidcDiagnosticReport | null;
  initialLastLoginError?: OidcDiagnosticReport | null;
}

interface DiscoveredEndpoints {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  userinfoEndpoint?: string;
  scopesSupported?: string[];
  claimsSupported?: string[];
  tokenEndpointAuthMethodsSupported?: string[];
}

function suggestProviderLabel(issuer: string): string {
  try {
    const host = new URL(issuer).hostname.toLowerCase();
    if (host.includes('forgeblocks.com') || issuer.includes('/am/oauth2')) {
      return 'PingOne AIC SSO';
    }
    if (host.includes('okta.com') || host.includes('oktapreview.com')) {
      return 'Okta SSO';
    }
    if (host.includes('login.microsoftonline.com')) {
      return 'Microsoft Entra SSO';
    }
    if (host.includes('accounts.google.com')) {
      return 'Google Workspace SSO';
    }
    return `${host} SSO`;
  } catch {
    return 'Single Sign-On (OIDC)';
  }
}

function parseCommaList(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function SsoSettingsClient({
  initialSettings,
  callbackUrl,
  configuredAppBaseUrl,
  initialTestReport = null,
  initialLastLoginError = null,
}: SsoSettingsClientProps) {
  const router = useRouter();
  const [settings, setSettings] = useState<SafeOidcSettingsView>(initialSettings);

  const [enabled, setEnabled] = useState(initialSettings.enabled);
  const [providerLabel, setProviderLabel] = useState(initialSettings.providerLabel);
  const [issuerUrl, setIssuerUrl] = useState(initialSettings.issuerUrl);
  const [clientId, setClientId] = useState(initialSettings.clientId);
  const [clientSecret, setClientSecret] = useState('');
  const [scopes, setScopes] = useState(initialSettings.scopes);
  const [groupsClaim, setGroupsClaim] = useState(initialSettings.groupsClaim);
  const [engineerGroupsText, setEngineerGroupsText] = useState(
    initialSettings.engineerGroups.join(', '),
  );
  const [supportGroupsText, setSupportGroupsText] = useState(
    initialSettings.supportGroups.join(', '),
  );
  const [defaultRole, setDefaultRole] = useState<UserRole | 'deny'>(initialSettings.defaultRole);

  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [testing, setTesting] = useState(false);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [discovered, setDiscovered] = useState<DiscoveredEndpoints | null>(null);
  const [testReport, setTestReport] = useState<OidcDiagnosticReport | null>(initialTestReport);
  const [lastLoginError, setLastLoginError] = useState<OidcDiagnosticReport | null>(
    initialLastLoginError,
  );
  const [dismissingDiag, setDismissingDiag] = useState(false);

  const activeDiagnostic = testReport ?? lastLoginError;
  const canRunTest = Boolean(settings.issuerUrl && settings.clientId && settings.hasClientSecret);
  const hasUnsavedChanges =
    Boolean(clientSecret.trim()) ||
    enabled !== settings.enabled ||
    providerLabel.trim() !== settings.providerLabel ||
    issuerUrl.trim().replace(/\/+$/, '') !== settings.issuerUrl.trim().replace(/\/+$/, '') ||
    clientId.trim() !== settings.clientId ||
    scopes.trim() !== settings.scopes ||
    groupsClaim.trim() !== settings.groupsClaim ||
    engineerGroupsText.trim() !== settings.engineerGroups.join(', ') ||
    supportGroupsText.trim() !== settings.supportGroups.join(', ') ||
    defaultRole !== settings.defaultRole;

  function syncFormFromView(next: SafeOidcSettingsView) {
    setSettings(next);
    setEnabled(next.enabled);
    setProviderLabel(next.providerLabel);
    setIssuerUrl(next.issuerUrl);
    setClientId(next.clientId);
    setClientSecret('');
    setScopes(next.scopes);
    setGroupsClaim(next.groupsClaim);
    setEngineerGroupsText(next.engineerGroups.join(', '));
    setSupportGroupsText(next.supportGroups.join(', '));
    setDefaultRole(next.defaultRole);
  }

  async function handleCopyCallback() {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    await navigator.clipboard.writeText(callbackUrl);
    setCopiedCallback(true);
    window.setTimeout(() => setCopiedCallback(false), 2000);
  }

  async function handleTestDiscovery(overrideUrl?: string) {
    const cleanIssuer = (overrideUrl ?? issuerUrl).trim();
    if (!cleanIssuer) {
      setErrorMessage('Enter an OIDC Discovery (.well-known) or Issuer URL first.');
      return;
    }
    setTesting(true);
    setErrorMessage(null);
    setSaveMessage(null);
    setDiscovered(null);

    try {
      const res = await fetch('/api/settings/oidc/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ issuerUrl: cleanIssuer }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        metadata?: DiscoveredEndpoints;
        error?: string;
      };
      if (!res.ok || !data.metadata) {
        setErrorMessage(data.error || `Discovery failed (HTTP ${res.status})`);
        return;
      }
      const meta = data.metadata;
      setDiscovered(meta);

      // Auto-populate fields cleanly from the discovered OIDC metadata
      const canonicalIssuer = meta.issuer.trim().replace(/\/+$/, '');
      if (canonicalIssuer) {
        setIssuerUrl(canonicalIssuer);
      }

      if (Array.isArray(meta.scopesSupported) && meta.scopesSupported.length > 0) {
        const supportedSet = new Set(meta.scopesSupported);
        const preferred = ['openid', 'profile', 'email'].filter((s) => supportedSet.has(s));
        if (preferred.length > 0) {
          setScopes(preferred.join(' '));
        }
      }

      if (Array.isArray(meta.claimsSupported) && meta.claimsSupported.length > 0) {
        const claimsSet = new Set(meta.claimsSupported);
        if (claimsSet.has('groups')) {
          setGroupsClaim('groups');
        } else if (claimsSet.has('roles')) {
          setGroupsClaim('roles');
        }
      }

      if (!providerLabel.trim() || providerLabel.trim() === 'Single Sign-On (OIDC)') {
        setProviderLabel(suggestProviderLabel(canonicalIssuer || cleanIssuer));
      }
    } catch {
      setErrorMessage('Network error while contacting the OIDC discovery endpoint.');
    } finally {
      setTesting(false);
    }
  }

  async function handleSave(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSaving(true);
    setSaveMessage(null);
    setErrorMessage(null);

    try {
      const res = await fetch('/api/settings/oidc', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          enabled,
          providerLabel: providerLabel.trim() || 'Single Sign-On (OIDC)',
          issuerUrl: issuerUrl.trim(),
          clientId: clientId.trim(),
          ...(clientSecret.trim() ? { clientSecret: clientSecret.trim() } : {}),
          scopes: scopes.trim() || 'openid profile email',
          groupsClaim: groupsClaim.trim() || 'groups',
          engineerGroups: parseCommaList(engineerGroupsText),
          supportGroups: parseCommaList(supportGroupsText),
          defaultRole,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        settings?: SafeOidcSettingsView;
        error?: string;
      };
      if (!res.ok || !data.settings) {
        setErrorMessage(data.error || `Unable to save OIDC settings (HTTP ${res.status})`);
        return;
      }
      syncFormFromView(data.settings);
      setSaveMessage(
        data.settings.enabled
          ? 'OIDC SSO settings saved & active. The SSO button is now live on /login.'
          : 'OIDC settings saved (currently disabled).',
      );
    } catch {
      setErrorMessage('Network error while saving OIDC settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleResetToEnv() {
    setResetting(true);
    setSaveMessage(null);
    setErrorMessage(null);
    setDiscovered(null);

    try {
      const res = await fetch('/api/settings/oidc', { method: 'DELETE' });
      const data = (await res.json().catch(() => ({}))) as {
        settings?: SafeOidcSettingsView;
        error?: string;
      };
      if (!res.ok || !data.settings) {
        setErrorMessage(data.error || `Unable to revert OIDC settings (HTTP ${res.status})`);
        return;
      }
      syncFormFromView(data.settings);
      setSaveMessage(
        data.settings.source === 'env'
          ? 'Database override cleared — reverted to .env OIDC configuration.'
          : 'Database override cleared.',
      );
    } catch {
      setErrorMessage('Network error while reverting OIDC settings.');
    } finally {
      setResetting(false);
    }
  }

  async function handleDismissDiagnostic() {
    setDismissingDiag(true);
    try {
      const qs = testReport ? `?testId=${encodeURIComponent(testReport.id)}` : '';
      await fetch(`/api/settings/oidc/diagnostics${qs}`, { method: 'DELETE' });
      setTestReport(null);
      setLastLoginError(null);
      if (typeof window !== 'undefined' && window.location.search.includes('oidc_test=')) {
        router.replace('/settings/sso');
      }
    } finally {
      setDismissingDiag(false);
    }
  }

  const sourceBadge =
    settings.source === 'database' ? (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200">
        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Active Source: UI Override (Postgres)</span>
      </span>
    ) : settings.source === 'env' ? (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200">
        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Active Source: Environment Variables (.env)</span>
      </span>
    ) : (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Not Configured</span>
      </span>
    );

  return (
    <div className="space-y-6">
      {/* Configuration Source & Callback URI — Clean Two-Column Layout */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {sourceBadge}
              {settings.updatedAt ? (
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Updated {new Date(settings.updatedAt).toLocaleString()}
                </span>
              ) : null}
            </div>

            <ul className="space-y-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              <li>
                <strong className="font-semibold text-slate-800 dark:text-slate-200">
                  Automation (.env):
                </strong>{' '}
                Works out of the box via{' '}
                <code className="font-mono text-[11px]">OIDC_ISSUER_URL</code>,{' '}
                <code className="font-mono text-[11px]">OIDC_CLIENT_ID</code>, and{' '}
                <code className="font-mono text-[11px]">OIDC_CLIENT_SECRET</code>.
              </li>
              <li>
                <strong className="font-semibold text-slate-800 dark:text-slate-200">
                  Runtime UI override:
                </strong>{' '}
                Saving below encrypts the secret with AES-256-GCM and takes effect immediately
                without restarting containers.
              </li>
            </ul>
          </div>

          {settings.hasDatabaseOverride ? (
            <div className="border-t border-slate-100 pt-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => void handleResetToEnv()}
                disabled={resetting || saving}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {resetting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {settings.hasEnvConfig ? 'Revert to .env Config' : 'Clear UI Configuration'}
                </span>
              </button>
            </div>
          ) : null}
        </section>

        <section className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Redirect / Callback URI
              </h2>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Register this exact URL in your Identity Provider OAuth2 client.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                PKCE S256
              </span>
              <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                client_secret_post
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/70">
            <code className="min-w-0 flex-1 truncate font-mono text-xs text-slate-900 dark:text-slate-100">
              {callbackUrl}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyCallback()}
              className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {copiedCallback ? (
                <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedCallback ? 'Copied' : 'Copy URI'}</span>
            </button>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {configuredAppBaseUrl ? (
              <>
                Using configured <code className="font-mono">APP_BASE_URL</code>.
              </>
            ) : (
              <>
                Tip: Set <code className="font-mono">APP_BASE_URL</code> in{' '}
                <code className="font-mono">.env</code> behind reverse proxies or load balancers.
              </>
            )}
          </p>
        </section>
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200"
        >
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      {saveMessage ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-200"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{saveMessage}</span>
        </div>
      ) : null}

      {activeDiagnostic ? (
        <OidcDiagnosticsPanel
          report={activeDiagnostic}
          onDismiss={() => void handleDismissDiagnostic()}
          dismissing={dismissingDiag}
          onSelectGroupsClaim={(claimName) => {
            setGroupsClaim(claimName);
            setSaveMessage(
              `Updated Groups Claim Name to "${claimName}". Click "Save OIDC Settings" to apply.`,
            );
          }}
        />
      ) : null}

      {/* OIDC Form */}
      <form
        onSubmit={(e) => void handleSave(e)}
        className="space-y-6 rounded-xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Identity Provider Connection (PKCE S256)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Configure your PingOne AIC, Okta, Entra ID, or generic OIDC provider.
            </p>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            <span>Enable SSO on Login Page</span>
          </label>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <div className="md:col-span-2">
            <label
              htmlFor="oidc-issuer-url"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              OIDC Discovery / Issuer URL
            </label>
            <div className="mt-1.5 flex flex-wrap gap-2">
              <input
                id="oidc-issuer-url"
                type="url"
                value={issuerUrl}
                onChange={(e) => setIssuerUrl(e.target.value)}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData('text').trim();
                  if (pasted.toLowerCase().includes('/.well-known/openid-configuration')) {
                    window.setTimeout(() => {
                      void handleTestDiscovery(pasted);
                    }, 0);
                  }
                }}
                placeholder="https://openam-yourtenant.forgeblocks.com/am/oauth2/realms/alpha/.well-known/openid-configuration"
                className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => void handleTestDiscovery()}
                disabled={testing || !issuerUrl.trim()}
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {testing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Discover &amp; Auto-Populate</span>
              </button>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              Paste your full <code className="font-mono">.well-known/openid-configuration</code> URL
              (e.g.{' '}
              <code className="font-mono">
                https://openam-yourtenant.forgeblocks.com/am/oauth2/realms/alpha/.well-known/openid-configuration
              </code>
              ) or base issuer URL — JourneyTrace will discover endpoints and auto-populate fields below.
            </p>
          </div>

          {discovered ? (
            <div className="md:col-span-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-[11px] dark:border-emerald-900/70 dark:bg-emerald-950/30">
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-emerald-900 dark:text-emerald-200">
                <span>OIDC Discovery Succeeded — Fields Auto-Populated</span>
                <span className="font-mono text-[10px] font-normal">Issuer: {discovered.issuer}</span>
              </div>
              <dl className="mt-1.5 grid grid-cols-1 gap-1 font-mono text-[10px] text-emerald-800 dark:text-emerald-300">
                <div>Authorization: {discovered.authorizationEndpoint}</div>
                <div>Token: {discovered.tokenEndpoint}</div>
                <div>JWKS: {discovered.jwksUri}</div>
                {discovered.userinfoEndpoint ? (
                  <div>UserInfo: {discovered.userinfoEndpoint}</div>
                ) : null}
                {discovered.tokenEndpointAuthMethodsSupported &&
                discovered.tokenEndpointAuthMethodsSupported.length > 0 ? (
                  <div className="pt-0.5">
                    Token Auth Methods Supported:{' '}
                    {discovered.tokenEndpointAuthMethodsSupported.join(', ')}
                    {discovered.tokenEndpointAuthMethodsSupported.includes('client_secret_post')
                      ? ' (client_secret_post supported)'
                      : ' (Warning: client_secret_post not listed)'}
                  </div>
                ) : null}
              </dl>
            </div>
          ) : null}

          <div>
            <label
              htmlFor="oidc-client-id"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              Client ID
            </label>
            <input
              id="oidc-client-id"
              type="text"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="journeytrace-sso"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="oidc-client-secret"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              Client Secret
            </label>
            <input
              id="oidc-client-secret"
              type="password"
              autoComplete="new-password"
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
              placeholder={
                settings.hasClientSecret
                  ? 'Saved (leave blank to keep existing secret)'
                  : 'Enter OIDC client secret'
              }
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Encrypted at rest via AES-256-GCM; write-only and never returned to the browser.
            </p>
          </div>

          <div>
            <label
              htmlFor="oidc-provider-label"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              Login Button Label
            </label>
            <input
              id="oidc-provider-label"
              type="text"
              value={providerLabel}
              onChange={(e) => setProviderLabel(e.target.value)}
              placeholder="Single Sign-On (OIDC)"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="oidc-scopes"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              Scopes
            </label>
            <input
              id="oidc-scopes"
              type="text"
              value={scopes}
              onChange={(e) => setScopes(e.target.value)}
              placeholder="openid profile email"
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="border-t border-slate-200 pt-5 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Group-to-Role Mapping (RBAC)
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Map IdP group names (matched case-insensitively) to JourneyTrace roles.
          </p>

          <div className="mt-4 grid grid-cols-1 gap-5 md:grid-cols-2">
            <div>
              <label
                htmlFor="oidc-groups-claim"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Groups Claim Name
              </label>
              <input
                id="oidc-groups-claim"
                type="text"
                value={groupsClaim}
                onChange={(e) => setGroupsClaim(e.target.value)}
                placeholder="groups"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="oidc-default-role"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Fallback Role (When No Group Matches)
              </label>
              <select
                id="oidc-default-role"
                value={defaultRole}
                onChange={(e) => setDefaultRole(e.target.value as UserRole | 'deny')}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="tier2_support">Tier-2 Support (Read-Only / Redacted)</option>
                <option value="iam_engineer">IAM Engineer (Full Admin)</option>
                <option value="deny">Deny Login (Require Group Match)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="oidc-engineer-groups"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                IAM Engineer Groups (comma-separated)
              </label>
              <input
                id="oidc-engineer-groups"
                type="text"
                value={engineerGroupsText}
                onChange={(e) => setEngineerGroupsText(e.target.value)}
                placeholder="IAM-Engineers, Identity-Admins"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="oidc-support-groups"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Tier-2 Support Groups (comma-separated)
              </label>
              <input
                id="oidc-support-groups"
                type="text"
                value={supportGroupsText}
                onChange={(e) => setSupportGroupsText(e.target.value)}
                placeholder="Helpdesk-Tier2, Identity-Support"
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            {!canRunTest ? (
              <span>Save Issuer URL, Client ID, and Client Secret to run an interactive SSO test.</span>
            ) : hasUnsavedChanges ? (
              <span className="font-medium text-amber-700 dark:text-amber-400">
                You have unsaved changes — click &ldquo;Save OIDC Settings&rdquo; before testing.
              </span>
            ) : (
              <span>
                Test signs you in via the IdP in a separate inspection flow and displays decoded
                claims without changing your current session.
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {canRunTest ? (
              <a
                href="/api/auth/oidc/login?mode=test"
                className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 shadow-xs transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
              >
                <Play className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                <span>Test SSO &amp; Inspect Claims</span>
              </a>
            ) : (
              <button
                type="button"
                disabled
                className="inline-flex min-h-10 cursor-not-allowed items-center gap-2 rounded-lg border border-slate-200 bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-400 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-600"
              >
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Test SSO &amp; Inspect Claims</span>
              </button>
            )}

            <button
              type="submit"
              disabled={saving || resetting}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
              <span>{saving ? 'Saving…' : 'Save OIDC Settings'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
