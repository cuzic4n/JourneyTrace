'use client';

import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  FileCode2,
  Lightbulb,
  MinusCircle,
  Play,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type { OidcDiagnosticReport } from '@/lib/auth/oidc-diagnostics';

interface OidcDiagnosticsPanelProps {
  report: OidcDiagnosticReport;
  onDismiss: () => void;
  onSelectGroupsClaim?: (claimName: string) => void;
  dismissing?: boolean;
}

function formatRoleLabel(role: 'iam_engineer' | 'tier2_support' | null): string {
  if (role === 'iam_engineer') return 'IAM Engineer (Full Admin)';
  if (role === 'tier2_support') return 'Tier-2 Support (Read-Only / Redacted)';
  return 'Access Denied';
}

function formatClaimLocation(
  loc: 'id_token' | 'userinfo' | 'both' | 'none',
): { label: string; tone: 'emerald' | 'amber' | 'rose' } {
  switch (loc) {
    case 'both':
      return { label: 'Present in ID Token & UserInfo', tone: 'emerald' };
    case 'id_token':
      return { label: 'Present in ID Token', tone: 'emerald' };
    case 'userinfo':
      return { label: 'Present in UserInfo', tone: 'emerald' };
    default:
      return { label: 'Not Found in ID Token or UserInfo', tone: 'rose' };
  }
}

