'use client';

import { useState, type FormEvent } from 'react';
import { AlertCircle, Check, Copy, Filter, RefreshCw, RotateCcw, ShieldCheck } from 'lucide-react';
import type { AuditLogEntry } from '@/lib/audit';

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

export interface SerializedAuditLog extends Omit<AuditLogEntry, 'createdAt'> {
  createdAt: string;
}

interface TenantOption {
  id: string;
  name: string;
}

const KNOWN_ACTIONS = [
  'auth.bootstrap',
  'auth.login',
  'auth.invite.create',
  'auth.invite.accept',
  'tenant.create',
  'tenant.update',
  'tenant.delete',
  'tenant.test',
  'journey.sync',
  'runs.search',
  'runs.trace',
  'user.snapshot',
  'ai.debug',
  'ai.tool.user_snapshot',
  'ai.tool.runs_search',
] as const;

function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'medium',
  });
}

function formatRoleBadge(role: string) {
  return role === 'iam_engineer' ? (
    <span className="inline-flex whitespace-nowrap rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-800 dark:border-blue-900/70 dark:bg-blue-950/60 dark:text-blue-300">
      IAM Engineer
    </span>
  ) : (
    <span className="inline-flex whitespace-nowrap rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
      Tier-2 Support
    </span>
  );
}

function formatActionStyle(action: string): string {
  if (action.startsWith('auth.') || action.startsWith('tenant.delete')) {
    return 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300';
  }
  if (action.startsWith('tenant.') || action === 'journey.sync') {
    return 'border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-900/70 dark:bg-indigo-950/60 dark:text-indigo-300';
  }
  if (action === 'ai.debug' || action.startsWith('ai.tool.')) {
    return 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300';
  }
  return 'border-slate-300 bg-slate-100 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200';
}

