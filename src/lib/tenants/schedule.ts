import { z } from 'zod';
import type { TenantScheduleRecord } from '@/db/schema';

export type TenantSchedule = TenantScheduleRecord;

export type TenantScheduleState =
  | 'active'
  | 'warming_up'
  | 'scheduled_asleep'
  | 'paused'
  | 'unscheduled';

export interface TenantScheduleEvaluation {
  status: TenantScheduleState;
  label: string;
  detail?: string;
}

export const DEFAULT_TENANT_SCHEDULE: TenantSchedule = {
  enabled: false,
  onlySpinDown: false,
  idleSleep: false,
  weekdays: [1, 2, 3, 4, 5],
  spinUpTime: '06:45',
  spinDownTime: '16:00',
  timezone: 'America/Los_Angeles',
  weekendSpinDownDays: [0, 6],
  warmupMinutes: 20,
};

const TIME_HH_MM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const WEEKDAY_SHORT_TO_NUM: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/** Validates whether `timeZone` is a recognized IANA time zone identifier. */
export function isValidIanaTimezone(timeZone: string): boolean {
  const trimmed = timeZone.trim();
  if (!trimmed) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export const tenantScheduleSchema = z.object({
  enabled: z.boolean(),
  onlySpinDown: z.boolean(),
  idleSleep: z.boolean(),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7),
  spinUpTime: z.string().regex(TIME_HH_MM_RE, 'Spin-up time must use HH:MM (24-hour) format'),
  spinDownTime: z.string().regex(TIME_HH_MM_RE, 'Spin-down time must use HH:MM (24-hour) format'),
  timezone: z
    .string()
    .trim()
    .min(1, 'Timezone is required')
    .refine(isValidIanaTimezone, 'Invalid IANA timezone'),
  weekendSpinDownDays: z.array(z.number().int().min(0).max(6)).max(7),
  warmupMinutes: z.number().int().min(0).max(180),
});

function parseMinutes(hhmm: string): number | null {
  const match = TIME_HH_MM_RE.exec(hhmm.trim());
  if (!match) {
    return null;
  }
  const hours = Number.parseInt(match[1], 10);
  const minutes = Number.parseInt(match[2], 10);
  return hours * 60 + minutes;
}

function getZonedClockParts(
  date: Date,
  timeZone: string,
): { weekday: number; totalMinutes: number } | null {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const parts = formatter.formatToParts(date);
    const weekdayPart = parts.find((p) => p.type === 'weekday')?.value;
    const hourPart = parts.find((p) => p.type === 'hour')?.value;
    const minutePart = parts.find((p) => p.type === 'minute')?.value;

    if (!weekdayPart || !hourPart || !minutePart) {
      return null;
    }

    const weekday = WEEKDAY_SHORT_TO_NUM[weekdayPart];
    if (weekday === undefined) {
      return null;
    }

    const parsedHour = Number.parseInt(hourPart, 10);
    const hour = parsedHour === 24 ? 0 : parsedHour;
    const minute = Number.parseInt(minutePart, 10);
    return {
      weekday,
      totalMinutes: hour * 60 + minute,
    };
  } catch {
    return null;
  }
}

/**
 * Evaluates the current local availability state of an AIC tenant purely from its
 * saved schedule configuration and current clock time, with zero network polling.
 */
