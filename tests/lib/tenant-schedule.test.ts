import { describe, expect, it } from 'vitest';
import { evaluateTenantSchedule, type TenantSchedule } from '@/lib/tenants/schedule';

const openamChicoSchedule: TenantSchedule = {
  enabled: true,
  onlySpinDown: false,
  idleSleep: false,
  weekdays: [1, 2, 3, 4, 5],
  spinUpTime: '06:45',
  spinDownTime: '16:00',
  timezone: 'America/Los_Angeles',
  weekendSpinDownDays: [0, 6],
  warmupMinutes: 20,
};

describe('evaluateTenantSchedule', () => {
  it('returns paused when tenant isActive is false regardless of schedule', () => {
    const monActiveWindow = new Date('2026-12-07T18:00:00Z'); // Mon 10:00 PST
    const result = evaluateTenantSchedule(openamChicoSchedule, false, monActiveWindow);
    expect(result.status).toBe('paused');
  });

  it('returns unscheduled when schedule is null or disabled', () => {
    const now = new Date('2026-12-07T18:00:00Z');
    expect(evaluateTenantSchedule(null, true, now).status).toBe('unscheduled');
    expect(
      evaluateTenantSchedule({ ...openamChicoSchedule, enabled: false }, true, now).status,
    ).toBe('unscheduled');
  });

  it('returns warming_up with remaining minutes on Mon 06:55 LA time (PST)', () => {
    // 2026-12-07 is Monday; LA is PST (UTC-8), so 06:55 PST = 14:55Z
    const now = new Date('2026-12-07T14:55:00Z');
    const result = evaluateTenantSchedule(openamChicoSchedule, true, now);
    expect(result.status).toBe('warming_up');
    expect(result.label).toBe('Warming up (~10m left)');
  });

  it('returns active on Mon 07:10 LA time after 20m warmup completes', () => {
    // 07:10 PST = 15:10Z
    const now = new Date('2026-12-07T15:10:00Z');
    const result = evaluateTenantSchedule(openamChicoSchedule, true, now);
    expect(result.status).toBe('active');
  });

  it('handles DST transitions accurately in America/Los_Angeles (PDT)', () => {
    // 2026-07-13 is Monday; LA is PDT (UTC-7), so 06:55 PDT = 13:55Z and 07:10 PDT = 14:10Z
    const warming = evaluateTenantSchedule(
      openamChicoSchedule,
      true,
      new Date('2026-07-13T13:55:00Z'),
    );
    expect(warming.status).toBe('warming_up');
    expect(warming.label).toBe('Warming up (~10m left)');

    const active = evaluateTenantSchedule(
      openamChicoSchedule,
      true,
      new Date('2026-07-13T14:10:00Z'),
    );
    expect(active.status).toBe('active');
  });

  it('returns scheduled_asleep before spin-up and after spin-down on weekdays', () => {
    // Mon 06:44 PST = 14:44Z
    const beforeSpinUp = evaluateTenantSchedule(
      openamChicoSchedule,
      true,
      new Date('2026-12-07T14:44:00Z'),
    );
    expect(beforeSpinUp.status).toBe('scheduled_asleep');

    // Mon 16:05 PST = 2026-12-08T00:05:00Z
    const afterSpinDown = evaluateTenantSchedule(
      openamChicoSchedule,
      true,
      new Date('2026-12-08T00:05:00Z'),
    );
    expect(afterSpinDown.status).toBe('scheduled_asleep');
  });

  it('returns scheduled_asleep on Saturday 10:00 LA time', () => {
    // 2026-12-12 is Saturday; 10:00 PST = 18:00Z
    const satMorning = evaluateTenantSchedule(
      openamChicoSchedule,
      true,
      new Date('2026-12-12T18:00:00Z'),
    );
    expect(satMorning.status).toBe('scheduled_asleep');
  });

  it('returns active before 16:00 when onlySpinDown is true (no auto spin-up assumed)', () => {
    const onlySpinDownSchedule: TenantSchedule = {
      ...openamChicoSchedule,
      onlySpinDown: true,
    };

    // Mon 06:00 PST = 14:00Z (before spinUpTime, still active until 16:00)
    const earlyMorning = evaluateTenantSchedule(
      onlySpinDownSchedule,
      true,
      new Date('2026-12-07T14:00:00Z'),
    );
    expect(earlyMorning.status).toBe('active');

    // Mon 06:55 PST = 14:55Z (no warming_up window assumed either)
    const midMorning = evaluateTenantSchedule(
      onlySpinDownSchedule,
      true,
      new Date('2026-12-07T14:55:00Z'),
    );
    expect(midMorning.status).toBe('active');

    // Mon 16:05 PST = 2026-12-08T00:05:00Z -> spins down
    const afterSpinDown = evaluateTenantSchedule(
      onlySpinDownSchedule,
      true,
      new Date('2026-12-08T00:05:00Z'),
    );
    expect(afterSpinDown.status).toBe('scheduled_asleep');
  });

  it('handles exact warmup boundaries, zero warmup, overnight windows, and invalid timezones', () => {
    // Exact spinUpTime 06:45 PST = 14:45Z -> 20m left
    const atSpinUp = evaluateTenantSchedule(
      openamChicoSchedule,
      true,
      new Date('2026-12-07T14:45:00Z'),
    );
    expect(atSpinUp).toMatchObject({
      status: 'warming_up',
      label: 'Warming up (~20m left)',
    });

    // Exact warmup end 07:05 PST = 15:05Z -> active
    const atWarmupEnd = evaluateTenantSchedule(
      openamChicoSchedule,
      true,
      new Date('2026-12-07T15:05:00Z'),
    );
    expect(atWarmupEnd.status).toBe('active');

    // Exact spinDownTime 16:00 PST = 2026-12-08T00:00:00Z -> scheduled_asleep
    const atSpinDown = evaluateTenantSchedule(
      openamChicoSchedule,
      true,
      new Date('2026-12-08T00:00:00Z'),
    );
    expect(atSpinDown.status).toBe('scheduled_asleep');

    // Zero warmup -> immediately active at 06:45
    const zeroWarmup = evaluateTenantSchedule(
      { ...openamChicoSchedule, warmupMinutes: 0 },
      true,
      new Date('2026-12-07T14:45:00Z'),
    );
    expect(zeroWarmup.status).toBe('active');

    // Invalid timezone -> safe unscheduled fallback
    const badTz = evaluateTenantSchedule(
      { ...openamChicoSchedule, timezone: 'Mars/Olympus' },
      true,
      new Date('2026-12-07T15:10:00Z'),
    );
    expect(badTz.status).toBe('unscheduled');

    // Overnight window 22:00-06:00 UTC with 15m warmup
    const overnight: TenantSchedule = {
      enabled: true,
      onlySpinDown: false,
      idleSleep: true,
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      spinUpTime: '22:00',
      spinDownTime: '06:00',
      timezone: 'UTC',
      weekendSpinDownDays: [],
      warmupMinutes: 15,
    };
    expect(evaluateTenantSchedule(overnight, true, new Date('2026-12-07T22:05:00Z'))).toMatchObject({
      status: 'warming_up',
      label: 'Warming up (~10m left)',
    });
    expect(evaluateTenantSchedule(overnight, true, new Date('2026-12-07T02:00:00Z')).status).toBe(
      'active',
    );
    expect(evaluateTenantSchedule(overnight, true, new Date('2026-12-07T12:00:00Z')).status).toBe(
      'scheduled_asleep',
    );
  });
});
