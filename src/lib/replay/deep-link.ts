import { TIME_WINDOW_PRESETS, type TimeWindowPreset } from '@/lib/logs/time-window';

export interface WorkbenchDeepLinkParams {
  tenantId?: string;
  realm?: string;
  trackingId?: string;
  step?: number;
  preset?: TimeWindowPreset;
}

const VALID_PRESETS = new Set<string>(TIME_WINDOW_PRESETS);

export function parseWorkbenchDeepLink(search: string): WorkbenchDeepLinkParams {
  const raw = search.startsWith('?') ? search.slice(1) : search;
  const params = new URLSearchParams(raw);
  const result: WorkbenchDeepLinkParams = {};

  const tenant = params.get('tenant')?.trim();
  if (tenant) {
    result.tenantId = tenant;
  }

  const realm = params.get('realm')?.trim();
  if (realm) {
    result.realm = realm;
  }

  const run = params.get('run')?.trim();
  if (run) {
    result.trackingId = run;
  }

  const stepRaw = params.get('step')?.trim();
  if (stepRaw && /^\d+$/.test(stepRaw)) {
    const parsed = Number.parseInt(stepRaw, 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      result.step = parsed;
    }
  }

  const windowPreset = params.get('window')?.trim();
  if (windowPreset && VALID_PRESETS.has(windowPreset)) {
    result.preset = windowPreset as TimeWindowPreset;
  }

  return result;
}

export function buildWorkbenchDeepLinkUrl(
  baseHref: string,
  linkParams: WorkbenchDeepLinkParams,
): string {
  let url: URL;
  const isRelative = baseHref.startsWith('/');
  try {
    url = isRelative ? new URL(baseHref, 'http://localhost') : new URL(baseHref);
  } catch {
    url = new URL('http://localhost/');
  }

  const query = new URLSearchParams();
  if (linkParams.tenantId?.trim()) {
    query.set('tenant', linkParams.tenantId.trim());
  }
  if (linkParams.realm?.trim()) {
    query.set('realm', linkParams.realm.trim());
  }
  if (linkParams.trackingId?.trim()) {
    query.set('run', linkParams.trackingId.trim());
  }
  if (
    typeof linkParams.step === 'number' &&
    Number.isFinite(linkParams.step) &&
    linkParams.step >= 1
  ) {
    query.set('step', String(Math.floor(linkParams.step)));
  }
  if (linkParams.preset && VALID_PRESETS.has(linkParams.preset)) {
    query.set('window', linkParams.preset);
  }

  const qs = query.toString();
  if (isRelative) {
    return `${url.pathname}${qs ? `?${qs}` : ''}`;
  }
  url.search = qs ? `?${qs}` : '';
  return url.toString();
}
