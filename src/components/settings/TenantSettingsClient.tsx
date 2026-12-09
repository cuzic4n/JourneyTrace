'use client';

import { useRef, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Lock,
  Moon,
  PauseCircle,
  Pencil,
  Plus,
  Server,
  Trash2,
} from 'lucide-react';
import {
  ALLOWED_DEBUG_LOG_SOURCES,
  DEBUG_LOG_SOURCE_CATEGORY_LABELS,
  DEBUG_LOG_SOURCE_OPTIONS,
  DEFAULT_DEBUG_LOG_SOURCES,
  getLogSourceCategory,
  resolveTenantLogSources,
  type DebugLogSource,
  type DebugLogSourceCategory,
} from '@/lib/logs/sources';
import {
  performDeleteTenant,
  performToggleTenantActive,
  type SerializedTenant,
} from '@/lib/tenants/client-actions';
import {
  DEFAULT_TENANT_SCHEDULE,
  evaluateTenantSchedule,
  type TenantSchedule,
  type TenantScheduleEvaluation,
} from '@/lib/tenants/schedule';

export type { SerializedTenant };

interface TenantTestResult {
  reachable: boolean;
  status: 'reachable' | 'asleep_or_warming' | 'error';
  httpStatus: number | null;
  latencyMs: number;
  message: string;
}

interface TenantFormState {
  name: string;
  fqdn: string;
  realm: string;
  additionalRealmsText: string;
  serviceAccountId: string;
  serviceAccountJwk: string;
  logApiKey: string;
  logApiSecret: string;
  managedUserObject: string;
  usernameAttribute: string;
  emailAttribute: string;
  logSources: DebugLogSource[];
  isActive: boolean;
  schedule: TenantSchedule;
}

const WEEKDAY_OPTIONS: ReadonlyArray<{ value: number; short: string; full: string }> = [
  { value: 0, short: 'Sun', full: 'Sunday' },
  { value: 1, short: 'Mon', full: 'Monday' },
  { value: 2, short: 'Tue', full: 'Tuesday' },
  { value: 3, short: 'Wed', full: 'Wednesday' },
  { value: 4, short: 'Thu', full: 'Thursday' },
  { value: 5, short: 'Fri', full: 'Friday' },
  { value: 6, short: 'Sat', full: 'Saturday' },
];

const COMMON_TIMEZONES = [
  'America/Los_Angeles',
  'America/Denver',
  'America/Chicago',
  'America/New_York',
  'UTC',
  'Europe/London',
  'Europe/Berlin',
  'Asia/Tokyo',
  'Australia/Sydney',
];

function createEmptyFormState(): TenantFormState {
  return {
    name: '',
    fqdn: '',
    realm: 'alpha',
    additionalRealmsText: '',
    serviceAccountId: '',
    serviceAccountJwk: '',
    logApiKey: '',
    logApiSecret: '',
    managedUserObject: '',
    usernameAttribute: '',
    emailAttribute: '',
    logSources: [...DEFAULT_DEBUG_LOG_SOURCES],
    isActive: true,
    schedule: { ...DEFAULT_TENANT_SCHEDULE },
  };
}

function tenantToFormState(tenant: SerializedTenant): TenantFormState {
  return {
    name: tenant.name,
    fqdn: tenant.fqdn,
    realm: tenant.realm,
    additionalRealmsText: (tenant.additionalRealms ?? []).join(', '),
    serviceAccountId: tenant.serviceAccountId,
    serviceAccountJwk: '',
    logApiKey: tenant.logApiKey,
    logApiSecret: '',
    managedUserObject: tenant.managedUserObject ?? '',
    usernameAttribute: tenant.usernameAttribute ?? '',
    emailAttribute: tenant.emailAttribute ?? '',
    logSources: resolveTenantLogSources(tenant.logSources),
    isActive: tenant.isActive,
    schedule: tenant.schedule ? { ...tenant.schedule } : { ...DEFAULT_TENANT_SCHEDULE },
  };
}

