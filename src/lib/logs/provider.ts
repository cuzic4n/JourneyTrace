import type { UserRole } from '@/db/schema';
import type { DebugLogSource } from './sources';

export type JourneyRunStatus = 'success' | 'failure' | 'abandoned';
export type SearchQueryType = 'auto' | 'user' | 'trackingId' | 'transactionId';

export interface JourneyRunSummary {
  trackingId: string;
  treeName: string;
  principal: string | null;
  startTime: string;
  endTime: string;
  durationMs: number;
  status: JourneyRunStatus;
  lastNodeId: string | null;
  lastNodeDisplayName: string | null;
  transactionIds: string[];
}

export interface CorrelatedDebugLog {
  timestamp: string;
  level: string;
  source: string;
  logSource?: DebugLogSource;
  transactionId: string;
  message: string;
  rawPayload?: unknown;
}

export interface JourneyTraceStep {
  index: number;
  timestamp: string;
  durationFromPrevMs: number;
  nodeId: string;
  displayName: string;
  nodeType: string;
  nodeOutcome: string | null;
  transactionId: string;
  loopCount: number;
  isFailure: boolean;
  debugLogs: CorrelatedDebugLog[];
}

export interface JourneyTrace {
  run: JourneyRunSummary;
  steps: JourneyTraceStep[];
  redactedForRole: UserRole;
  queriedDebugSources?: DebugLogSource[];
}

export interface SearchRunsParams {
  query: string;
  queryType?: SearchQueryType;
  beginTime?: string;
  endTime?: string;
  treeName?: string;
  errorText?: string;
  debugSources?: DebugLogSource[];
  realm?: string;
  limit?: number;
}

export interface GetRunTraceParams {
  trackingId: string;
  role: UserRole;
  beginTime?: string;
  endTime?: string;
  debugSources?: DebugLogSource[];
}

export interface LogProvider {
  searchRuns(params: SearchRunsParams): Promise<JourneyRunSummary[]>;
  getRunTrace(params: GetRunTraceParams): Promise<JourneyTrace>;
}
