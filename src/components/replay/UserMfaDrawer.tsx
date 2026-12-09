'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  CheckCircle2,
  Fingerprint,
  Info,
  KeyRound,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  User,
  X,
} from 'lucide-react';
import type { MfaFactorType, SafeMfaDevice, UserSnapshot } from '@/lib/aic/users';
import type { JourneyTrace } from '@/lib/logs/provider';
import {
  correlateUserMfaWithTrace,
  deviceMatchKey,
  MFA_FACTOR_LABELS,
  type DeviceRunMatch,
  type RunMfaActivityItem,
} from '@/lib/replay/mfa-correlation';

interface UserMfaDrawerProps {
  open: boolean;
  tenantId: string;
  tenantName: string;
  tenantRealm?: string | null;
  isDemo: boolean;
  initialUserId?: string | null;
  trace?: JourneyTrace | null;
  onJumpToStep?: (stepIndex: number) => void;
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

function getDeviceRowAccent(match: DeviceRunMatch | undefined): {
  rowClass: string;
  firstCellClass: string;
  badgeClass: string;
} {
  if (!match) {
    return {
      rowClass: '',
      firstCellClass: '',
      badgeClass: '',
    };
  }

  const isConclusive = match.confidence !== 'factor_only';
  if (match.action === 'failed') {
    return isConclusive
      ? {
          rowClass: 'bg-rose-50/80 dark:bg-rose-950/30',
          firstCellClass: 'border-l-4 border-l-rose-500',
          badgeClass:
            'border-rose-200 bg-rose-100 text-rose-900 dark:border-rose-800 dark:bg-rose-950/80 dark:text-rose-200',
        }
      : {
          rowClass: 'bg-rose-50/45 dark:bg-rose-950/20',
          firstCellClass: 'border-l-4 border-l-rose-300 dark:border-l-rose-700',
          badgeClass:
            'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-200',
        };
  }

  return isConclusive
    ? {
        rowClass: 'bg-emerald-50/70 dark:bg-emerald-950/25',
        firstCellClass: 'border-l-4 border-l-emerald-500',
        badgeClass:
          'border-emerald-200 bg-emerald-100 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-200',
      }
    : {
        rowClass: 'bg-blue-50/50 dark:bg-blue-950/20',
        firstCellClass: 'border-l-4 border-l-blue-300 dark:border-l-blue-700',
        badgeClass:
          'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/70 dark:bg-blue-950/60 dark:text-blue-200',
      };
}

function StepStatusPill({ item }: { item: RunMfaActivityItem }) {
  const label = item.nodeOutcome ?? (item.status === 'failed' ? 'FAILED' : 'Executed');
  const style =
    item.status === 'failed'
      ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-200'
      : item.status === 'succeeded'
        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-200'
        : 'border-slate-200 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300';

  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${style}`}>
      {label}
    </span>
  );
}

function orderDevicesWithMatchesFirst(
  devices: SafeMfaDevice[],
  deviceMatches: Record<string, DeviceRunMatch>,
): SafeMfaDevice[] {
  const matched: SafeMfaDevice[] = [];
  const unmatched: SafeMfaDevice[] = [];
  for (const device of devices) {
    if (deviceMatches[deviceMatchKey(device)]) {
      matched.push(device);
    } else {
      unmatched.push(device);
    }
  }
  return matched.length > 0 ? [...matched, ...unmatched] : devices;
}

export interface UserMfaSnapshotViewProps {
  snapshot: UserSnapshot;
  trace?: JourneyTrace | null;
  onJumpToStep?: (stepIndex: number) => void;
}

export function UserMfaSnapshotView({
  snapshot,
  trace = null,
  onJumpToStep,
}: UserMfaSnapshotViewProps) {
  const correlation = useMemo(
    () => correlateUserMfaWithTrace(trace, snapshot),
    [trace, snapshot],
  );

  const orderedDevices = useMemo(
    () => orderDevicesWithMatchesFirst(snapshot.devices, correlation.deviceMatches),
    [snapshot.devices, correlation.deviceMatches],
  );

  return (
    <div className="space-y-5">
      {/* IDM Summary Card */}
      <section
        aria-label="IDM account summary"
        className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {snapshot.displayName ? `${snapshot.displayName} (${snapshot.userName})` : snapshot.userName}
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

      {/* Directory Context (Read-Only) */}
      {(snapshot.organizations && snapshot.organizations.length > 0) ||
      (snapshot.roles && snapshot.roles.length > 0) ||
      (snapshot.groups && snapshot.groups.length > 0) ||
      (snapshot.profileAttributes && Object.keys(snapshot.profileAttributes).length > 0) ||
      (snapshot.activeSessionCount !== null && snapshot.activeSessionCount !== undefined) ? (
        <section
          aria-label="Directory context"
          className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Directory Context (Read-Only)
            </h2>
            {typeof snapshot.activeSessionCount === 'number' ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-800 dark:border-blue-900/70 dark:bg-blue-950/60 dark:text-blue-200">
                Active AM Sessions: {snapshot.activeSessionCount}
              </span>
            ) : null}
          </div>

          {snapshot.organizations && snapshot.organizations.length > 0 ? (
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Organizations ({snapshot.organizations.length})
              </div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {snapshot.organizations.map((org) => (
                  <span
                    key={org.id}
                    title={org.name !== org.id ? `${org.name} · ${org.id}` : org.id}
                    className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {org.name}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {snapshot.roles && snapshot.roles.length > 0 ? (
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Roles ({snapshot.roles.length})
              </div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {snapshot.roles.map((role) => (
                  <span
                    key={role.id}
                    title={role.name !== role.id ? `${role.name} · ${role.id}` : role.id}
                    className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {role.name}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {snapshot.groups && snapshot.groups.length > 0 ? (
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Groups ({snapshot.groups.length})
              </div>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {snapshot.groups.map((grp) => (
                  <span
                    key={grp.id}
                    title={grp.name !== grp.id ? `${grp.name} · ${grp.id}` : grp.id}
                    className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {grp.name}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {snapshot.profileAttributes && Object.keys(snapshot.profileAttributes).length > 0 ? (
            <dl className="grid grid-cols-2 gap-2.5 border-t border-slate-200 pt-2.5 text-xs sm:grid-cols-3 dark:border-slate-800">
              {Object.entries(snapshot.profileAttributes).map(([attrKey, attrVal]) => (
                <div key={attrKey}>
                  <dt className="text-[11px] text-slate-500 dark:text-slate-400">{attrKey}</dt>
                  <dd className="truncate font-medium text-slate-800 dark:text-slate-200" title={attrVal}>
                    {attrVal}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
        </section>
      ) : null}

      {/* Different user guard notice */}
      {correlation.mismatchReason === 'different_user' ? (
        <div
          role="note"
          className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300"
        >
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
          <span>
            Showing live profile for <strong>{snapshot.userName}</strong> — journey run correlation
            is hidden because the active trace belongs to{' '}
            <strong>{correlation.runPrincipal ?? 'a different user'}</strong>.
          </span>
        </div>
      ) : null}

      {/* MFA Activity in Current Run */}
      {correlation.appliesToSnapshot ? (
        <section
          aria-label="MFA activity in current run"
          className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              MFA Activity in Current Run
            </h2>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {correlation.runTreeName}
              {correlation.runTrackingId ? ` · …${correlation.runTrackingId.slice(-12)}` : ''}
            </span>
          </div>

          {correlation.mfaSteps.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No MFA nodes executed in this journey run.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {correlation.mfaSteps.map((item) => (
                <li
                  key={`${item.stepArrayIndex}-${item.nodeType}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-white px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <FactorBadge factor={item.factor} />
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {item.displayName}
                    </span>
                    <StepStatusPill item={item} />
                  </div>

                  {onJumpToStep ? (
                    <button
                      type="button"
                      onClick={() => onJumpToStep(item.stepArrayIndex)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 transition-colors hover:border-blue-300 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-blue-300 dark:hover:bg-slate-700"
                    >
                      <span>Step #{item.stepNumber}</span>
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </button>
                  ) : (
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      Step #{item.stepNumber}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}

          {correlation.missingFactors.length > 0 ? (
            <div
              role="alert"
              className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200"
            >
              {correlation.missingFactors.map((warning) => (
                <div key={warning.factor} className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                  <span>
                    Enrollment mismatch: Journey executed{' '}
                    <strong>{MFA_FACTOR_LABELS[warning.factor]}</strong> (Step #
                    {warning.stepNumber}), but this user currently has 0{' '}
                    {MFA_FACTOR_LABELS[warning.factor]} devices enrolled.
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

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
                {orderedDevices.map((device) => {
                  const stale = isStaleDevice(device.lastUsedAt);
                  const age = formatRelativeAge(device.lastUsedAt);
                  const match = correlation.deviceMatches[deviceMatchKey(device)];
                  const accent = getDeviceRowAccent(match);
                  return (
                    <tr key={`${device.factor}-${device.id}`} className={accent.rowClass}>
                      <th
                        scope="row"
                        className={`px-3.5 py-2.5 font-medium text-slate-900 dark:text-slate-100 ${accent.firstCellClass}`}
                      >
                        <div>{device.deviceName}</div>
                        <div className="font-mono text-[10px] font-normal text-slate-500 dark:text-slate-400">
                          {device.id}
                        </div>
                        {match ? (
                          <div className="mt-1.5 space-y-1 font-normal">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${accent.badgeClass}`}
                              >
                                {match.action === 'failed' ? (
                                  <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                                ) : match.confidence === 'factor_only' ? (
                                  <Info className="h-3 w-3 shrink-0" aria-hidden="true" />
                                ) : (
                                  <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                                )}
                                <span>{match.badgeLabel}</span>
                              </span>

                              {onJumpToStep ? (
                                <button
                                  type="button"
                                  onClick={() => onJumpToStep(match.stepArrayIndex)}
                                  className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-blue-300"
                                >
                                  <span>Step #{match.stepNumber}</span>
                                  <ArrowUpRight className="h-2.5 w-2.5" aria-hidden="true" />
                                </button>
                              ) : null}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-300">
                              {match.detail}
                            </div>
                          </div>
                        ) : null}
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
  );
}

export function UserMfaDrawer({
  open,
  tenantId,
  tenantName,
  tenantRealm,
  isDemo,
  initialUserId,
  trace = null,
  onJumpToStep,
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
        const realmQuery = tenantRealm?.trim()
          ? `?realm=${encodeURIComponent(tenantRealm.trim())}`
          : '';
        const res = await fetch(
          `/api/tenants/${encodeURIComponent(tenantId)}/users/${encodeURIComponent(cleanId)}/snapshot${realmQuery}`,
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
    [tenantId, tenantRealm, onTenantAsleep],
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

  function handleJumpToStepFromDrawer(stepIndex: number) {
    onJumpToStep?.(stepIndex);
    dialogRef.current?.close();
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
          <UserMfaSnapshotView
            snapshot={snapshot}
            trace={trace}
            onJumpToStep={onJumpToStep ? handleJumpToStepFromDrawer : undefined}
          />
        ) : null}
      </div>
    </dialog>
  );
}
