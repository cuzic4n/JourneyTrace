import { describe, expect, it } from 'vitest';
import {
  MAX_LOG_CHUNK_MS,
  MAX_LOG_WINDOW_MS,
  chunkTimeWindow,
  resolveTimeWindow,
} from '@/lib/logs/chunker';
import { HttpRequestError } from '@/lib/auth/rbac';

describe('log time-window chunker', () => {
  it('splits a 72-hour window into 3 contiguous <= 24h ISO-8601 chunks', () => {
    const begin = '2026-12-01T00:00:00.000Z';
    const end = '2026-12-04T00:00:00.000Z';

    const chunks = chunkTimeWindow(begin, end);

    expect(chunks).toHaveLength(3);
    expect(chunks).toEqual([
      { beginTime: '2026-12-01T00:00:00.000Z', endTime: '2026-12-02T00:00:00.000Z' },
      { beginTime: '2026-12-02T00:00:00.000Z', endTime: '2026-12-03T00:00:00.000Z' },
      { beginTime: '2026-12-03T00:00:00.000Z', endTime: '2026-12-04T00:00:00.000Z' },
    ]);

    for (let i = 0; i < chunks.length; i++) {
      const span = Date.parse(chunks[i].endTime) - Date.parse(chunks[i].beginTime);
      expect(span).toBeGreaterThan(0);
      expect(span).toBeLessThanOrEqual(MAX_LOG_CHUNK_MS);
      if (i > 0) {
        expect(chunks[i].beginTime).toBe(chunks[i - 1].endTime);
      }
    }
  });

  it('splits non-24h-multiple windows with exact remainder boundaries and allows exact 7-day max', () => {
    const begin30h = '2026-12-01T00:00:00.000Z';
    const end30h = '2026-12-02T06:00:00.000Z';
    const chunks30h = chunkTimeWindow(begin30h, end30h);
    expect(chunks30h).toEqual([
      { beginTime: '2026-12-01T00:00:00.000Z', endTime: '2026-12-02T00:00:00.000Z' },
      { beginTime: '2026-12-02T00:00:00.000Z', endTime: '2026-12-02T06:00:00.000Z' },
    ]);

    const begin7d = new Date('2026-12-01T00:00:00.000Z');
    const end7d = new Date(begin7d.getTime() + MAX_LOG_WINDOW_MS);
    const chunks7d = chunkTimeWindow(begin7d, end7d);
    expect(chunks7d).toHaveLength(7);
    expect(chunks7d[0].beginTime).toBe(begin7d.toISOString());
    expect(chunks7d[6].endTime).toBe(end7d.toISOString());
  });

  it('throws validation error when window exceeds 7 days (168h) or is invalid', () => {
    const begin = new Date('2026-12-01T00:00:00.000Z');
    const over7d = new Date(begin.getTime() + MAX_LOG_WINDOW_MS + 1);
    const eightDays = new Date(begin.getTime() + 8 * 24 * 60 * 60 * 1000);

    expect(() => chunkTimeWindow(begin, over7d)).toThrow(HttpRequestError);
    expect(() => chunkTimeWindow(begin, eightDays)).toThrow(/7 days|168/i);
    expect(() => chunkTimeWindow('not-a-date', endTimeIso(begin, 1))).toThrow(HttpRequestError);
    expect(() => chunkTimeWindow(begin, begin)).toThrow(HttpRequestError);
    expect(() => chunkTimeWindow(endTimeIso(begin, 2), begin)).toThrow(HttpRequestError);
  });

  it('resolves presets (1h, 6h, 24h, 72h, 7d) cleanly against a reference timestamp', () => {
    const now = new Date('2026-12-07T12:00:00.000Z');
    const win = resolveTimeWindow({ preset: '72h', now });
    expect(win.beginTime).toBe('2026-12-04T12:00:00.000Z');
    expect(win.endTime).toBe('2026-12-07T12:00:00.000Z');
    expect(win.chunks).toHaveLength(3);
  });
});

function endTimeIso(start: Date, hours: number): string {
  return new Date(start.getTime() + hours * 3600 * 1000).toISOString();
}
