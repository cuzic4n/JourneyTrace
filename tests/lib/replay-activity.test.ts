import { describe, expect, it } from 'vitest';
import {
  describeApiFailure,
  formatElapsedMs,
  isAsleepApiFailure,
  prependActivityEntry,
  updateActivityEntry,
  type ActivityLogEntry,
} from '@/lib/replay/activity';

describe('workbench activity telemetry & AIC error classification', () => {
  it('distinguishes sleeping tenant failures from authenticated AIC API/auth/paused errors', () => {
    expect(isAsleepApiFailure(503, 'TENANT_ASLEEP')).toBe(true);
    expect(isAsleepApiFailure(502)).toBe(true);
    expect(isAsleepApiFailure(503)).toBe(true);
    expect(isAsleepApiFailure(504)).toBe(true);

    // 502 wrapping an explicit upstream auth/API failure is NOT a sleeping tenant
    expect(isAsleepApiFailure(502, 'AIC_AUTH_ERROR')).toBe(false);
    expect(isAsleepApiFailure(502, 'AIC_API_ERROR')).toBe(false);
    expect(isAsleepApiFailure(409, 'TENANT_PAUSED')).toBe(false);
    expect(isAsleepApiFailure(404, 'RUN_NOT_FOUND')).toBe(false);
  });

  it('produces actionable failure summaries for asleep, auth error, paused, and generic HTTP errors', () => {
    const asleep = describeApiFailure({
      httpStatus: 503,
      code: 'TENANT_ASLEEP',
      upstreamStatus: 502,
      fqdn: 'openam-chico.forgeblocks.com',
      error: 'Tenant appears asleep or warming up (~20 min after spin-up).',
    });
    expect(asleep).toMatchObject({
      status: 'warning',
      isAsleep: true,
      displayHttpStatus: 502,
    });
    expect(asleep.headline).toMatch(/asleep/i);

    const authErr = describeApiFailure({
      httpStatus: 502,
      code: 'AIC_AUTH_ERROR',
      upstreamStatus: 401,
      error: 'PingOne AIC returned HTTP 401',
    });
    expect(authErr).toMatchObject({
      status: 'error',
      isAsleep: false,
      displayHttpStatus: 401,
    });
    expect(authErr.headline).toContain('HTTP 401');
    expect(authErr.detail).toContain('Log API key/secret');

    const paused = describeApiFailure({
      httpStatus: 409,
      code: 'TENANT_PAUSED',
      error: 'Tenant is paused.',
    });
    expect(paused).toMatchObject({
      status: 'error',
      isAsleep: false,
      headline: 'Tenant is paused',
      displayHttpStatus: 409,
    });

    const generic = describeApiFailure({
      httpStatus: 404,
      code: 'JOURNEY_NOT_FOUND',
      error: 'Journey not found',
    });
    expect(generic).toMatchObject({
      status: 'error',
      isAsleep: false,
      headline: 'Journey not found',
      displayHttpStatus: 404,
    });
  });

  it('formats elapsed durations and updates/caps activity entries immutably', () => {
    expect(formatElapsedMs(420)).toBe('420ms');
    expect(formatElapsedMs(1840)).toBe('1.8s');
    expect(formatElapsedMs(-5)).toBe('0ms');

    let list: ActivityLogEntry[] = [];
    for (let i = 1; i <= 5; i++) {
      list = prependActivityEntry(
        list,
        {
          id: `e-${i}`,
          startedAtMs: i * 1000,
          timestamp: `00:00:0${i}`,
          tenantName: 'openam-chico',
          title: `Event ${i}`,
          status: 'running',
          steps: [],
        },
        3,
      );
    }

    expect(list.map((e) => e.id)).toEqual(['e-5', 'e-4', 'e-3']);

    const updated = updateActivityEntry(list, 'e-4', (cur) => ({
      ...cur,
      status: 'success',
      durationMs: 250,
    }));
    expect(updated.find((e) => e.id === 'e-4')).toMatchObject({
      status: 'success',
      durationMs: 250,
    });
    expect(list.find((e) => e.id === 'e-4')?.status).toBe('running');
  });
});