export function evaluateTenantSchedule(
  schedule: TenantSchedule | null,
  isActive: boolean,
  now: Date = new Date(),
): TenantScheduleEvaluation {
  if (!isActive) {
    return {
      status: 'paused',
      label: 'Paused',
      detail: 'Tenant is disabled in settings',
    };
  }

  if (!schedule || !schedule.enabled) {
    return {
      status: 'unscheduled',
      label: 'Always On',
      detail: 'No sleep schedule configured — live queries enabled',
    };
  }

  const clock = getZonedClockParts(now, schedule.timezone);
  const spinUpMinutes = parseMinutes(schedule.spinUpTime);
  const spinDownMinutes = parseMinutes(schedule.spinDownTime);

  if (!clock || spinDownMinutes === null || (!schedule.onlySpinDown && spinUpMinutes === null)) {
    return {
      status: 'unscheduled',
      label: 'Unscheduled',
      detail: 'Invalid schedule timezone or time format',
    };
  }

  const { weekday, totalMinutes } = clock;
  const isWeekendSpinDown = schedule.weekendSpinDownDays.includes(weekday);
  const isOutsideWeekdays = schedule.weekdays.length > 0 && !schedule.weekdays.includes(weekday);

  if (isWeekendSpinDown || isOutsideWeekdays) {
    return {
      status: 'scheduled_asleep',
      label: 'Scheduled Asleep',
      detail: `Outside active schedule days (${schedule.timezone})`,
    };
  }

  if (schedule.onlySpinDown) {
    if (totalMinutes >= spinDownMinutes) {
      return {
        status: 'scheduled_asleep',
        label: 'Scheduled Asleep',
        detail: `Spun down at ${schedule.spinDownTime} (${schedule.timezone})`,
      };
    }
    return {
      status: 'active',
      label: 'Active',
      detail: schedule.idleSleep
        ? `Spins down at ${schedule.spinDownTime} (${schedule.timezone}, idle sleep enabled)`
        : `Spins down at ${schedule.spinDownTime} (${schedule.timezone})`,
    };
  }

  const startMinutes = spinUpMinutes!;
  const warmup = Math.max(0, schedule.warmupMinutes);

  if (startMinutes <= spinDownMinutes) {
    if (totalMinutes < startMinutes) {
      return {
        status: 'scheduled_asleep',
        label: 'Scheduled Asleep',
        detail: `Spins up at ${schedule.spinUpTime} (${schedule.timezone})`,
      };
    }
    if (totalMinutes >= spinDownMinutes) {
      return {
        status: 'scheduled_asleep',
        label: 'Scheduled Asleep',
        detail: `Spun down at ${schedule.spinDownTime} (${schedule.timezone})`,
      };
    }

    const elapsed = totalMinutes - startMinutes;
    if (warmup > 0 && elapsed < warmup) {
      const remaining = warmup - elapsed;
      return {
        status: 'warming_up',
        label: `Warming up (~${remaining}m left)`,
        detail: `Started spin-up at ${schedule.spinUpTime} (${schedule.timezone})`,
      };
    }

    return {
      status: 'active',
      label: 'Active',
      detail: schedule.idleSleep
        ? `Active until ${schedule.spinDownTime} (${schedule.timezone}, idle sleep enabled)`
        : `Active until ${schedule.spinDownTime} (${schedule.timezone})`,
    };
  }

  // Overnight active window (spinUpTime > spinDownTime, e.g., 22:00 to 06:00)
  if (totalMinutes >= spinDownMinutes && totalMinutes < startMinutes) {
    return {
      status: 'scheduled_asleep',
      label: 'Scheduled Asleep',
      detail: `Spins up at ${schedule.spinUpTime} (${schedule.timezone})`,
    };
  }

  const elapsed =
    totalMinutes >= startMinutes
      ? totalMinutes - startMinutes
      : 24 * 60 - startMinutes + totalMinutes;

  if (warmup > 0 && elapsed < warmup) {
    const remaining = warmup - elapsed;
    return {
      status: 'warming_up',
      label: `Warming up (~${remaining}m left)`,
      detail: `Started spin-up at ${schedule.spinUpTime} (${schedule.timezone})`,
    };
  }

  return {
    status: 'active',
    label: 'Active',
    detail: schedule.idleSleep
      ? `Active until ${schedule.spinDownTime} (${schedule.timezone}, idle sleep enabled)`
      : `Active until ${schedule.spinDownTime} (${schedule.timezone})`,
  };
}
