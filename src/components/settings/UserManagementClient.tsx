'use client';

import { useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Link2,
  Loader2,
  UserPlus,
} from 'lucide-react';
import type { UserRole } from '@/db/schema';
import type { SafeInviteRecord } from '@/lib/auth/invites';
import type { SafeUserRecord } from '@/lib/auth/users';

export interface SerializedUser extends Omit<SafeUserRecord, 'createdAt'> {
  createdAt: string;
}

export interface SerializedInvite
  extends Omit<SafeInviteRecord, 'expiresAt' | 'usedAt' | 'createdAt'> {
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
}

function formatRoleBadge(role: UserRole) {
  return role === 'iam_engineer' ? (
    <span className="inline-flex rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-800 dark:border-blue-900/70 dark:bg-blue-950/60 dark:text-blue-300">
      IAM Engineer
    </span>
  ) : (
    <span className="inline-flex rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
      Tier-2 Support
    </span>
  );
}

function getInviteStatus(invite: SerializedInvite) {
  if (invite.usedAt) {
    return {
      label: 'Accepted',
      style:
        'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300',
    };
  }
  if (new Date(invite.expiresAt).getTime() <= Date.now()) {
    return {
      label: 'Expired',
      style:
        'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
    };
  }
  return {
    label: 'Pending',
    style:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300',
  };
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function UserManagementClient({
  initialUsers,
  initialInvites,
  currentUserId,
}: {
  initialUsers: SerializedUser[];
  initialInvites: SerializedInvite[];
  currentUserId: string;
}) {
  const [users, setUsers] = useState<SerializedUser[]>(initialUsers);
  const [invites, setInvites] = useState<SerializedInvite[]>(initialInvites);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<UserRole>('tier2_support');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generatedUrl, setGeneratedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [updatingUserId, setUpdatingUserId] = useState<string | null>(null);
  const [roleError, setRoleError] = useState<string | null>(null);
  const [roleSuccess, setRoleSuccess] = useState<string | null>(null);

  const emailRef = useRef<HTMLInputElement>(null);

  async function handleCreateInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setGeneratedUrl(null);
    setCopied(false);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid work email address.');
      emailRef.current?.focus();
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/invites', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: trimmedEmail, role }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        invite?: SerializedInvite;
        invitePath?: string;
        error?: string;
      };

      if (!res.ok || !data.invite || !data.invitePath) {
        setError(data.error ?? 'Failed to generate invite link.');
        return;
      }

      const fullUrl =
        typeof window !== 'undefined' ? `${window.location.origin}${data.invitePath}` : data.invitePath;
      setGeneratedUrl(fullUrl);
      setInvites((prev) => [data.invite!, ...prev]);
      setEmail('');
    } catch {
      setError('Network error while generating invite.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyLink() {
    if (!generatedUrl) return;
    try {
      await navigator.clipboard.writeText(generatedUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  async function handleRoleChange(targetUser: SerializedUser, nextRole: UserRole) {
    setUpdatingUserId(targetUser.id);
    setRoleError(null);
    setRoleSuccess(null);

    try {
      const res = await fetch(`/api/auth/users/${encodeURIComponent(targetUser.id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: nextRole }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        user?: SerializedUser;
        error?: string;
      };

      if (!res.ok || !data.user) {
        setRoleError(data.error ?? 'Failed to update team member role.');
        return;
      }

      setUsers((prev) =>
        prev.map((u) => (u.id === targetUser.id ? { ...u, role: data.user!.role } : u)),
      );
      const roleLabel = data.user.role === 'iam_engineer' ? 'IAM Engineer' : 'Tier-2 Support';
      setRoleSuccess(`Updated ${targetUser.email} to ${roleLabel} — takes effect immediately.`);
    } catch {
      setRoleError('Network error while updating team member role.');
    } finally {
      setUpdatingUserId(null);
    }
  }

  return (
    <div className="flex flex-col gap-8">
      <section
        aria-labelledby="invite-form-heading"
        className="max-w-2xl rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="mb-4 flex items-center gap-2">
          <UserPlus className="h-5 w-5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
          <h2
            id="invite-form-heading"
            className="text-lg font-semibold text-slate-900 dark:text-slate-100"
          >
            Invite Team Member
          </h2>
        </div>

        <form
          onSubmit={handleCreateInvite}
          aria-labelledby="invite-form-heading"
          noValidate
          className="flex flex-col gap-5"
        >
          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="invite-email" className="text-sm font-medium">
              Work email <span aria-hidden="true" className="text-red-600">*</span>
            </label>
            <input
              ref={emailRef}
              id="invite-email"
              name="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="teammate@company.com"
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>

          <fieldset className="flex flex-col gap-2.5">
            <legend className="text-sm font-medium text-slate-900 dark:text-slate-100">
              Assigned Role <span aria-hidden="true" className="text-red-600">*</span>
            </legend>

            <label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 transition-colors hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-950/60">
              <input
                type="radio"
                name="role"
                value="tier2_support"
                checked={role === 'tier2_support'}
                onChange={() => setRole('tier2_support')}
                className="mt-1 h-4 w-4 accent-blue-600"
              />
              <span>
                <span className="block text-sm font-medium text-slate-900 dark:text-slate-100">
                  Tier-2 Support
                </span>
                <span className="block text-xs text-slate-500 dark:text-slate-400">
                  Can search runs, replay journeys, inspect MFA status, and use redacted AI
                  debugger summaries (cannot view scripts, raw logs, or tenant secrets).
                </span>
              </span>
            </label>

            <label className="flex min-h-12 cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 transition-colors hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-950/60">
              <input
                type="radio"
                name="role"
                value="iam_engineer"
                checked={role === 'iam_engineer'}
                onChange={() => setRole('iam_engineer')}
                className="mt-1 h-4 w-4 accent-blue-600"
              />
              <span>
                <span className="block text-sm font-medium text-slate-900 dark:text-slate-100">
                  IAM Engineer
                </span>
                <span className="block text-xs text-slate-500 dark:text-slate-400">
                  Full administrative access: manage tenants, invite team members, sync journeys,
                  and view decoded scripts and raw debug payloads.
                </span>
              </span>
            </label>
          </fieldset>

          <div>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-12 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? 'Generating Invite Link…' : 'Generate Invite Link'}
            </button>
          </div>
        </form>

        {generatedUrl ? (
          <div
            role="status"
            className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900/70 dark:bg-emerald-950/50"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900 dark:text-emerald-200">
              <Link2 className="h-4 w-4" aria-hidden="true" />
              <span>One-time invite link generated (valid for 7 days)</span>
            </div>
            <p className="mt-1 text-xs text-emerald-800 dark:text-emerald-300">
              Share this link directly with your teammate. Only a SHA-256 hash is stored in
              Postgres, so this raw link cannot be viewed again after leaving the page.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 overflow-x-auto rounded-lg border border-emerald-300 bg-white px-3 py-2 text-xs text-slate-900 dark:border-emerald-800 dark:bg-slate-950 dark:text-slate-100">
                {generatedUrl}
              </code>
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copy Link</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        {roleError ? (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{roleError}</span>
          </div>
        ) : null}

        {roleSuccess ? (
          <div
            role="status"
            className="mb-4 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-200"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{roleSuccess}</span>
          </div>
        ) : null}

        <div
          tabIndex={0}
          role="region"
          aria-labelledby="users-table-caption"
          className="overflow-x-auto"
        >
          <table className="w-full border-collapse text-left text-sm">
            <caption
              id="users-table-caption"
              className="mb-3 text-left text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              Team Members ({users.length})
            </caption>
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <tr>
                <th scope="col" className="py-2.5 pr-4 font-semibold">
                  Name
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold">
                  Email
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold">
                  Role
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold">
                  Joined
                </th>
                <th scope="col" className="pl-4 py-2.5 text-right font-semibold">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {users.map((u) => {
                const isSelf = u.id === currentUserId;
                const isUpdating = updatingUserId === u.id;
                return (
                  <tr key={u.id}>
                    <th
                      scope="row"
                      className="py-3 pr-4 font-medium text-slate-900 dark:text-slate-100"
                    >
                      {u.name}
                      {isSelf ? (
                        <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">
                          (you)
                        </span>
                      ) : null}
                    </th>
                    <td className="px-4 py-3 font-mono text-xs text-slate-700 dark:text-slate-300">
                      {u.email}
                    </td>
                    <td className="px-4 py-3">{formatRoleBadge(u.role)}</td>
                    <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                      <time dateTime={u.createdAt} suppressHydrationWarning>
                        {formatDate(u.createdAt)}
                      </time>
                    </td>
                    <td className="pl-4 py-3 text-right">
                      {isSelf ? (
                        <span className="text-xs text-slate-400 dark:text-slate-500">
                          Current account
                        </span>
                      ) : u.role === 'tier2_support' ? (
                        <button
                          type="button"
                          disabled={updatingUserId !== null}
                          onClick={() => void handleRoleChange(u, 'iam_engineer')}
                          aria-label={`Promote ${u.email} to IAM Engineer`}
                          className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-60 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60"
                        >
                          {isUpdating ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : null}
                          <span>Promote to IAM Engineer</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={updatingUserId !== null}
                          onClick={() => void handleRoleChange(u, 'tier2_support')}
                          aria-label={`Set ${u.email} as Tier-2 Support`}
                          className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          {isUpdating ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : null}
                          <span>Set as Tier-2 Support</span>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div
          tabIndex={0}
          role="region"
          aria-labelledby="invites-table-caption"
          className="overflow-x-auto"
        >
          <table className="w-full border-collapse text-left text-sm">
            <caption
              id="invites-table-caption"
              className="mb-3 text-left text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              Invite History ({invites.length})
            </caption>
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800 dark:text-slate-400">
              <tr>
                <th scope="col" className="py-2.5 pr-4 font-semibold">
                  Invited Email
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold">
                  Role
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold">
                  Status
                </th>
                <th scope="col" className="px-4 py-2.5 font-semibold">
                  Expires
                </th>
                <th scope="col" className="pl-4 py-2.5 font-semibold">
                  Created
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {invites.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="py-4 text-center text-xs text-slate-500 dark:text-slate-400"
                  >
                    No invites generated yet.
                  </td>
                </tr>
              ) : (
                invites.map((invite) => {
                  const status = getInviteStatus(invite);
                  return (
                    <tr key={invite.id}>
                      <th
                        scope="row"
                        className="py-3 pr-4 font-mono text-xs font-medium text-slate-900 dark:text-slate-100"
                      >
                        {invite.email}
                      </th>
                      <td className="px-4 py-3">{formatRoleBadge(invite.role)}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-medium ${status.style}`}
                        >
                          {status.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                        <time dateTime={invite.expiresAt} suppressHydrationWarning>
                          {formatDate(invite.expiresAt)}
                        </time>
                      </td>
                      <td className="pl-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                        <time dateTime={invite.createdAt} suppressHydrationWarning>
                          {formatDate(invite.createdAt)}
                        </time>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
