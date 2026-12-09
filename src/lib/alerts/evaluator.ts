import type { JourneyRunSummary } from '@/lib/logs/provider';
import { validateOutboundHttpsUrl } from '@/lib/security/ssrf';
import type { ValidateTenantFqdnOptions } from '@/lib/security/ssrf';

export interface AlertEvaluationRule {
  id: string;
  name: string;
  tenantName?: string;
  treeName: string | null;
  windowMinutes: number;
  failureRateThresholdPct: number;
  minRuns: number;
}

export interface AlertWebhookPayload {
  text: string;
  ruleId: string;
  ruleName: string;
  tenantName?: string;
  treeName: string | null;
  windowMinutes: number;
  totalRuns: number;
  failedRuns: number;
  abandonedRuns: number;
  failureRatePct: number;
  thresholdPct: number;
  minRuns: number;
  isTest: boolean;
  evaluatedAt: string;
  sampleFailedTrackingIds: string[];
}

export interface AlertEvaluationResult {
  totalRuns: number;
  failedRuns: number;
  abandonedRuns: number;
  failureRatePct: number;
  triggered: boolean;
  summary: string;
  webhookPayload: AlertWebhookPayload;
}

export function evaluateAlertRuns(
  rule: AlertEvaluationRule,
  runs: JourneyRunSummary[],
  opts?: { isTest?: boolean; now?: Date },
): AlertEvaluationResult {
  const scopedRuns = rule.treeName?.trim()
    ? runs.filter((run) => run.treeName === rule.treeName?.trim())
    : runs;

  const totalRuns = scopedRuns.length;
  const failedItems = scopedRuns.filter((r) => r.status === 'failure');
  const failedRuns = failedItems.length;
  const abandonedRuns = scopedRuns.filter((r) => r.status === 'abandoned').length;
  const failureRatePct =
    totalRuns > 0 ? Math.round((failedRuns / totalRuns) * 100) : 0;

  const triggered =
    totalRuns >= rule.minRuns && failureRatePct >= rule.failureRateThresholdPct;

  const scopeLabel = rule.treeName?.trim() || 'all journeys';
  const summary = triggered
    ? `ALERT: "${rule.name}" (${scopeLabel}) reached ${failureRatePct}% failure (${failedRuns}/${totalRuns} runs in ${rule.windowMinutes}m; threshold ${rule.failureRateThresholdPct}%).`
    : `OK: "${rule.name}" (${scopeLabel}) saw ${failedRuns}/${totalRuns} failures (${failureRatePct}%) in ${rule.windowMinutes}m (threshold ${rule.failureRateThresholdPct}%, min ${rule.minRuns} runs).`;

  const headerPrefix = opts?.isTest ? '[JourneyTrace Test Alert]' : '[JourneyTrace Spike Alert]';
  const tenantPart = rule.tenantName ? ` on ${rule.tenantName}` : '';
  const text = `${headerPrefix} ${rule.name}${tenantPart} (${scopeLabel}): ${failedRuns}/${totalRuns} runs failed (${failureRatePct}% over last ${rule.windowMinutes}m; threshold ${rule.failureRateThresholdPct}%).`;

  return {
    totalRuns,
    failedRuns,
    abandonedRuns,
    failureRatePct,
    triggered,
    summary,
    webhookPayload: {
      text,
      ruleId: rule.id,
      ruleName: rule.name,
      ...(rule.tenantName ? { tenantName: rule.tenantName } : {}),
      treeName: rule.treeName,
      windowMinutes: rule.windowMinutes,
      totalRuns,
      failedRuns,
      abandonedRuns,
      failureRatePct,
      thresholdPct: rule.failureRateThresholdPct,
      minRuns: rule.minRuns,
      isTest: Boolean(opts?.isTest),
      evaluatedAt: (opts?.now ?? new Date()).toISOString(),
      sampleFailedTrackingIds: failedItems.slice(0, 5).map((r) => r.trackingId),
    },
  };
}

export async function dispatchAlertWebhook(
  webhookUrl: string,
  payload: AlertWebhookPayload,
  opts?: { fetchImpl?: typeof fetch; ssrfOpts?: ValidateTenantFqdnOptions },
): Promise<{ delivered: boolean; status: number }> {
  const validated = await validateOutboundHttpsUrl(webhookUrl, opts?.ssrfOpts);
  const fetchFn = opts?.fetchImpl ?? fetch;

  const res = await fetchFn(validated.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10_000),
  });

  if (!res.ok) {
    throw new Error(`Webhook endpoint returned HTTP ${res.status}`);
  }

  return { delivered: true, status: res.status };
}