export function OidcDiagnosticsPanel({
  report,
  onDismiss,
  onSelectGroupsClaim,
  dismissing = false,
}: OidcDiagnosticsPanelProps) {
  const hasIdClaims = Boolean(report.idTokenClaims && Object.keys(report.idTokenClaims).length > 0);
  const hasUserInfoClaims = Boolean(
    report.userInfoClaims && Object.keys(report.userInfoClaims).length > 0,
  );
  const [activeClaimTab, setActiveClaimTab] = useState<'id_token' | 'userinfo'>(
    hasIdClaims ? 'id_token' : 'userinfo',
  );
  const [copiedJson, setCopiedJson] = useState(false);

  const hasWarning = Boolean(report.roleMapping?.warning);
  const headerTone = !report.ok
    ? 'border-rose-200 bg-rose-50/70 dark:border-rose-900/70 dark:bg-rose-950/30'
    : hasWarning
      ? 'border-amber-200 bg-amber-50/70 dark:border-amber-900/70 dark:bg-amber-950/30'
      : 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-900/70 dark:bg-emerald-950/30';

  const statusTitle =
    report.mode === 'login_error'
      ? 'Last Failed SSO Login Attempt'
      : !report.ok
        ? 'SSO Test Failed'
        : hasWarning
          ? 'SSO Test Passed — Group Mapping Warning'
          : 'SSO Test Passed & Claims Verified';

  const activeClaimsObj =
    activeClaimTab === 'id_token' ? report.idTokenClaims : report.userInfoClaims;
  const formattedJson = activeClaimsObj ? JSON.stringify(activeClaimsObj, null, 2) : '';

  async function handleCopyClaims() {
    if (!formattedJson || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      return;
    }
    await navigator.clipboard.writeText(formattedJson);
    setCopiedJson(true);
    window.setTimeout(() => setCopiedJson(false), 2000);
  }

  return (
    <section
      aria-label="OIDC Federation Diagnostics"
      className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Header Banner */}
      <div
        className={`flex flex-wrap items-start justify-between gap-3 border-b px-5 py-4 ${headerTone}`}
      >
        <div className="flex items-start gap-2.5">
          {!report.ok ? (
            <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
          ) : hasWarning ? (
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          )}

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {statusTitle}
              </h2>
              <span className="rounded-md border border-slate-300/80 bg-white/80 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-900/80 dark:text-slate-200">
                {report.tokenEndpointAuthMethodUsed}
              </span>
              <span className="text-[11px] text-slate-600 dark:text-slate-400">
                {new Date(report.capturedAt).toLocaleString()}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
              Requested scopes: <code className="font-mono">{report.requestedScopes || '—'}</code>
              {report.grantedScopes ? (
                <>
                  {' '}
                  · Granted: <code className="font-mono">{report.grantedScopes}</code>
                </>
              ) : null}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <a
            href="/api/auth/oidc/login?mode=test"
            className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Play className="h-3 w-3" aria-hidden="true" />
            <span>Run Test Again</span>
          </a>
          <button
            type="button"
            onClick={onDismiss}
            disabled={dismissing}
            className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Dismiss</span>
          </button>
        </div>
      </div>

      <div className="space-y-5 p-5">
        {/* Error Catcher Diagnosis Card */}
        {report.diagnosis ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-4 dark:border-rose-900/60 dark:bg-rose-950/20">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                <h3 className="text-xs font-semibold text-rose-900 dark:text-rose-200">
                  {report.diagnosis.title}
                </h3>
              </div>
              <span className="rounded bg-rose-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-rose-800 dark:bg-rose-900/60 dark:text-rose-200">
                {report.diagnosis.code}
              </span>
            </div>

            <p className="mt-1.5 text-xs leading-relaxed text-rose-800 dark:text-rose-200/90">
              {report.diagnosis.summary}
            </p>

            <div className="mt-2.5 rounded-lg border border-rose-200/80 bg-white/80 px-3 py-2 font-mono text-[11px] text-rose-900 dark:border-rose-900/50 dark:bg-slate-950/70 dark:text-rose-200">
              {report.diagnosis.rawError}
            </div>

            <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200">
              <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <div>
                <span className="font-semibold">Recommended Fix: </span>
                <span>{report.diagnosis.hint}</span>
              </div>
            </div>

            {report.diagnosis.checklist.length > 0 ? (
              <ul className="mt-3 space-y-1 pl-4 text-xs text-slate-700 list-disc dark:text-slate-300">
                {report.diagnosis.checklist.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}

        {/* OAuth2 / OIDC Handshake Step Trace */}
        {report.steps.length > 0 ? (
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              OAuth2 / OIDC Handshake Steps
            </h3>
            <div className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {report.steps.map((step, idx) => (
                <div
                  key={`${step.stage}-${idx}`}
                  className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    {step.status === 'pass' ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    ) : step.status === 'warn' ? (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                    ) : step.status === 'fail' ? (
                      <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                    ) : (
                      <MinusCircle className="mt-0.5 h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" aria-hidden="true" />
                    )}
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 dark:text-slate-100">
                        {step.label}
                      </div>
                      <div className="mt-0.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400 break-words">
                        {step.detail}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10px]">
                    {step.httpStatus ? (
                      <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        HTTP {step.httpStatus}
                      </span>
                    ) : null}
                    {typeof step.durationMs === 'number' ? (
                      <span className="text-slate-500 dark:text-slate-400">
                        {step.durationMs}ms
                      </span>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Group & Role Mapping Health Check */}
        {report.roleMapping ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Group &amp; Role Mapping Health Check
                </h3>
              </div>

              {report.roleMapping.resolvedRole ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-200">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{formatRoleLabel(report.roleMapping.resolvedRole)}</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200">
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Access Denied</span>
                </span>
              )}
            </div>

            {report.identity ? (
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                <span>
                  <strong className="text-slate-800 dark:text-slate-100">Identity:</strong>{' '}
                  {report.identity.name} (<code className="font-mono">{report.identity.email}</code>)
                </span>
                {report.identity.sub ? (
                  <span>
                    <strong className="text-slate-800 dark:text-slate-100">sub:</strong>{' '}
                    <code className="font-mono text-[11px]">{report.identity.sub}</code>
                  </span>
                ) : null}
              </div>
            ) : null}

            <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
              <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Groups Claim Status
                </div>
                <div className="mt-1 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {report.roleMapping.configuredGroupsClaim}
                </div>
                {(() => {
                  const loc = formatClaimLocation(report.roleMapping.groupsClaimFoundIn);
                  const cls =
                    loc.tone === 'emerald'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-700 dark:text-rose-400';
                  return <div className={`mt-1 text-[11px] font-medium ${cls}`}>{loc.label}</div>;
                })()}
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Decision Rule
                </div>
                <div className="mt-1 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {report.roleMapping.matchedRule === 'engineer_group'
                    ? `Matched Engineer Group (${report.roleMapping.matchedGroup})`
                    : report.roleMapping.matchedRule === 'support_group'
                      ? `Matched Support Group (${report.roleMapping.matchedGroup})`
                      : report.roleMapping.matchedRule === 'fallback_role'
                        ? `Fallback Role Used (${report.roleMapping.fallbackRole})`
                        : 'Denied (No Group Match)'}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Fallback setting: <code className="font-mono">{report.roleMapping.fallbackRole}</code>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Returned Group Values ({report.roleMapping.effectiveGroups.length})
                </div>
                {report.roleMapping.effectiveGroups.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {report.roleMapping.effectiveGroups.slice(0, 8).map((g) => (
                      <span
                        key={g}
                        className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        {g}
                      </span>
                    ))}
                    {report.roleMapping.effectiveGroups.length > 8 ? (
                      <span className="text-[10px] text-slate-500">
                        +{report.roleMapping.effectiveGroups.length - 8} more
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    None returned
                  </div>
                )}
              </div>
            </div>

            {report.roleMapping.warning ? (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <span>{report.roleMapping.warning}</span>
              </div>
            ) : null}

            {report.roleMapping.candidateGroupClaims.length > 0 ? (
              <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                  Other Group / Array Claims Found in Token
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  If your IdP sends groups under a different claim name, select it below to populate
                  Groups Claim Name.
                </p>
                <div className="mt-2 space-y-2">
                  {report.roleMapping.candidateGroupClaims.map((cand) => (
                    <div
                      key={`${cand.source}:${cand.claimName}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-950/60"
                    >
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <code className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {cand.claimName}
                        </code>
                        <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {cand.source === 'id_token' ? 'ID Token' : 'UserInfo'}
                        </span>
                        <span className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          [{cand.values.slice(0, 5).join(', ')}
                          {cand.values.length > 5 ? ', …' : ''}]
                        </span>
                      </div>

                      {onSelectGroupsClaim &&
                      cand.claimName !== report.roleMapping?.configuredGroupsClaim ? (
                        <button
                          type="button"
                          onClick={() => onSelectGroupsClaim(cand.claimName)}
                          className="shrink-0 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700 transition-colors hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
                        >
                          Use &ldquo;{cand.claimName}&rdquo;
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Decoded Claims Inspector */}
        {hasIdClaims || hasUserInfoClaims ? (
          <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950/40">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <FileCode2 className="h-4 w-4 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
                  <button
                    type="button"
                    onClick={() => setActiveClaimTab('id_token')}
                    disabled={!hasIdClaims}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-40 ${
                      activeClaimTab === 'id_token'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    ID Token Claims ({Object.keys(report.idTokenClaims ?? {}).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveClaimTab('userinfo')}
                    disabled={!hasUserInfoClaims}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-40 ${
                      activeClaimTab === 'userinfo'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                    }`}
                  >
                    UserInfo Claims ({Object.keys(report.userInfoClaims ?? {}).length})
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleCopyClaims()}
                disabled={!formattedJson}
                className="inline-flex min-h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {copiedJson ? (
                  <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                ) : (
                  <Copy className="h-3 w-3" aria-hidden="true" />
                )}
                <span>{copiedJson ? 'Copied JSON' : 'Copy Claims JSON'}</span>
              </button>
            </div>

            {activeClaimTab === 'id_token' && report.idTokenHeader ? (
              <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-slate-50/70 px-3.5 py-1.5 font-mono text-[10px] text-slate-600 dark:border-slate-800/80 dark:bg-slate-900/50 dark:text-slate-400">
                <span>JWT Header:</span>
                {report.idTokenHeader.alg ? <span>alg={report.idTokenHeader.alg}</span> : null}
                {report.idTokenHeader.kid ? <span>kid={report.idTokenHeader.kid}</span> : null}
                {report.idTokenHeader.typ ? <span>typ={report.idTokenHeader.typ}</span> : null}
              </div>
            ) : null}

            <pre className="max-h-80 overflow-auto p-3.5 font-mono text-[11px] leading-relaxed text-slate-800 dark:text-slate-200">
              {formattedJson || 'No claims returned for this source.'}
            </pre>

            <div className="border-t border-slate-100 px-3.5 py-2 text-[10px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
              Ephemeral in-memory view only (auto-expires after 5 minutes). Raw access/ID tokens
              and secrets are stripped and never saved to Postgres.
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
