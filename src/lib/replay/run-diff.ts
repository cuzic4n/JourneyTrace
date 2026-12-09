import { getStepExceptionLogs } from '@/lib/logs/exceptions';
import type { JourneyTrace, JourneyTraceStep } from '@/lib/logs/provider';

export type StepDiffKind =
  | 'same'
  | 'outcome_changed'
  | 'diverged'
  | 'only_baseline'
  | 'only_target';

export interface RunDiffRow {
  index: number;
  kind: StepDiffKind;
  baseline: JourneyTraceStep | null;
  target: JourneyTraceStep | null;
  durationDeltaMs: number | null;
  baselineExceptions: number;
  targetExceptions: number;
}

export interface JourneyTraceDiff {
  sameTree: boolean;
  durationDeltaMs: number;
  stepCountDelta: number;
  exceptionCountDelta: number;
  firstDivergenceIndex: number | null;
  firstDivergenceSummary: string | null;
  rows: RunDiffRow[];
}

function summarizeStepLabel(step: JourneyTraceStep): string {
  const outcome = step.nodeOutcome ? ` (${step.nodeOutcome})` : '';
  return `${step.displayName}${outcome}`;
}

export function compareJourneyTraces(
  baseline: JourneyTrace,
  target: JourneyTrace,
): JourneyTraceDiff {
  const sameTree = baseline.run.treeName === target.run.treeName;
  const maxSteps = Math.max(baseline.steps.length, target.steps.length);
  const rows: RunDiffRow[] = [];

  let firstDivergenceIndex: number | null = null;
  let firstDivergenceSummary: string | null = null;
  let baselineTotalEx = 0;
  let targetTotalEx = 0;

  for (let i = 0; i < maxSteps; i += 1) {
    const b = baseline.steps[i] ?? null;
    const t = target.steps[i] ?? null;
    const bEx = b ? getStepExceptionLogs(b).length : 0;
    const tEx = t ? getStepExceptionLogs(t).length : 0;
    baselineTotalEx += bEx;
    targetTotalEx += tEx;

    let kind: StepDiffKind;
    if (b && !t) {
      kind = 'only_baseline';
    } else if (!b && t) {
      kind = 'only_target';
    } else if (b && t) {
      const sameNode = b.nodeId === t.nodeId && b.nodeType === t.nodeType;
      const sameOutcome =
        (b.nodeOutcome ?? '') === (t.nodeOutcome ?? '') && b.isFailure === t.isFailure;
      if (!sameNode) {
        kind = 'diverged';
      } else if (!sameOutcome || (bEx > 0) !== (tEx > 0)) {
        kind = 'outcome_changed';
      } else {
        kind = 'same';
      }
    } else {
      kind = 'same';
    }

    if (firstDivergenceIndex === null && kind !== 'same') {
      firstDivergenceIndex = i;
      const stepNum = i + 1;
      if (kind === 'outcome_changed' && b && t) {
        firstDivergenceSummary = `Diverged at Step #${stepNum}: "${b.displayName}" returned "${b.nodeOutcome ?? (b.isFailure ? 'failure' : 'none')}" in Run A vs "${t.nodeOutcome ?? (t.isFailure ? 'failure' : 'none')}" in Run B.`;
      } else if (kind === 'diverged' && b && t) {
        firstDivergenceSummary = `Path split at Step #${stepNum}: Run A executed ${summarizeStepLabel(b)}, whereas Run B executed ${summarizeStepLabel(t)}.`;
      } else if (kind === 'only_baseline' && b) {
        firstDivergenceSummary = `Run B ended earlier — Run A continued at Step #${stepNum} with ${summarizeStepLabel(b)}.`;
      } else if (kind === 'only_target' && t) {
        firstDivergenceSummary = `Run A ended earlier — Run B continued at Step #${stepNum} with ${summarizeStepLabel(t)}.`;
      }
    }

    const durationDeltaMs =
      b && t ? t.durationFromPrevMs - b.durationFromPrevMs : null;

    rows.push({
      index: i,
      kind,
      baseline: b,
      target: t,
      durationDeltaMs,
      baselineExceptions: bEx,
      targetExceptions: tEx,
    });
  }

  return {
    sameTree,
    durationDeltaMs: target.run.durationMs - baseline.run.durationMs,
    stepCountDelta: target.steps.length - baseline.steps.length,
    exceptionCountDelta: targetTotalEx - baselineTotalEx,
    firstDivergenceIndex,
    firstDivergenceSummary,
    rows,
  };
}