export function AuditLogsClient({
  initialLogs,
  tenants,
  hashTargetsEnabled = false,
}: {
  initialLogs: SerializedAuditLog[];
  tenants: TenantOption[];
  hashTargetsEnabled?: boolean;
}) {
  const [logs, setLogs] = useState<SerializedAuditLog[]>(initialLogs);
  const [hashMode, setHashMode] = useState(hashTargetsEnabled);
  const [actionFilter, setActionFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [tenantFilter, setTenantFilter] = useState('');
  const [limit, setLimit] = useState('100');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  async function fetchLogs(params: {
    action: string;
    actorRole: string;
    tenantId: string;
    limit: string;
  }) {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (params.action) qs.set('action', params.action);
      if (params.actorRole) qs.set('actorRole', params.actorRole);
      if (params.tenantId) qs.set('tenantId', params.tenantId);
      if (params.limit) qs.set('limit', params.limit);

      const url = `/api/audit-logs${qs.toString() ? `?${qs.toString()}` : ''}`;
      const res = await fetch(url);
      const data = (await res.json().catch(() => ({}))) as {
        logs?: SerializedAuditLog[];
        hashTargetsEnabled?: boolean;
        error?: string;
      };

      if (!res.ok || !Array.isArray(data.logs)) {
        setError(data.error ?? `Failed to load audit logs (HTTP ${res.status}).`);
        return;
      }

      setLogs(data.logs);
      if (typeof data.hashTargetsEnabled === 'boolean') {
        setHashMode(data.hashTargetsEnabled);
      }
    } catch {
      setError('Network error while loading audit logs.');
    } finally {
      setLoading(false);
    }
  }

  function handleFilterSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void fetchLogs({
      action: actionFilter,
      actorRole: roleFilter,
      tenantId: tenantFilter,
      limit,
    });
  }

  function handleReset() {
    setActionFilter('');
    setRoleFilter('');
    setTenantFilter('');
    setLimit('100');
    void fetchLogs({ action: '', actorRole: '', tenantId: '', limit: '100' });
  }

  async function handleCopyHash(rowId: string, hash: string) {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedId(rowId);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === rowId ? null : prev));
      }, 2000);
    } catch {
      setCopiedId(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {hashMode ? (
        <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-sm text-emerald-950 dark:border-emerald-900/70 dark:bg-emerald-950/30 dark:text-emerald-200">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
          <p>
            <strong>Zero-PII Audit Trail (AUDIT_HASH_TARGETS=true):</strong> Target usernames,
            emails, and user IDs are normalized and hashed with SHA-256 (
            <code className="font-mono text-xs">targetHash</code>) before insertion. Plaintext
            customer PII is not recorded in{' '}
            <code className="font-mono text-xs">audit_logs</code>.
          </p>
        </div>
      ) : (
        <div className="flex items-start gap-3 rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-sm text-blue-950 dark:border-blue-900/70 dark:bg-blue-950/30 dark:text-blue-200">
          <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-blue-700 dark:text-blue-400" aria-hidden="true" />
          <p>
            <strong>Audit Trail (Plaintext Targets):</strong> Target usernames, emails, and user
            IDs are recorded directly in <code className="font-mono text-xs">audit_logs</code> for
            troubleshooting. Set <code className="font-mono text-xs">AUDIT_HASH_TARGETS=true</code>{' '}
            in your environment if you prefer SHA-256 hashed targets.
          </p>
        </div>
      )}

      <section
        aria-labelledby="audit-filters-heading"
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="mb-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Filter className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <h2
              id="audit-filters-heading"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Filter Audit Events
            </h2>
          </div>

          <button
            type="button"
            onClick={() =>
              void fetchLogs({
                action: actionFilter,
                actorRole: roleFilter,
                tenantId: tenantFilter,
                limit,
              })
            }
            disabled={loading}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{loading ? 'Refreshing…' : 'Refresh'}</span>
          </button>
        </div>

        <form onSubmit={handleFilterSubmit} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="audit-action-filter" className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Action
            </label>
            <select
              id="audit-action-filter"
              value={actionFilter}
              onChange={(e) => setActionFilter(e.target.value)}
              className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="">All actions</option>
              {KNOWN_ACTIONS.map((action) => (
                <option key={action} value={action}>
                  {action}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="audit-role-filter" className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Actor Role
            </label>
            <select
              id="audit-role-filter"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="">All roles</option>
              <option value="iam_engineer">IAM Engineer</option>
              <option value="tier2_support">Tier-2 Support</option>
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="audit-tenant-filter" className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Tenant
            </label>
            <select
              id="audit-tenant-filter"
              value={tenantFilter}
              onChange={(e) => setTenantFilter(e.target.value)}
              className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="">All tenants &amp; global events</option>
              {tenants.map((tenant) => (
                <option key={tenant.id} value={tenant.id}>
                  {tenant.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="audit-limit-filter" className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Max Rows
            </label>
            <select
              id="audit-limit-filter"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              <option value="50">50</option>
              <option value="100">100</option>
              <option value="250">250</option>
              <option value="500">500</option>
            </select>
          </div>

          <div className="flex items-end gap-2">
            <button
              type="submit"
              disabled={loading}
              className="min-h-11 flex-1 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"
            >
              Apply
            </button>
            <button
              type="button"
              onClick={handleReset}
              disabled={loading}
              aria-label="Reset audit log filters"
              className="inline-flex min-h-11 items-center justify-center rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </form>

        {error ? (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="audit-logs-caption"
          className="max-h-[65vh] overflow-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <table className="w-full border-separate border-spacing-0 text-left text-sm">
            <caption
              id="audit-logs-caption"
              className="mb-3 text-left text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              Audit Events ({logs.length})
            </caption>
            <thead className="sticky top-0 z-10 bg-white text-xs uppercase text-slate-500 dark:bg-slate-900 dark:text-slate-400">
              <tr>
                <th
                  scope="col"
                  className="border-b border-slate-200 py-2.5 pr-4 font-semibold dark:border-slate-800"
                >
                  Timestamp
                </th>
                <th
                  scope="col"
                  className="border-b border-slate-200 px-4 py-2.5 font-semibold dark:border-slate-800"
                >
                  Action
                </th>
                <th
                  scope="col"
                  className="border-b border-slate-200 px-4 py-2.5 font-semibold dark:border-slate-800"
                >
                  Actor
                </th>
                <th
                  scope="col"
                  className="border-b border-slate-200 px-4 py-2.5 font-semibold dark:border-slate-800"
                >
                  Role
                </th>
                <th
                  scope="col"
                  className="border-b border-slate-200 px-4 py-2.5 font-semibold dark:border-slate-800"
                >
                  Tenant
                </th>
                <th
                  scope="col"
                  className="border-b border-slate-200 px-4 py-2.5 font-semibold dark:border-slate-800"
                >
                  {hashMode ? 'Target (SHA-256)' : 'Target'}
                </th>
                <th
                  scope="col"
                  className="border-b border-slate-200 px-4 py-2.5 font-semibold dark:border-slate-800"
                >
                  Tracking ID
                </th>
                <th
                  scope="col"
                  className="border-b border-slate-200 pl-4 py-2.5 font-semibold dark:border-slate-800"
                >
                  Journey Tree
                </th>
              </tr>
            </thead>
            <tbody>
              {logs.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="py-8 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    No audit log entries match the current filter.
                  </td>
                </tr>
              ) : (
                logs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <th
                      scope="row"
                      className="whitespace-nowrap border-b border-slate-100 py-3 pr-4 text-xs font-normal text-slate-600 dark:border-slate-800 dark:text-slate-300"
                    >
                      <time dateTime={entry.createdAt} suppressHydrationWarning>
                        {formatTimestamp(entry.createdAt)}
                      </time>
                    </th>
                    <td className="whitespace-nowrap border-b border-slate-100 px-4 py-3 dark:border-slate-800">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 font-mono text-xs font-medium ${formatActionStyle(entry.action)}`}
                      >
                        {entry.action}
                      </span>
                    </td>
                    <td className="whitespace-nowrap border-b border-slate-100 px-4 py-3 text-xs font-medium text-slate-900 dark:border-slate-800 dark:text-slate-100">
                      {entry.actorName ?? (
                        <span className="font-mono text-slate-500">
                          {entry.actorUserId.slice(0, 8)}…
                        </span>
                      )}
                    </td>
                    <td className="border-b border-slate-100 px-4 py-3 dark:border-slate-800">
                      {formatRoleBadge(entry.actorRole)}
                    </td>
                    <td className="whitespace-nowrap border-b border-slate-100 px-4 py-3 text-xs text-slate-700 dark:border-slate-800 dark:text-slate-300">
                      {entry.tenantName ??
                        (entry.tenantId ? (
                          <span className="font-mono text-slate-500">
                            {entry.tenantId.slice(0, 8)}…
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">Global / Demo</span>
                        ))}
                    </td>
                    <td className="whitespace-nowrap border-b border-slate-100 px-4 py-3 dark:border-slate-800">
                      {entry.targetHash ? (
                        SHA256_HEX_RE.test(entry.targetHash) ? (
                          <div className="inline-flex items-center gap-1.5">
                            {!hashMode ? (
                              <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                SHA-256
                              </span>
                            ) : null}
                            <code
                              title={entry.targetHash}
                              className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                            >
                              {entry.targetHash.slice(0, 16)}…
                            </code>
                            <button
                              type="button"
                              onClick={() => void handleCopyHash(entry.id, entry.targetHash!)}
                              aria-label={`Copy full SHA-256 hash ${entry.targetHash.slice(0, 8)} for ${entry.action}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                            >
                              {copiedId === entry.id ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <code
                              title={entry.targetHash}
                              className="max-w-[260px] truncate rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-800 dark:bg-slate-800 dark:text-slate-200"
                            >
                              {entry.targetHash}
                            </code>
                            <button
                              type="button"
                              onClick={() => void handleCopyHash(entry.id, entry.targetHash!)}
                              aria-label={`Copy target ${entry.targetHash} for ${entry.action}`}
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-slate-200 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                            >
                              {copiedId === entry.id ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                            </button>
                          </div>
                        )
                      ) : (
                        <span className="text-xs text-slate-400 dark:text-slate-500">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap border-b border-slate-100 px-4 py-3 font-mono text-xs text-slate-700 dark:border-slate-800 dark:text-slate-300">
                      {entry.trackingId ?? (
                        <span className="font-sans text-slate-400 dark:text-slate-500">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap border-b border-slate-100 pl-4 py-3 font-mono text-xs text-slate-700 dark:border-slate-800 dark:text-slate-300">
                      {entry.treeName ?? (
                        <span className="font-sans text-slate-400 dark:text-slate-500">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
