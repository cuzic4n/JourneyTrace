'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Fingerprint,
  KeyRound,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  User,
  X,
} from 'lucide-react';
import type { MfaFactorType, UserSnapshot } from '@/lib/aic/users';

interface UserMfaDrawerProps {
  open: boolean;
  tenantId: string;
  tenantName: string;
  isDemo: boolean;
  initialUserId?: string | null;
  onClose: () => void;
  onTenantAsleep?: (message: string, httpStatus?: number | null) => void;
}

function formatIsoDate(value: string | null): string {
  if (!value) return 'Never';
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value;
  return new Date(parsed).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatRelativeAge(value: string | null): string | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  const diffMs = Date.now() - parsed;
  if (diffMs < 0) return 'just now';
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function isStaleDevice(lastUsedAt: string | null): boolean {
  if (!lastUsedAt) return false;
  const parsed = Date.parse(lastUsedAt);
  if (!Number.isFinite(parsed)) return false;
  return Date.now() - parsed > 90 * 24 * 60 * 60 * 1000;
}

function FactorBadge({ factor }: { factor: MfaFactorType }) {
  const meta: Record<
    MfaFactorType,
    { label: string; style: string; Icon: typeof Fingerprint }
  > = {
    webauthn: {
      label: 'WebAuthn / Passkey',
      style:
        'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/70 dark:bg-blue-950/60 dark:text-blue-200',
      Icon: Fingerprint,
    },
    oath: {
      label: 'OATH TOTP',
      style:
        'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-200',
      Icon: KeyRound,
    },
    push: {
      label: 'PingOne Push',
      style:
        'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-200',
      Icon: BellRing,
    },
    bound: {
      label: 'Bound Device',
      style:
        'border-violet-200 bg-violet-50 text-violet-800 dark:border-violet-900/70 dark:bg-violet-950/60 dark:text-violet-200',
      Icon: Smartphone,
    },
  };

  const { label, style, Icon } = meta[factor];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${style}`}>
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function UserMfaDrawer({
  open,
  tenantId,
  tenantName,
  isDemo,
  initialUserId,
  onClose,
  onTenantAsleep,
}: UserMfaDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressedOutsideRef = useRef(false);

  const [editedInput, setEditedInput] = useState<{ seedKey: string; value: string } | null>(null);
  const [snapshot, setSnapshot] = useState<UserSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastAutoFetchedRef = useRef<string>('');
  const requestSeqRef = useRef(0);

  const defaultSeed = initialUserId?.trim() || (isDemo ? 'alice' : '');
  const seedKey = `${tenantId}::${defaultSeed}`;
  const lookupInput =
    editedInput && editedInput.seedKey === seedKey ? editedInput.value : defaultSeed;

  const fetchSnapshot = useCallback(
    async (userIdentifier: string) => {
      const cleanId = userIdentifier.trim();
      if (!cleanId) {
        setError('Enter a username, email, or IDM user _id.');
        return;
      }

      const reqId = ++requestSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/tenants/${encodeURIComponent(tenantId)}/users/${encodeURIComponent(cleanId)}/snapshot`,
        );
        const data = (await res.json().catch(() => ({}))) as {
          snapshot?: UserSnapshot;
          error?: string;
          code?: string;
          httpStatus?: number | null;
        };

        if (reqId !== requestSeqRef.current) return;

        if (res.status === 502 || res.status === 503 || data.code === 'TENANT_ASLEEP') {
          const msg =
            data.error ?? 'Tenant appears asleep or warming up (~20 min after spin-up).';
          setError(msg);
          onTenantAsleep?.(msg, data.httpStatus ?? res.status);
          return;
        }

        if (!res.ok || !data.snapshot) {
          setSnapshot(null);
          setError(data.error ?? `Unable to fetch user snapshot (HTTP ${res.status}).`);
          return;
        }

        setSnapshot(data.snapshot);
      } catch {
        if (reqId !== requestSeqRef.current) return;
        setError('Network error while fetching live user & MFA snapshot.');
      } finally {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [tenantId, onTenantAsleep],
  );

  // Sync native <dialog> top-layer modal open/close state and trigger deferred initial lookup
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (!open) {
      lastAutoFetchedRef.current = '';
      if (dialog.open) {
        dialog.close();
      }
      return;
    }

    if (!dialog.open) {
      dialog.showModal();
    }

    if (!defaultSeed || lastAutoFetchedRef.current === seedKey) {
      return;
    }

    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) {
        lastAutoFetchedRef.current = seedKey;
        void fetchSnapshot(defaultSeed);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [open, defaultSeed, seedKey, fetchSnapshot]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void fetchSnapshot(lookupInput);
  }

  function isPointerOutside(clientX: number, clientY: number, el: HTMLDialogElement): boolean {
    const rect = el.getBoundingClientRect();
    return (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    );
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="mfa-drawer-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onClose={onClose}
      onPointerDown={(e) => {
        const el = dialogRef.current;
        pressedOutsideRef.current = el ? isPointerOutside(e.clientX, e.clientY, el) : false;
      }}
      onPointerUp={(e) => {
        const el = dialogRef.current;
        if (pressedOutsideRef.current && el && isPointerOutside(e.clientX, e.clientY, el)) {
          el.close();
        }
        pressedOutsideRef.current = false;
      }}
      className="m-0 ml-auto h-full max-h-screen w-full max-w-2xl border-l border-slate-200 bg-white p-0 text-slate-900 shadow-2xl open:flex open:flex-col dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300">
            <User className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h1 id="mfa-drawer-title" className="text-base font-semibold">
              Live User &amp; MFA Device Inspector
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {tenantName} • Ephemeral read-only IDM &amp; AM 2FA query
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          aria-label="Close User and MFA Drawer"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 space-y-5 overflow-y-auto p-5">
        <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-xs text-blue-900 dark:border-blue-900/70 dark:bg-blue-950/40 dark:text-blue-200">
          Ephemeral view only — user profiles are never written to Postgres, and raw WebAuthn keys,
          OATH shared secrets, and recovery codes are stripped on the server.
        </div>

        {/* Lookup form */}
        <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-2">
          <div className="min-w-[220px] flex-1">
            <label
              htmlFor="mfa-drawer-user-input"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Username, Email, or IDM User ID
            </label>
            <input
              id="mfa-drawer-user-input"
              type="text"
              autoFocus
              value={lookupInput}
              onChange={(e) => setEditedInput({ seedKey, value: e.target.value })}
              placeholder={isDemo ? 'alice, alice@example.com, or usr-alice-001' : 'username or _id'}
              className="mt-1 min-h-9 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{loading ? 'Loading…' : 'Fetch Snapshot'}</span>
          </button>

          {snapshot ? (
            <button
              type="button"
              onClick={() => void fetchSnapshot(snapshot.userName || snapshot.id)}
              disabled={loading}
              aria-label="Refresh user snapshot"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
          ) : null}
        </form>

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}

        {snapshot ? (
          <div className="space-y-5">
            {/* IDM Summary Card */}
            <section
              aria-label="IDM account summary"
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {snapshot.userName}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {snapshot.mail ?? 'No email attribute'} •{' '}
                    <code className="font-mono">{snapshot.id}</code>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                      snapshot.accountStatus?.toLowerCase() === 'active' &&
                      !snapshot.isLocked &&
                      !snapshot.isExpired
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300'
                    }`}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{snapshot.accountStatus ?? 'Unknown'}</span>
                  </span>

                  {snapshot.isLocked ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-200">
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Locked</span>
                    </span>
                  ) : null}

                  {snapshot.isExpired ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-200">
                      <span>Expired</span>
                    </span>
                  ) : null}
                </div>
              </div>

              <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-200 pt-3 text-xs sm:grid-cols-3 dark:border-slate-800">
                <div>
                  <dt className="text-[11px] text-slate-500 dark:text-slate-400">Lockout Until</dt>
                  <dd className="font-medium text-slate-800 dark:text-slate-200">
                    {snapshot.lockoutUntil ? formatIsoDate(snapshot.lockoutUntil) : 'Not locked'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-500 dark:text-slate-400">Account Expiry</dt>
                  <dd className="font-medium text-slate-800 dark:text-slate-200">
                    {snapshot.accountExpiresAt
                      ? formatIsoDate(snapshot.accountExpiresAt)
                      : 'No expiration'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] text-slate-500 dark:text-slate-400">Fetched</dt>
                  <dd className="font-medium text-slate-800 dark:text-slate-200">
                    {formatIsoDate(snapshot.fetchedAt)}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Enrolled MFA Devices Table */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Enrolled 2FA Devices ({snapshot.devices.length})
                </h2>
              </div>

              {snapshot.devices.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 p-5 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  No WebAuthn, OATH, Push, or Bound devices are registered for this user.
                </div>
              ) : (
                <div
                  tabIndex={0}
                  role="region"
                  aria-labelledby="mfa-devices-caption"
                  className="overflow-x-auto rounded-xl border border-slate-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-800"
                >
                  <table className="w-full border-collapse text-left text-xs">
                    <caption id="mfa-devices-caption" className="sr-only">
                      Enrolled multi-factor authentication devices for {snapshot.userName}
                    </caption>
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
                      <tr>
                        <th scope="col" className="px-3.5 py-2.5">
                          Device Name
                        </th>
                        <th scope="col" className="px-3.5 py-2.5">
                          Factor
                        </th>
                        <th scope="col" className="px-3.5 py-2.5">
                          Last Used
                        </th>
                        <th scope="col" className="px-3.5 py-2.5">
                          Created
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 bg-white dark:divide-slate-800 dark:bg-slate-900">
                      {snapshot.devices.map((device) => {
                        const stale = isStaleDevice(device.lastUsedAt);
                        const age = formatRelativeAge(device.lastUsedAt);
                        return (
                          <tr key={`${device.factor}-${device.id}`}>
                            <th
                              scope="row"
                              className="px-3.5 py-2.5 font-medium text-slate-900 dark:text-slate-100"
                            >
                              <div>{device.deviceName}</div>
                              <div className="font-mono text-[10px] font-normal text-slate-500 dark:text-slate-400">
                                {device.id}
                              </div>
                            </th>
                            <td className="whitespace-nowrap px-3.5 py-2.5">
                              <FactorBadge factor={device.factor} />
                            </td>
                            <td className="px-3.5 py-2.5 text-slate-700 dark:text-slate-300">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span>{formatIsoDate(device.lastUsedAt)}</span>
                                {age ? (
                                  <span
                                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                      stale
                                        ? 'bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200'
                                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                    }`}
                                  >
                                    {age}
                                  </span>
                                ) : null}
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3.5 py-2.5 text-slate-600 dark:text-slate-400">
                              {formatIsoDate(device.createdAt)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </dialog>
  );
}
