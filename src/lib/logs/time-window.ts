export const MAX_LOG_CHUNK_MS = 24 * 60 * 60 * 1000;
export const MAX_LOG_WINDOW_MS = 24 * 60 * 60 * 1000;

export const TIME_WINDOW_PRESETS = ['15m', '30m', '1h', '6h', '24h'] as const;
export type TimeWindowPreset = (typeof TIME_WINDOW_PRESETS)[number];

export const TIME_WINDOW_PRESET_LABELS: Record<TimeWindowPreset, string> = {
  '15m': 'Last 15m',
  '30m': 'Last 30m',
  '1h': 'Last 1h',
  '6h': 'Last 6h',
  '24h': 'Last 24h',
};

export const PRESET_DURATIONS_MS: Record<TimeWindowPreset, number> = {
  '15m': 15 * 60 * 1000,
  '30m': 30 * 60 * 1000,
  '1h': 1 * 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
};
