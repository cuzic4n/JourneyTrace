import { describe, expect, it } from 'vitest';
import {
  MAX_LOG_CHUNK_MS,
  MAX_LOG_WINDOW_MS,
  chunkTimeWindow,
  resolveTimeWindow,
} from '@/lib/logs/chunker';
import { HttpRequestError } from '@/lib/auth/rbac';

describe('log time-window chunker', () => {
  it('allows windows up to 24 hours as a single <= 24h ISO-8601 chunk', () => {
    const begin = '2026-12-01T00:00:00.000Z';
    const end24h = '2026-12-02T00:00:00.000Z';

    const chunks = chunkTimeWindow(begin, end24h);

    expect(chunks).toHaveLength(1);
    expect(chunks).toEqual([
      { beginTime: '2026-12-01T00:00:00.000Z', endTime: '2026-12-02T00:00:00.000Z' },
    ]);

    const span = Date.parse(chunks[0].endTime) - Date.parse(chunks[0].beginTime);
    expect(span).toBe(MAX_LOG_WINDOW_MS);
    expect(span).toBeLessThanOrEqual(MAX_LOG_CHUNK_MS);
  });

  it('throws validation error when window exceeds 24 hours or is invalid', () => {
    const begin = new Date('2026-12-01T00:00:00.000Z');
    const over24h = new Date(begin.getTime() + MAX_LOG_WINDOW_MS + 1);
    const thirtySixHours = new Date(begin.getTime() + 36 * 60 * 60 * 1000);
    const sevenDays = new Date(begin.getTime() + 7 * 24 * 60 * 60 * 1000);

    expect(() => chunkTimeWindow(begin, over24h)).toThrow(HttpRequestError);
    expect(() => chunkTimeWindow(begin, thirtySixHours)).toThrow(/24 hours/i);
    expect(() => chunkTimeWindow(begin, sevenDays)).toThrow(/24 hours/i);
    expect(() => chunkTimeWindow('not-a-date', endTimeIso(begin, 1))).toThrow(HttpRequestError);
    expect(() => chunkTimeWindow(begin, begin)).toThrow(HttpRequestError);
    expect(() => chunkTimeWindow(endTimeIso(begin, 2), begin)).toThrow(HttpRequestError);
  });

  it('resolves all supported presets (15m, 30m, 1h, 6h, 24h) cleanly against a reference timestamp', () => {
    const now = new Date('2026-12-07T12:00:00.000Z');

    const w15m = resolveTimeWindow({ preset: '15m', now });
    expect(w15m.beginTime).toBe('2026-12-07T11:45:00.000Z');
    expect(w15m.endTime).toBe('2026-12-07T12:00:00.000Z');
    expect(w15m.chunks).toHaveLength(1);

    const w30m = resolveTimeWindow({ preset: '30m', now });
    expect(w30m.beginTime).toBe('2026-12-07T11:30:00.000Z');
    expect(w30m.endTime).toBe('2026-12-07T12:00:00.000Z');
    expect(w30m.chunks).toHaveLength(1);

    const w1h = resolveTimeWindow({ preset: '1h', now });
    expect(w1h.beginTime).toBe('2026-12-07T11:00:00.000Z');
    expect(w1h.chunks).toHaveLength(1);

    const w6h = resolveTimeWindow({ preset: '6h', now });
    expect(w6h.beginTime).toBe('2026-12-07T06:00:00.000Z');
    expect(w6h.chunks).toHaveLength(1);

    const w24h = resolveTimeWindow({ preset: '24h', now });
    expect(w24h.beginTime).toBe('2026-12-06T12:00:00.000Z');
    expect(w24h.chunks).toHaveLength(1);
  });
});

function endTimeIso(start: Date, hours: number): string {
  return new Date(start.getTime() + hours * 3600 * 1000).toISOString();
}
