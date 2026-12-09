import { countTraceExceptionLogs, getStepExceptionLogs } from '@/lib/logs/exceptions';
import type { JourneyTrace } from '@/lib/logs/provider';
import { analyzeTraceLatency, formatLatencyMs } from './latency';
import {
  classifyMfaNodeType,
  classifyMfaStepStatus,
  MFA_FACTOR_LABELS,
} from './mfa-correlation';

export interface TicketSummaryInput {
  tenantName: string;
  realm: string;
  trace: JourneyTrace;
  failureTarget?: {
    displayName: string;
    nodeType?: string;
    outcome?: string | null;
    stepIndex: number;
  } | null;
  deepLinkUrl?: string | null;
}

export function buildTicketSummaryMarkdown(input: TicketSummaryInput): string {
  const { tenantName, realm, trace, failureTarget, deepLinkUrl } = input;
  const run = trace.run;
  const lines: string[] = [];

  lines.push(`### JourneyTrace Incident Summary — \`${run.treeName}\``);
  lines.push('');
  lines.push(`- **Tenant / Realm:** ${tenantName} (\`${realm}\`)`);
  lines.push(`- **Status:** \`${run.status.toUpperCase()}\``);
  lines.push(`- **Principal:** \`${run.principal ?? 'unknown'}\``);
  lines.push(`- **Tracking ID:** \`${run.trackingId}\``);
  lines.push(`- **Start Time:** ${run.startTime || 'unknown'}`);
  lines.push(`- **Duration / Steps:** ${formatLatencyMs(run.durationMs)} (${trace.steps.length} steps)`);
  if (deepLinkUrl) {
    lines.push(`- **JourneyTrace Link:** ${deepLinkUrl}`);
  }

  if (failureTarget || run.status === 'failure') {
    lines.push('');
    lines.push('#### Originating Failure');
    if (failureTarget) {
      const stepNum = failureTarget.stepIndex + 1;
      const outcomePart = failureTarget.outcome ? ` → outcome \`${failureTarget.outcome}\`` : '';
      const typePart = failureTarget.nodeType ? ` (\`${failureTarget.nodeType}\`)` : '';
      lines.push(
        `- **Step #${stepNum}:** **${failureTarget.displayName}**${typePart}${outcomePart}`,
      );
    } else if (run.lastNodeDisplayName) {
      lines.push(`- **Last Node:** ${run.lastNodeDisplayName}`);
    } else {
      lines.push('- Journey ended with failure.');
    }
  }

  const exceptionSummary = countTraceExceptionLogs(trace);
  if (exceptionSummary.totalExceptions > 0) {
    lines.push('');
    lines.push(
      `#### Runtime Exceptions (${exceptionSummary.totalExceptions} across ${exceptionSummary.affectedSteps.length} step${exceptionSummary.affectedSteps.length === 1 ? '' : 's'})`,
    );
    for (const step of exceptionSummary.affectedSteps.slice(0, 3)) {
      const sample = getStepExceptionLogs(step)[0];
      const msg = sample?.message ? ` — ${sample.message.slice(0, 180).replace(/\s+/g, ' ').trim()}` : '';
      lines.push(`- **Step #${step.index} (${step.displayName}):** \`${sample?.level ?? 'ERROR'}\`${msg}`);
    }
  }

  const mfaLines: string[] = [];
  for (const step of trace.steps) {
    const classified = classifyMfaNodeType(step.nodeType);
    if (!classified) continue;
    const stepStatus = classifyMfaStepStatus(step);
    const outcome = step.nodeOutcome ?? stepStatus;
    mfaLines.push(
      `- **Step #${step.index} (${MFA_FACTOR_LABELS[classified.factor]}):** ${step.displayName} → \`${outcome}\` (${stepStatus})`,
    );
  }
  if (mfaLines.length > 0) {
    lines.push('');
    lines.push('#### MFA Activity');
    lines.push(...mfaLines);
  }

  const latency = analyzeTraceLatency(trace, 3);
  if (latency.slowestSteps.length > 0) {
    lines.push('');
    lines.push('#### Top Latency Contributors');
    for (const entry of latency.slowestSteps) {
      lines.push(
        `- **Step #${entry.stepNumber} (${entry.displayName}):** +${formatLatencyMs(entry.durationMs)} (${entry.pctOfTotal}%)`,
      );
    }
  }

  return lines.join('\n');
}
