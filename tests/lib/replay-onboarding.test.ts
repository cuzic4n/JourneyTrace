import { describe, expect, it, vi } from 'vitest';
import { DEMO_TENANT_ID } from '@/lib/aic/constants';
import {
  dismissFirstTenantBanner,
  FIRST_TENANT_BANNER_DISMISSED_KEY,
  hasConfiguredLiveTenant,
  readFirstTenantBannerDismissed,
  shouldShowFirstTenantOnboarding,
  subscribeFirstTenantBannerDismissed,
} from '@/lib/replay/onboarding';

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const store = new Map(Object.entries(initial));
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('replay onboarding helpers', () => {
  describe('hasConfiguredLiveTenant', () => {
    it('returns false when tenant list is empty or contains only Demo Sandbox', () => {
      expect(hasConfiguredLiveTenant([])).toBe(false);
      expect(hasConfiguredLiveTenant([{ id: DEMO_TENANT_ID, isDemo: true }])).toBe(false);
      expect(hasConfiguredLiveTenant([{ id: DEMO_TENANT_ID, isDemo: false }])).toBe(false);
      expect(hasConfiguredLiveTenant([{ id: 'custom-demo', isDemo: true }])).toBe(false);
    });

    it('returns true once any real (non-demo) tenant exists', () => {
      expect(
        hasConfiguredLiveTenant([
          { id: '11111111-1111-4111-8111-111111111111', isDemo: false },
          { id: DEMO_TENANT_ID, isDemo: true },
        ]),
      ).toBe(true);
      expect(hasConfiguredLiveTenant([{ id: 'paused-real-tenant' }])).toBe(true);
    });
  });

  describe('shouldShowFirstTenantOnboarding', () => {
    it('returns true only for iam_engineer when only Demo Sandbox exists', () => {
      const demoOnly = [{ id: DEMO_TENANT_ID, isDemo: true }];
      expect(shouldShowFirstTenantOnboarding('iam_engineer', demoOnly)).toBe(true);
      expect(shouldShowFirstTenantOnboarding('tier2_support', demoOnly)).toBe(false);
    });

    it('returns false for iam_engineer once a real tenant is configured', () => {
      const withLiveTenant = [
        { id: '11111111-1111-4111-8111-111111111111', isDemo: false },
        { id: DEMO_TENANT_ID, isDemo: true },
      ];
      expect(shouldShowFirstTenantOnboarding('iam_engineer', withLiveTenant)).toBe(false);
      expect(shouldShowFirstTenantOnboarding('tier2_support', withLiveTenant)).toBe(false);
    });
  });

  describe('banner dismissal persistence', () => {
    it('reads, persists, and notifies subscribers when dismissed', () => {
      const storage = createMemoryStorage();
      const listener = vi.fn();
      const unsubscribe = subscribeFirstTenantBannerDismissed(listener);

      expect(readFirstTenantBannerDismissed(storage)).toBe(false);

      dismissFirstTenantBanner(storage);

      expect(storage.getItem(FIRST_TENANT_BANNER_DISMISSED_KEY)).toBe('1');
      expect(readFirstTenantBannerDismissed(storage)).toBe(true);
      expect(listener).toHaveBeenCalledTimes(1);

      unsubscribe();
      dismissFirstTenantBanner(storage);
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('fails safely when storage is unavailable or throws', () => {
      const throwingStorage: Storage = {
        length: 0,
        clear: () => {
          throw new Error('blocked');
        },
        getItem: () => {
          throw new Error('blocked');
        },
        key: () => null,
        removeItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('quota exceeded');
        },
      };

      expect(readFirstTenantBannerDismissed(null)).toBe(false);
      expect(readFirstTenantBannerDismissed(throwingStorage)).toBe(false);
      expect(() => dismissFirstTenantBanner(throwingStorage)).not.toThrow();
    });
  });
});