function ScheduleBadge({ evaluation }: { evaluation: TenantScheduleEvaluation }) {
  const styles: Record<TenantScheduleEvaluation['status'], string> = {
    active:
      'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300',
    warming_up:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300',
    scheduled_asleep:
      'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
    paused:
      'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-300',
    unscheduled:
      'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900/70 dark:bg-blue-950/60 dark:text-blue-300',
  };

  const Icon =
    evaluation.status === 'active'
      ? CheckCircle2
      : evaluation.status === 'warming_up'
        ? Clock
        : evaluation.status === 'scheduled_asleep'
          ? Moon
          : evaluation.status === 'paused'
            ? PauseCircle
            : Server;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${styles[evaluation.status]}`}
      title={evaluation.detail}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{evaluation.label}</span>
    </span>
  );
}

export function TenantSettingsClient({
  initialTenants,
  serverNowIso,
}: {
  initialTenants: SerializedTenant[];
  serverNowIso?: string;
}) {
  const [tenants, setTenants] = useState<SerializedTenant[]>(initialTenants);
  const [nowDate] = useState<Date>(() => (serverNowIso ? new Date(serverNowIso) : new Date()));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<TenantFormState>(createEmptyFormState);
  const [showLogSecret, setShowLogSecret] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formStatus, setFormStatus] = useState<string | null>(null);

  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TenantTestResult>>({});
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<SerializedTenant | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  const isEditing = editingId !== null;
  const editingTenant = isEditing ? tenants.find((t) => t.id === editingId) ?? null : null;
  const draftScheduleEval = evaluateTenantSchedule(
    form.schedule,
    form.isActive,
    nowDate,
  );

  function startCreate() {
    setEditingId(null);
    setForm(createEmptyFormState());
    setShowLogSecret(false);
    setFormError(null);
    setFormStatus(null);
    setListError(null);
    nameInputRef.current?.focus();
  }

  function startEdit(tenant: SerializedTenant) {
    setEditingId(tenant.id);
    setForm(tenantToFormState(tenant));
    setShowLogSecret(false);
    setFormError(null);
    setFormStatus(null);
    setListError(null);
    nameInputRef.current?.focus();
  }

  function toggleLogSource(source: DebugLogSource) {
    setForm((prev) => {
      const exists = prev.logSources.includes(source);
      const next = exists
        ? prev.logSources.filter((s) => s !== source)
        : ALLOWED_DEBUG_LOG_SOURCES.filter((s) => s === source || prev.logSources.includes(s));
      return {
        ...prev,
        logSources: next,
      };
    });
  }

  function toggleWeekday(field: 'weekdays' | 'weekendSpinDownDays', dayValue: number) {
    setForm((prev) => {
      const current = prev.schedule[field];
      const next = current.includes(dayValue)
        ? current.filter((d) => d !== dayValue)
        : [...current, dayValue].sort((a, b) => a - b);
      return {
        ...prev,
        schedule: {
          ...prev.schedule,
          [field]: next,
        },
      };
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setFormStatus(null);

    if (!form.name.trim()) {
      setFormError('Display name is required.');
      nameInputRef.current?.focus();
      return;
    }
    if (!form.fqdn.trim()) {
      setFormError('Tenant FQDN is required.');
      return;
    }
    if (!form.serviceAccountId.trim() || !form.logApiKey.trim()) {
      setFormError('Service Account ID and Log API key are required.');
      return;
    }
    if (!isEditing && (!form.serviceAccountJwk.trim() || !form.logApiSecret.trim())) {
      setFormError('Service Account JWK and Log API secret are required when adding a tenant.');
      return;
    }

    setSubmitting(true);
    try {
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        fqdn: form.fqdn.trim(),
        realm: form.realm.trim() || 'alpha',
        additionalRealms: form.additionalRealmsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        serviceAccountId: form.serviceAccountId.trim(),
        logApiKey: form.logApiKey.trim(),
        managedUserObject: form.managedUserObject.trim() || null,
        usernameAttribute: form.usernameAttribute.trim() || null,
        emailAttribute: form.emailAttribute.trim() || null,
        logSources: form.logSources,
        isActive: form.isActive,
        schedule:
          form.schedule.enabled || (isEditing && editingTenant?.schedule) ? form.schedule : null,
      };

      // Omit blank secrets on edit (server also preserves ciphertext on "")
      if (form.serviceAccountJwk.trim()) {
        payload.serviceAccountJwk = form.serviceAccountJwk.trim();
      }
      if (form.logApiSecret.trim()) {
        payload.logApiSecret = form.logApiSecret.trim();
      }

      const url = isEditing ? `/api/tenants/${editingId}` : '/api/tenants';
      const method = isEditing ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = (await res.json().catch(() => ({}))) as {
        tenant?: SerializedTenant;
        error?: string;
      };

      if (!res.ok || !data.tenant) {
        setFormError(data.error ?? 'Unable to save tenant configuration.');
        return;
      }

      const saved = data.tenant;
      if (isEditing) {
        setTenants((prev) => prev.map((item) => (item.id === saved.id ? saved : item)));
        setForm(tenantToFormState(saved));
        setFormStatus(`Updated "${saved.name}". Existing secrets were preserved unless replaced.`);
      } else {
        setTenants((prev) => [...prev, saved].sort((a, b) => a.name.localeCompare(b.name)));
        setForm(createEmptyFormState());
        setFormStatus(`Added tenant "${saved.name}" with encrypted credentials.`);
      }
      setShowLogSecret(false);
    } catch {
      setFormError('Network error while saving tenant settings.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTestConnection(tenant: SerializedTenant) {
    setListError(null);
    setTestingId(tenant.id);
    try {
      const res = await fetch(`/api/tenants/${tenant.id}/test`, { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as Partial<TenantTestResult> & {
        error?: string;
      };

      if (!res.ok) {
        setTestResults((prev) => ({
          ...prev,
          [tenant.id]: {
            reachable: false,
            status: 'error',
            httpStatus: res.status,
            latencyMs: 0,
            message: data.error ?? 'Connectivity check failed.',
          },
        }));
        return;
      }

      setTestResults((prev) => ({
        ...prev,
        [tenant.id]: {
          reachable: Boolean(data.reachable),
          status: data.status ?? 'error',
          httpStatus: data.httpStatus ?? null,
          latencyMs: data.latencyMs ?? 0,
          message: data.message ?? 'Connectivity test completed.',
        },
      }));
    } catch {
      setTestResults((prev) => ({
        ...prev,
        [tenant.id]: {
          reachable: false,
          status: 'error',
          httpStatus: null,
          latencyMs: 0,
          message: 'Network error while testing tenant connection.',
        },
      }));
    } finally {
      setTestingId(null);
    }
  }

  async function handleToggleActive(tenant: SerializedTenant) {
    setListError(null);
    setTogglingId(tenant.id);
    try {
      const result = await performToggleTenantActive(tenant);
      if (result.ok) {
        const updated = result.tenant;
        setTenants((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        if (editingId === updated.id) {
          setForm((prev) => ({ ...prev, isActive: updated.isActive }));
        }
      } else {
        setListError(result.error);
      }
    } finally {
      setTogglingId(null);
    }
  }

  function openDeleteDialog(tenant: SerializedTenant) {
    setDeleteError(null);
    setListError(null);
    setDeleteTarget(tenant);
    deleteDialogRef.current?.showModal();
  }

  function closeDeleteDialog() {
    if (deleteDialogRef.current) {
      deleteDialogRef.current.returnValue = '';
      deleteDialogRef.current.close();
    }
    setDeleteError(null);
    setDeleteTarget(null);
  }

  async function confirmDeleteTenant() {
    if (!deleteTarget) return;
    setDeleteError(null);
    setDeleting(true);
    try {
      const result = await performDeleteTenant(deleteTarget);
      if (result.ok) {
        setTenants((prev) => prev.filter((t) => t.id !== result.deletedId));
        if (editingId === result.deletedId) {
          startCreate();
        }
        closeDeleteDialog();
      } else {
        setDeleteError(result.error);
      }
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
      <section aria-labelledby="configured-tenants-heading" className="lg:col-span-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2
            id="configured-tenants-heading"
            className="text-lg font-semibold text-slate-900 dark:text-slate-100"
          >
            Configured Tenants ({tenants.length})
          </h2>
          {isEditing ? (
            <button
              type="button"
              onClick={startCreate}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New Tenant</span>
            </button>
          ) : null}
        </div>

        {listError ? (
          <div
            role="alert"
            className="mb-4 flex items-start justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{listError}</span>
            </div>
            <button
              type="button"
              onClick={() => setListError(null)}
              className="shrink-0 text-xs font-medium underline underline-offset-2 hover:text-red-900 dark:hover:text-red-200"
            >
              Dismiss
            </button>
          </div>
        ) : null}

        {tenants.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center dark:border-slate-700 dark:bg-slate-900">
            <Server className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-slate-700 dark:text-slate-300">
              No AIC tenants configured yet.
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Add an AIC tenant using the form to begin querying authentication journeys and
              logs.
            </p>
          </div>
        ) : (
          <ul className="flex flex-col gap-4">
            {tenants.map((tenant) => {
              const evalResult = evaluateTenantSchedule(
                tenant.schedule,
                tenant.isActive,
                nowDate,
              );
              const testResult = testResults[tenant.id];
              const isSelected = editingId === tenant.id;

              return (
                <li
                  key={tenant.id}
                  className={`rounded-xl border bg-white p-4 shadow-sm transition-colors dark:bg-slate-900 ${
                    isSelected
                      ? 'border-blue-500 ring-2 ring-blue-500/20 dark:border-blue-400'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-semibold text-slate-900 dark:text-slate-100">
                        {tenant.name}
                      </h3>
                      <p className="mt-0.5 truncate font-mono text-xs text-slate-600 dark:text-slate-400">
                        {tenant.fqdn} · realm:{tenant.realm}
                        {tenant.additionalRealms && tenant.additionalRealms.length > 0
                          ? ` (+${tenant.additionalRealms.join(', ')})`
                          : ''}
                      </p>
                    </div>
                    <ScheduleBadge evaluation={evalResult} />
                  </div>

                  {evalResult.detail ? (
                    <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                      {evalResult.detail}
                    </p>
                  ) : null}

                  <div className="mt-3 flex flex-wrap gap-2 text-xs">
                    <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      <Lock className="h-3 w-3" aria-hidden="true" />
                      JWK: {tenant.hasServiceAccountJwk ? 'Encrypted' : 'Missing'}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      <Lock className="h-3 w-3" aria-hidden="true" />
                      Log Secret: {tenant.hasLogApiSecret ? 'Encrypted' : 'Missing'}
                    </span>
                    {resolveTenantLogSources(tenant.logSources).map((source) => {
                      const cat = getLogSourceCategory(source);
                      const badgeStyle =
                        cat === 'idm'
                          ? 'bg-teal-50 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300'
                          : cat === 'platform'
                            ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            : cat === 'ws'
                              ? 'bg-violet-50 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300'
                              : 'bg-blue-50 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300';
                      return (
                        <span
                          key={source}
                          className={`inline-flex items-center rounded-md px-2 py-1 font-mono text-[11px] font-medium ${badgeStyle}`}
                        >
                          {source}
                        </span>
                      );
                    })}
                  </div>

                  {testResult ? (
                    <div
                      role="status"
                      className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
                        testResult.status === 'reachable'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : testResult.status === 'asleep_or_warming'
                            ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-200'
                            : 'border-red-200 bg-red-50 text-red-800 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300'
                      }`}
                    >
                      <p className="font-medium">{testResult.message}</p>
                      <p className="mt-0.5 opacity-80">
                        {testResult.httpStatus !== null ? `HTTP ${testResult.httpStatus} · ` : ''}
                        {testResult.latencyMs}ms
                      </p>
                    </div>
                  ) : null}

                  <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => handleTestConnection(tenant)}
                      disabled={testingId === tenant.id}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {testingId === tenant.id ? 'Testing…' : 'Test Connection'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => startEdit(tenant)}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleActive(tenant)}
                      disabled={togglingId === tenant.id}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{tenant.isActive ? 'Pause' : 'Activate'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openDeleteDialog(tenant)}
                      className="ml-auto inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 transition-colors hover:bg-red-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Delete</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section
        aria-labelledby="tenant-form-heading"
        className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-7"
      >
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4 dark:border-slate-800">
          <div>
            <h2
              id="tenant-form-heading"
              className="text-lg font-semibold text-slate-900 dark:text-slate-100"
            >
              {isEditing ? `Edit Tenant: ${editingTenant?.name ?? ''}` : 'Add AIC Tenant'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Credentials are encrypted server-side with AES-256-GCM and never returned to the
              browser.
            </p>
          </div>
          <ScheduleBadge evaluation={draftScheduleEval} />
        </div>

        <form
          onSubmit={handleSubmit}
          aria-labelledby="tenant-form-heading"
          noValidate
          className="flex flex-col gap-6"
        >
          {formError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          ) : null}

          {formStatus ? (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/50 dark:text-emerald-300"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{formStatus}</span>
            </div>
          ) : null}

          <fieldset className="flex flex-col gap-4">
            <legend className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Connection &amp; Write-Only Credentials
            </legend>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="tenant-name" className="text-sm font-medium">
                Display name <span aria-hidden="true" className="text-red-600">*</span>
              </label>
              <input
                ref={nameInputRef}
                id="tenant-name"
                name="name"
                type="text"
                required
                value={form.name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder="e.g., Chico Dev Tenant"
                className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <label htmlFor="tenant-fqdn" className="text-sm font-medium">
                  Tenant FQDN <span aria-hidden="true" className="text-red-600">*</span>
                </label>
                <input
                  id="tenant-fqdn"
                  name="fqdn"
                  type="text"
                  required
                  value={form.fqdn}
                  onChange={(e) => setForm((prev) => ({ ...prev, fqdn: e.target.value }))}
                  placeholder="openam-chico.forgeblocks.com"
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  aria-describedby="tenant-fqdn-hint"
                  className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
                <span id="tenant-fqdn-hint" className="text-xs text-slate-500 dark:text-slate-400">
                  HTTPS public hostname only (SSRF guard blocks private, loopback, and metadata IPs).
                </span>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="tenant-realm" className="text-sm font-medium">
                  Realm <span aria-hidden="true" className="text-red-600">*</span>
                </label>
                <input
                  id="tenant-realm"
                  name="realm"
                  type="text"
                  required
                  value={form.realm}
                  onChange={(e) => setForm((prev) => ({ ...prev, realm: e.target.value }))}
                  placeholder="alpha"
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="tenant-additional-realms" className="text-sm font-medium">
                Additional Realms{' '}
                <span className="text-xs font-normal text-slate-500">
                  (optional, comma-separated)
                </span>
              </label>
              <input
                id="tenant-additional-realms"
                name="additionalRealmsText"
                type="text"
                value={form.additionalRealmsText}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, additionalRealmsText: e.target.value }))
                }
                placeholder="bravo, root"
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="tenant-sa-id" className="text-sm font-medium">
                Service Account ID <span aria-hidden="true" className="text-red-600">*</span>
              </label>
              <input
                id="tenant-sa-id"
                name="serviceAccountId"
                type="text"
                required
                value={form.serviceAccountId}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, serviceAccountId: e.target.value }))
                }
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="tenant-sa-jwk" className="text-sm font-medium">
                Service Account Private JWK{' '}
                {isEditing ? null : <span aria-hidden="true" className="text-red-600">*</span>}
              </label>
              <textarea
                id="tenant-sa-jwk"
                name="serviceAccountJwk"
                rows={4}
                required={!isEditing}
                value={form.serviceAccountJwk}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, serviceAccountJwk: e.target.value }))
                }
                placeholder={
                  isEditing
                    ? 'Leave blank to keep existing encrypted JWK'
                    : '{"kty":"RSA","kid":"...","d":"..."}'
                }
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                aria-describedby="tenant-sa-jwk-hint"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-mono text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <span id="tenant-sa-jwk-hint" className="text-xs text-slate-500 dark:text-slate-400">
                {isEditing
                  ? 'Write-only. Leave blank when editing to preserve the previously stored JWK.'
                  : 'Requires fr:am:* and fr:idm:* read scopes.'}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="tenant-log-key" className="text-sm font-medium">
                  Log API Key <span aria-hidden="true" className="text-red-600">*</span>
                </label>
                <input
                  id="tenant-log-key"
                  name="logApiKey"
                  type="text"
                  required
                  value={form.logApiKey}
                  onChange={(e) => setForm((prev) => ({ ...prev, logApiKey: e.target.value }))}
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="tenant-log-secret" className="text-sm font-medium">
                  Log API Secret{' '}
                  {isEditing ? null : <span aria-hidden="true" className="text-red-600">*</span>}
                </label>
                <div className="relative">
                  <input
                    id="tenant-log-secret"
                    name="logApiSecret"
                    type={showLogSecret ? 'text' : 'password'}
                    required={!isEditing}
                    value={form.logApiSecret}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, logApiSecret: e.target.value }))
                    }
                    placeholder={isEditing ? 'Leave blank to keep stored secret' : ''}
                    autoComplete="off"
                    aria-describedby="tenant-log-secret-hint"
                    className="min-h-12 w-full rounded-lg border border-slate-300 bg-white py-2 pr-12 pl-3 font-mono text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    aria-pressed={showLogSecret}
                    aria-label={showLogSecret ? 'Hide log API secret' : 'Show log API secret'}
                    onClick={() => setShowLogSecret((prev) => !prev)}
                    className="absolute inset-y-1 right-1 flex w-10 items-center justify-center rounded-md text-slate-500 hover:text-slate-800 focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-slate-400 dark:hover:text-slate-200"
                  >
                    {showLogSecret ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                <span
                  id="tenant-log-secret-hint"
                  className="text-xs text-slate-500 dark:text-slate-400"
                >
                  {isEditing
                    ? 'Write-only. Leave blank to keep existing encrypted secret.'
                    : 'Used as x-api-secret for /monitoring/logs.'}
                </span>
              </div>
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-3 border-t border-slate-100 pt-5 dark:border-slate-800">
            <legend className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Correlated Debug Log Sources
            </legend>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              <code className="font-mono">am-authentication</code> is always queried to reconstruct
              journey steps. Choose which debug streams are pulled in Pass 2 for errors and
              execution context.
            </p>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {DEBUG_LOG_SOURCE_OPTIONS.filter((opt) => opt.tier === 'primary').map((opt) => {
                const checked = form.logSources.includes(opt.id);
                return (
                  <label
                    key={opt.id}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${
                      checked
                        ? opt.category === 'idm'
                          ? 'border-teal-500 bg-teal-50/70 dark:border-teal-600 dark:bg-teal-950/30'
                          : 'border-blue-500 bg-blue-50/70 dark:border-blue-600 dark:bg-blue-950/30'
                        : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950/40 dark:hover:bg-slate-900'
                    }`}
                  >
                    <input
                      type="checkbox"
                      name={`logSource-${opt.id}`}
                      checked={checked}
                      onChange={() => toggleLogSource(opt.id)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-blue-600"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {opt.shortLabel}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                        {opt.description}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>

            <details className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/50">
              <summary className="cursor-pointer text-xs font-medium text-slate-700 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100">
                All {ALLOWED_DEBUG_LOG_SOURCES.length} AIC log sources — optional specific sources (
                {
                  form.logSources.filter(
                    (s) => s !== 'am-everything' && s !== 'idm-everything',
                  ).length
                }{' '}
                extra selected)
              </summary>
              <div className="mt-3 space-y-4">
                {(form.logSources.length !== 1 || !form.logSources.includes('am-everything')) ? (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          logSources: [...DEFAULT_DEBUG_LOG_SOURCES],
                        }))
                      }
                      className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-300"
                    >
                      Reset to default (am-everything)
                    </button>
                  </div>
                ) : null}

                {(['am', 'idm', 'platform', 'ws'] as DebugLogSourceCategory[]).map((category) => {
                  const opts = DEBUG_LOG_SOURCE_OPTIONS.filter(
                    (opt) => opt.tier === 'advanced' && opt.category === category,
                  );
                  if (opts.length === 0) return null;
                  return (
                    <div key={category} className="space-y-2">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {DEBUG_LOG_SOURCE_CATEGORY_LABELS[category]}
                      </h4>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {opts.map((opt) => {
                          const checked = form.logSources.includes(opt.id);
                          return (
                            <label
                              key={opt.id}
                              className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                            >
                              <input
                                type="checkbox"
                                name={`logSource-${opt.id}`}
                                checked={checked}
                                onChange={() => toggleLogSource(opt.id)}
                                className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-blue-600"
                              />
                              <div>
                                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                                  {opt.shortLabel}
                                </span>
                                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                  {opt.description}
                                </p>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </details>

            {form.logSources.length === 0 ? (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                No debug log sources selected. Runs will still reconstruct steps from{' '}
                <code className="font-mono">am-authentication</code>, without Pass 2 debug logs.
              </p>
            ) : null}
          </fieldset>

          <fieldset className="flex flex-col gap-4 border-t border-slate-100 pt-5 dark:border-slate-800">
            <legend className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              IDM Schema Overrides (Optional)
            </legend>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="tenant-managed-object" className="text-sm font-medium">
                  Managed User Object
                </label>
                <input
                  id="tenant-managed-object"
                  name="managedUserObject"
                  type="text"
                  value={form.managedUserObject}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, managedUserObject: e.target.value }))
                  }
                  placeholder={`${form.realm || 'alpha'}_user`}
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="tenant-username-attr" className="text-sm font-medium">
                  Username Attribute
                </label>
                <input
                  id="tenant-username-attr"
                  name="usernameAttribute"
                  type="text"
                  value={form.usernameAttribute}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, usernameAttribute: e.target.value }))
                  }
                  placeholder="userName"
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="tenant-email-attr" className="text-sm font-medium">
                  Email Attribute
                </label>
                <input
                  id="tenant-email-attr"
                  name="emailAttribute"
                  type="text"
                  value={form.emailAttribute}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, emailAttribute: e.target.value }))
                  }
                  placeholder="mail"
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-base text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-3 border-t border-slate-100 pt-5 dark:border-slate-800">
            <legend className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Correlated Debug Log Sources
            </legend>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              <code className="font-mono">am-authentication</code> is always queried to reconstruct
              journey steps. Choose which debug streams are pulled in Pass 2 for errors and
              execution context.
            </p>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {DEBUG_LOG_SOURCE_OPTIONS.filter((opt) => opt.tier === 'primary').map((opt) => {
                const checked = form.logSources.includes(opt.id);
                return (
                  <label
                    key={opt.id}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${
                      checked
                        ? opt.category === 'idm'
                          ? 'border-teal-500 bg-teal-50/70 dark:border-teal-600 dark:bg-teal-950/30'
                          : 'border-blue-500 bg-blue-50/70 dark:border-blue-600 dark:bg-blue-950/30'
                        : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-950/40 dark:hover:bg-slate-900'
                    }`}
                  >
                    <input
                      type="checkbox"
                      name={`logSource-${opt.id}`}
                      checked={checked}
                      onChange={() => toggleLogSource(opt.id)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-blue-600"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {opt.shortLabel}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                        {opt.description}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>

            <details className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/50">
              <summary className="cursor-pointer text-xs font-medium text-slate-700 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100">
                All {ALLOWED_DEBUG_LOG_SOURCES.length} AIC log sources — optional specific sources (
                {
                  form.logSources.filter(
                    (s) => s !== 'am-everything' && s !== 'idm-everything',
                  ).length
                }{' '}
                extra selected)
              </summary>
              <div className="mt-3 space-y-4">
                {(form.logSources.length !== 1 || !form.logSources.includes('am-everything')) ? (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() =>
                        setForm((prev) => ({
                          ...prev,
                          logSources: [...DEFAULT_DEBUG_LOG_SOURCES],
                        }))
                      }
                      className="text-xs font-medium text-blue-700 hover:underline dark:text-blue-300"
                    >
                      Reset to default (am-everything)
                    </button>
                  </div>
                ) : null}

                {(['am', 'idm', 'platform', 'ws'] as DebugLogSourceCategory[]).map((category) => {
                  const opts = DEBUG_LOG_SOURCE_OPTIONS.filter(
                    (opt) => opt.tier === 'advanced' && opt.category === category,
                  );
                  if (opts.length === 0) return null;
                  return (
                    <div key={category} className="space-y-2">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {DEBUG_LOG_SOURCE_CATEGORY_LABELS[category]}
                      </h4>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {opts.map((opt) => {
                          const checked = form.logSources.includes(opt.id);
                          return (
                            <label
                              key={opt.id}
                              className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                            >
                              <input
                                type="checkbox"
                                name={`logSource-${opt.id}`}
                                checked={checked}
                                onChange={() => toggleLogSource(opt.id)}
                                className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-blue-600"
                              />
                              <div>
                                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                                  {opt.shortLabel}
                                </span>
                                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                  {opt.description}
                                </p>
                              </div>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            </details>

            {form.logSources.length === 0 ? (
              <p className="text-xs text-amber-700 dark:text-amber-300">
                No debug log sources selected. Runs will still reconstruct steps from{' '}
                <code className="font-mono">am-authentication</code>, without Pass 2 debug logs.
              </p>
            ) : null}
          </fieldset>

          <fieldset className="flex flex-col gap-4 border-t border-slate-100 pt-5 dark:border-slate-800">
            <legend className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Tenant Active State &amp; Dev-Tenant Scheduling
            </legend>

            <label className="inline-flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium text-slate-800 dark:text-slate-200">
              <input
                type="checkbox"
                name="isActive"
                checked={form.isActive}
                onChange={(e) => setForm((prev) => ({ ...prev, isActive: e.target.checked }))}
                className="h-5 w-5 rounded border-slate-300 accent-blue-600"
              />
              <span>Tenant Active (uncheck to pause live AIC requests while keeping cached trees)</span>
            </label>

            <label className="inline-flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium text-slate-800 dark:text-slate-200">
              <input
                type="checkbox"
                name="scheduleEnabled"
                checked={form.schedule.enabled}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    schedule: { ...prev.schedule, enabled: e.target.checked },
                  }))
                }
                className="h-5 w-5 rounded border-slate-300 accent-blue-600"
              />
              <span>
                Enable Tenant Scheduling Awareness (mirrors AIC dev tenant spin-up /
                spin-down window; computed locally with zero background polling)
              </span>
            </label>

            {form.schedule.enabled ? (
              <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="flex flex-wrap gap-6">
                  <label className="inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-sm text-slate-800 dark:text-slate-200">
                    <input
                      type="checkbox"
                      name="onlySpinDown"
                      checked={form.schedule.onlySpinDown}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          schedule: { ...prev.schedule, onlySpinDown: e.target.checked },
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 accent-blue-600"
                    />
                    <span>Only spin down (no auto spin-up window)</span>
                  </label>

                  <label className="inline-flex min-h-10 cursor-pointer items-center gap-2.5 text-sm text-slate-800 dark:text-slate-200">
                    <input
                      type="checkbox"
                      name="idleSleep"
                      checked={form.schedule.idleSleep}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          schedule: { ...prev.schedule, idleSleep: e.target.checked },
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 accent-blue-600"
                    />
                    <span>Idle sleep enabled</span>
                  </label>
                </div>

                <div>
                  <span className="mb-2 block text-sm font-medium text-slate-800 dark:text-slate-200">
                    Active Weekdays
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {WEEKDAY_OPTIONS.map((day) => {
                      const checked = form.schedule.weekdays.includes(day.value);
                      return (
                        <label
                          key={day.value}
                          className={`inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                            checked
                              ? 'border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-200'
                              : 'border-slate-300 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleWeekday('weekdays', day.value)}
                            aria-label={`Active on ${day.full}`}
                            className="h-4 w-4 accent-blue-600"
                          />
                          <span>{day.short}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="schedule-spin-up" className="text-sm font-medium">
                      Spin-Up Time
                    </label>
                    <input
                      id="schedule-spin-up"
                      name="spinUpTime"
                      type="time"
                      disabled={form.schedule.onlySpinDown}
                      value={form.schedule.spinUpTime}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          schedule: { ...prev.schedule, spinUpTime: e.target.value },
                        }))
                      }
                      className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="schedule-spin-down" className="text-sm font-medium">
                      Spin-Down Time
                    </label>
                    <input
                      id="schedule-spin-down"
                      name="spinDownTime"
                      type="time"
                      value={form.schedule.spinDownTime}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          schedule: { ...prev.schedule, spinDownTime: e.target.value },
                        }))
                      }
                      className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="schedule-timezone" className="text-sm font-medium">
                      Timezone (IANA)
                    </label>
                    <input
                      id="schedule-timezone"
                      name="timezone"
                      type="text"
                      list="iana-timezone-list"
                      value={form.schedule.timezone}
                      onChange={(e) =>
                        setForm((prev) => ({
                          ...prev,
                          schedule: { ...prev.schedule, timezone: e.target.value },
                        }))
                      }
                      spellCheck={false}
                      autoCapitalize="none"
                      autoCorrect="off"
                      className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                    <datalist id="iana-timezone-list">
                      {COMMON_TIMEZONES.map((tz) => (
                        <option key={tz} value={tz} />
                      ))}
                    </datalist>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="schedule-warmup" className="text-sm font-medium">
                      Warm-Up (min)
                    </label>
                    <input
                      id="schedule-warmup"
                      name="warmupMinutes"
                      type="text"
                      inputMode="numeric"
                      pattern="\d*"
                      value={String(form.schedule.warmupMinutes)}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, '');
                        const parsed = digits ? Math.min(180, Number.parseInt(digits, 10)) : 0;
                        setForm((prev) => ({
                          ...prev,
                          schedule: { ...prev.schedule, warmupMinutes: parsed },
                        }));
                      }}
                      className="min-h-12 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div>
                  <span className="mb-2 block text-sm font-medium text-slate-800 dark:text-slate-200">
                    Weekend Spin-Down Days
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {WEEKDAY_OPTIONS.map((day) => {
                      const checked = form.schedule.weekendSpinDownDays.includes(day.value);
                      return (
                        <label
                          key={day.value}
                          className={`inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                            checked
                              ? 'border-slate-700 bg-slate-200 text-slate-900 dark:border-slate-500 dark:bg-slate-800 dark:text-slate-100'
                              : 'border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-400'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleWeekday('weekendSpinDownDays', day.value)}
                            aria-label={`Weekend spin-down on ${day.full}`}
                            className="h-4 w-4 accent-blue-600"
                          />
                          <span>{day.short}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : null}
          </fieldset>

          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
            {isEditing ? (
              <button
                type="button"
                onClick={startCreate}
                className="min-h-12 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Cancel Edit
              </button>
            ) : null}
            <button
              type="submit"
              disabled={submitting}
              className="min-h-12 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting
                ? isEditing
                  ? 'Saving Changes…'
                  : 'Adding Tenant…'
                : isEditing
                  ? 'Save Tenant Changes'
                  : 'Add Tenant'}
            </button>
          </div>
        </form>
      </section>

      <dialog
        ref={deleteDialogRef}
        aria-labelledby="delete-tenant-title"
        onCancel={(e) => {
          e.preventDefault();
          closeDeleteDialog();
        }}
        className="m-auto w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-slate-900 shadow-xl dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
      >
        <h1 id="delete-tenant-title" className="text-lg font-semibold">
          Delete tenant &ldquo;{deleteTarget?.name ?? ''}&rdquo;?
        </h1>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          This removes the tenant configuration, encrypted credentials, and cached journey graphs for{' '}
          <span className="font-mono">{deleteTarget?.fqdn}</span>. Audit logs remain intact.
        </p>
        {deleteError ? (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{deleteError}</span>
          </div>
        ) : null}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <button
            type="button"
            autoFocus
            onClick={closeDeleteDialog}
            disabled={deleting}
            className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={confirmDeleteTenant}
            disabled={deleting}
            className="min-h-11 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:opacity-60"
          >
            {deleting ? 'Deleting…' : 'Delete Tenant'}
          </button>
        </div>
      </dialog>
    </div>
  );
}
