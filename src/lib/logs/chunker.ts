import { HttpRequestError } from '@/lib/auth/rbac';

export const MAX_LOG_CHUNK_MS = 24 * 60 * 60 * 1000;
export const MAX_LOG_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export type TimeWindowPreset = '1h' | '6h' | '24h' | '72h' | '7d';

const PRESET_DURATIONS_MS: Record<TimeWindowPreset, number> = {
  '1h': 1 * 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '72h': 72 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
};

export interface TimeWindowChunk {
  beginTime: string;
  endTime: string;
}

function toEpochMs(value: Date | string | number, label: string): number {
  if (value instanceof Date) {
    const ms = value.getTime();
    if (!Number.isFinite(ms)) {
      throw new HttpRequestError(400, `Invalid ${label}`, 'INVALID_TIME_WINDOW');
    }
    return ms;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new HttpRequestError(400, `Invalid ${label}`, 'INVALID_TIME_WINDOW');
    }
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      throw new HttpRequestError(400, `${label} is required`, 'INVALID_TIME_WINDOW');
    }
    const parsed = Date.parse(trimmed);
    if (!Number.isFinite(parsed)) {
      throw new HttpRequestError(400, `Invalid ${label}`, 'INVALID_TIME_WINDOW');
    }
    return parsed;
  }
  throw new HttpRequestError(400, `Invalid ${label}`, 'INVALID_TIME_WINDOW');
}

/**
 * Splits `[beginTime, endTime]` into contiguous `<= 24h` ISO-8601 intervals for PingOne AIC
 * `/monitoring/logs`, rejecting ranges exceeding 7 days (168 hours).
 */
export function chunkTimeWindow(
  beginTime: Date | string | number,
  endTime: Date | string | number,
): TimeWindowChunk[] {
  const beginMs = toEpochMs(beginTime, 'beginTime');
  const endMs = toEpochMs(endTime, 'endTime');

  if (endMs <= beginMs) {
    throw new HttpRequestError(400, 'endTime must be after beginTime', 'INVALID_TIME_WINDOW');
  }

  if (endMs - beginMs > MAX_LOG_WINDOW_MS) {
    throw new HttpRequestError(
      400,
      'Search time window cannot exceed 7 days (168 hours)',
      'TIME_WINDOW_TOO_LARGE',
    );
  }

  const chunks: TimeWindowChunk[] = [];
  let cursor = beginMs;
  while (cursor < endMs) {
    const next = Math.min(cursor + MAX_LOG_CHUNK_MS, endMs);
    chunks.push({
      beginTime: new Date(cursor).toISOString(),
      endTime: new Date(next).toISOString(),
    });
    cursor = next;
  }
  return chunks;
}

/**
 * Resolves a preset or explicit `[beginTime, endTime]` window (defaulting to the last 24h)
 * and splits it into validated `<= 24h` chunks.
 */
export function resolveTimeWindow(input?: {
  preset?: TimeWindowPreset;
  beginTime?: string;
  endTime?: string;
  now?: Date;
}): { beginTime: string; endTime: string; chunks: TimeWindowChunk[] } {
  const now = input?.now ?? new Date();
  const durationMs = input?.preset ? PRESET_DURATIONS_MS[input.preset] : MAX_LOG_CHUNK_MS;

  let begin: Date | string | number;
  let end: Date | string | number;

  if (input?.beginTime && input?.endTime) {
    begin = input.beginTime;
    end = input.endTime;
  } else if (input?.beginTime) {
    begin = input.beginTime;
    end = now;
  } else if (input?.endTime) {
    const endMs = toEpochMs(input.endTime, 'endTime');
    begin = endMs - durationMs;
    end = endMs;
  } else {
    const endMs = now.getTime();
    begin = endMs - durationMs;
    end = endMs;
  }

  const chunks = chunkTimeWindow(begin, end);
  return {
    beginTime: chunks[0].beginTime,
    endTime: chunks[chunks.length - 1].endTime,
    chunks,
  };
}
