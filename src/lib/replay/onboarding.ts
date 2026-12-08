import type { UserRole } from '@/db/schema';
import { DEMO_TENANT_ID } from '@/lib/aic/constants';
import type { SerializedTenant } from '@/lib/tenants/client-actions';

export const FIRST_TENANT_BANNER_DISMISSED_KEY =
  'journeytrace.onboarding.firstTenantBannerDismissed';

export type OnboardingTenantSummary = Pick<SerializedTenant, 'id' | 'isDemo'>;

const onboardingListeners = new Set<() => void>();

function resolveBrowserStorage(storage?: Storage | null): Storage | null {
  if (storage !== undefined) {
    return storage;
  }
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Returns true when at least one non-demo AIC tenant exists (active or paused).
 */
export function hasConfiguredLiveTenant(
  tenants: ReadonlyArray<OnboardingTenantSummary>,
): boolean {
  return tenants.some((tenant) => !tenant.isDemo && tenant.id !== DEMO_TENANT_ID);
}

/**
 * First-run "Start here" onboarding cues are shown only to IAM Engineers while
 * the workspace has no real AIC tenant configured yet (only Demo Sandbox).
 */
export function shouldShowFirstTenantOnboarding(
  role: UserRole,
  tenants: ReadonlyArray<OnboardingTenantSummary>,
): boolean {
  return role === 'iam_engineer' && !hasConfiguredLiveTenant(tenants);
}

/**
 * Reads whether the first-run tenant onboarding banner has been dismissed.
 */
export function readFirstTenantBannerDismissed(storage?: Storage | null): boolean {
  const target = resolveBrowserStorage(storage);
  if (!target) {
    return false;
  }
  try {
    return target.getItem(FIRST_TENANT_BANNER_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Persists dismissal of the first-run tenant onboarding banner and notifies subscribers.
 */
export function dismissFirstTenantBanner(storage?: Storage | null): void {
  const target = resolveBrowserStorage(storage);
  if (target) {
    try {
      target.setItem(FIRST_TENANT_BANNER_DISMISSED_KEY, '1');
    } catch {
      // Ignore storage errors in restricted contexts; local component state still hides the banner.
    }
  }
  for (const listener of onboardingListeners) {
    listener();
  }
}

/**
 * Subscribes to same-tab and cross-tab dismissal changes for `useSyncExternalStore`.
 */
export function subscribeFirstTenantBannerDismissed(onStoreChange: () => void): () => void {
  onboardingListeners.add(onStoreChange);

  if (typeof window === 'undefined') {
    return () => {
      onboardingListeners.delete(onStoreChange);
    };
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === FIRST_TENANT_BANNER_DISMISSED_KEY) {
      onStoreChange();
    }
  };

  window.addEventListener('storage', handleStorage);
  return () => {
    onboardingListeners.delete(onStoreChange);
    window.removeEventListener('storage', handleStorage);
  };
}
