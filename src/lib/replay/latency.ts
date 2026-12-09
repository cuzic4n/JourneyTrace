import type { JourneyTrace } from '@/lib/logs/provider';

export type LatencyTier = 'fast' | 'moderate' | 'slow' | 'critical';

export interface SlowStepEntry {
  stepArrayIndex: number;
  stepNumber: number;
  nodeId: string;
  displayName: string;
  nodeType: string;
  durationMs: number;
  pctOfTotal: number;
  tier: LatencyTier;
}

export interface TraceLatencyAnalysis {
  totalDurationMs: number;
  maxStepDurationMs: number;
  slowestSteps: SlowStepEntry[];
  nodeMaxDurationMs: Record<string, number>;
  nodeLatencyTier: Record<string, LatencyTier>;
}

export function classifyLatencyTier(durationMs: number): LatencyTier {
  if (durationMs >= 2000) return 'critical';
  if (durationMs >= 500) return 'slow';
  if (durationMs >= 150) return 'moderate';
  return 'fast';
}

export function formatLatencyMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

export function analyzeTraceLatency(
  trace: JourneyTrace | null,
  topN = 5,
): TraceLatencyAnalysis {
  if (!trace || trace.steps.length === 0) {
    return {
      totalDurationMs: 0,
      maxStepDurationMs: 0,
      slowestSteps: [],
      nodeMaxDurationMs: {},
      nodeLatencyTier: {},
    };
  }

  const sumStepDurations = trace.steps.reduce(
    (acc, step) => acc + Math.max(0, step.durationFromPrevMs),
    0,
  );
  const totalDurationMs = Math.max(
    trace.run.durationMs || 0,
    sumStepDurations,
    1,
  );

  const nodeMaxDurationMs: Record<string, number> = {};
  const nodeLatencyTier: Record<string, LatencyTier> = {};
  const entries: SlowStepEntry[] = [];
  let maxStepDurationMs = 0;

  for (let i = 0; i < trace.steps.length; i += 1) {
    const step = trace.steps[i]!;
    const durationMs = Math.max(0, step.durationFromPrevMs);
    if (durationMs > maxStepDurationMs) {
      maxStepDurationMs = durationMs;
    }

    const prevNodeMax = nodeMaxDurationMs[step.nodeId] ?? -1;
    if (durationMs > prevNodeMax) {
      nodeMaxDurationMs[step.nodeId] = durationMs;
      nodeLatencyTier[step.nodeId] = classifyLatencyTier(durationMs);
    }

    if (durationMs > 0) {
      const pctOfTotal = Math.min(100, Math.round((durationMs / totalDurationMs) * 100));
      entries.push({
        stepArrayIndex: i,
        stepNumber: step.index,
        nodeId: step.nodeId,
        displayName: step.displayName,
        nodeType: step.nodeType,
        durationMs,
        pctOfTotal,
        tier: classifyLatencyTier(durationMs),
      });
    }
  }

  entries.sort((a, b) => b.durationMs - a.durationMs || a.stepArrayIndex - b.stepArrayIndex);

  return {
    totalDurationMs: trace.run.durationMs > 0 ? trace.run.durationMs : sumStepDurations,
    maxStepDurationMs,
    slowestSteps: entries.slice(0, Math.max(1, topN)),
    nodeMaxDurationMs,
    nodeLatencyTier,
  };
}
