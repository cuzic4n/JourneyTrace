'use client';

import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Loader2,
  Play,
  Plus,
  Send,
  Trash2,
} from 'lucide-react';
import type { SafeAlertRule } from '@/lib/alerts/repository';
import type { SerializedTenant } from '@/lib/tenants/client-actions';

interface AlertsSettingsClientProps {
  initialRules: SafeAlertRule[];
  tenants: SerializedTenant[];
}

export function AlertsSettingsClient({
  initialRules,
  tenants,
}: AlertsSettingsClientProps) {
  const liveTenants = tenants.filter((t) => !t.isDemo);
  const [rules, setRules] = useState<SafeAlertRule[]>(initialRules);
  const [name, setName] = useState('');
  const [tenantId, setTenantId] = useState(liveTenants[0]?.id ?? '');
  const [treeName, setTreeName] = useState('');
  const [windowMinutes, setWindowMinutes] = useState(15);
  const [failureRateThresholdPct, setFailureRateThresholdPct] = useState(25);
  const [minRuns, setMinRuns] = useState(5);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyRuleId, setBusyRuleId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const tenantNameById = new Map(liveTenants.map((t) => [t.id, t.name]));

  async function handleCreateRule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    if (!tenantId) {
      setError('Add a live AIC tenant in Tenants before creating an alert rule.');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/alerts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          tenantId,
          name: name.trim(),
          treeName: treeName.trim() || null,
          windowMinutes,
          failureRateThresholdPct,
          minRuns,
          webhookUrl: webhookUrl.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        rule?: SafeAlertRule;
        error?: string;
      };
      if (!res.ok || !data.rule) {
        setError(data.error ?? `Unable to create alert rule (HTTP ${res.status}).`);
        return;
      }
      setRules((prev) => [data.rule!, ...prev]);
      setName('');
      setTreeName('');
      setWebhookUrl('');
      setNotice(`Created alert rule "${data.rule.name}".`);
    } catch {
      setError('Network error while creating alert rule.');
    } finally {
      setSaving(false);
    }
  }

  async function handleEvaluate(rule: SafeAlertRule, forceTest: boolean) {
    setError(null);
    setNotice(null);
    setBusyRuleId(rule.id);
    try {
      const res = await fetch(`/api/alerts/${rule.id}/evaluate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ forceTest }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        rule?: SafeAlertRule;
        evaluation?: { summary: string; triggered: boolean };
        webhookSent?: boolean;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? `Unable to evaluate rule (HTTP ${res.status}).`);
        return;
      }
      if (data.rule) {
        setRules((prev) => prev.map((r) => (r.id === rule.id ? data.rule! : r)));
      }
      setNotice(
        `${data.evaluation?.summary ?? 'Evaluated rule.'}${
          data.webhookSent ? ' Webhook delivered.' : ' Below threshold — webhook not fired.'
        }`,
      );
    } catch {
      setError('Network error while evaluating alert rule.');
    } finally {
      setBusyRuleId(null);
    }
  }

  async function handleDelete(rule: SafeAlertRule) {
    setError(null);
    setNotice(null);
    setBusyRuleId(rule.id);
    try {
      const res = await fetch(`/api/alerts/${rule.id}`, { method: 'DELETE' });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? `Unable to delete alert rule (HTTP ${res.status}).`);
        return;
      }
      setRules((prev) => prev.filter((r) => r.id !== rule.id));
      setNotice(`Deleted alert rule "${rule.name}".`);
    } catch {
      setError('Network error while deleting alert rule.');
    } finally {
      setBusyRuleId(null);
    }
  }

  return (
    <div className="space-y-6">
      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-5">
        <form
          onSubmit={handleCreateRule}
          className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-2"
        >
          <div className="flex items-center gap-2">
            <Plus className="h-4 w-4 text-blue-600" aria-hidden="true" />
            <h2 className="text-base font-semibold">New Failure Spike Rule</h2>
          </div>

          <div>
            <label htmlFor="alert-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Rule Name
            </label>
            <input
              id="alert-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. OrgLogin Failure Spike"
              className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div>
            <label htmlFor="alert-tenant" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Live Tenant
            </label>
            <select
              id="alert-tenant"
              value={tenantId}
              onChange={(e) => setTenantId(e.target.value)}
              className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              {liveTenants.length === 0 ? (
                <option value="">No live tenants configured</option>
              ) : (
                liveTenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} ({t.fqdn})
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label htmlFor="alert-tree" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Journey Filter <span className="text-slate-400">(optional)</span>
            </label>
            <input
              id="alert-tree"
              type="text"
              value={treeName}
              onChange={(e) => setTreeName(e.target.value)}
              placeholder="Leave blank for all journeys"
              className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label htmlFor="alert-window" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Window (m)
              </label>
              <input
                id="alert-window"
                type="number"
                min={5}
                max={1440}
                value={windowMinutes}
                onChange={(e) => setWindowMinutes(Number.parseInt(e.target.value, 10) || 15)}
                className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="alert-threshold" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Failure %
              </label>
              <input
                id="alert-threshold"
                type="number"
                min={1}
                max={100}
                value={failureRateThresholdPct}
                onChange={(e) =>
                  setFailureRateThresholdPct(Number.parseInt(e.target.value, 10) || 25)
                }
                className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <div>
              <label htmlFor="alert-min-runs" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Min Runs
              </label>
              <input
                id="alert-min-runs"
                type="number"
                min={1}
                max={1000}
                value={minRuns}
                onChange={(e) => setMinRuns(Number.parseInt(e.target.value, 10) || 5)}
                className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
          </div>

          <div>
            <label htmlFor="alert-webhook" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Slack / Teams Webhook URL (HTTPS)
            </label>
            <input
              id="alert-webhook"
              type="url"
              required
              value={webhookUrl}
              onChange={(e) => setWebhookUrl(e.target.value)}
              placeholder="https://hooks.slack.com/services/..."
              className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
            />
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              Encrypted at rest with AES-256-GCM; validated against SSRF private IP blocks.
            </p>
          </div>

          <button
            type="submit"
            disabled={saving || liveTenants.length === 0}
            className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Bell className="h-4 w-4" aria-hidden="true" />}
            <span>{saving ? 'Saving Rule…' : 'Save Alert Rule'}</span>
          </button>
        </form>

        <div className="space-y-3 lg:col-span-3">
          {rules.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              No failure spike rules configured yet. Create a rule on the left, then evaluate
              on-demand or wire `/api/alerts/:id/evaluate` into an external cron job.
            </div>
          ) : (
            rules.map((rule) => {
              const busy = busyRuleId === rule.id;
              return (
                <div
                  key={rule.id}
                  className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {rule.name}
                        </h3>
                        <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {tenantNameById.get(rule.tenantId) ?? rule.tenantId}
                        </span>
                        {rule.lastStatus === 'triggered' ? (
                          <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800 dark:border-rose-900 dark:bg-rose-950/60 dark:text-rose-200">
                            Triggered
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                        {rule.treeName ? `Journey: ${rule.treeName}` : 'All journeys'} • Last{' '}
                        {rule.windowMinutes}m • Trigger at &ge; {rule.failureRateThresholdPct}%
                        failures (min {rule.minRuns} runs) • Webhook:{' '}
                        <code className="font-mono">{rule.webhookTargetMasked}</code>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleEvaluate(rule, false)}
                        className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        <Play className="h-3 w-3" aria-hidden="true" />
                        <span>Evaluate Now</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleEvaluate(rule, true)}
                        className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-60 dark:border-blue-900 dark:bg-blue-950/60 dark:text-blue-200"
                      >
                        <Send className="h-3 w-3" aria-hidden="true" />
                        <span>Test Webhook</span>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDelete(rule)}
                        aria-label={`Delete rule ${rule.name}`}
                        className="inline-flex min-h-8 items-center justify-center rounded-lg border border-rose-200 bg-white px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-60 dark:border-rose-900/60 dark:bg-slate-800 dark:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {rule.lastSummary ? (
                    <div className="rounded-lg border border-slate-200/80 bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
                      {rule.lastSummary}
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
