import { isTrustProxyHeadersEnabled } from '@/lib/auth/oidc';

const MAX_RATE_LIMIT_KEYS = 5_000;

interface RateLimitBucket {
  count: number;
  resetAtMs: number;
}

const globalForRateLimit = globalThis as typeof globalThis & {
  __journeytraceRateLimits?: Map<string, RateLimitBucket>;
};

function getStore(): Map<string, RateLimitBucket> {
  if (!globalForRateLimit.__journeytraceRateLimits) {
    globalForRateLimit.__journeytraceRateLimits = new Map();
  }
  return globalForRateLimit.__journeytraceRateLimits;
}

function pruneStore(nowMs: number) {
  const store = getStore();
  for (const [key, bucket] of store.entries()) {
    if (bucket.resetAtMs <= nowMs) {
      store.delete(key);
    }
  }
  while (store.size >= MAX_RATE_LIMIT_KEYS) {
    const oldestKey = store.keys().next().value;
    if (!oldestKey) break;
    store.delete(oldestKey);
  }
}

/**
 * Resolves a bounded client identifier for rate limiting. Only trusts
 * `x-forwarded-for` / `x-real-ip` when `TRUST_PROXY_HEADERS=true`.
 */
export function extractClientIp(request: Request): string {
  if (isTrustProxyHeadersEnabled()) {
    const fwd = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
    if (fwd && fwd.length <= 64) {
      return fwd;
    }
    const realIp = request.headers.get('x-real-ip')?.trim();
    if (realIp && realIp.length <= 64) {
      return realIp;
    }
  }
  return 'local';
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export function checkRateLimit(params: {
  key: string;
  limit: number;
  windowMs: number;
  nowMs?: number;
}): RateLimitResult {
  const now = params.nowMs ?? Date.now();
  const store = getStore();
  const existing = store.get(params.key);

  if (!existing || existing.resetAtMs <= now) {
    pruneStore(now);
    store.set(params.key, {
      count: 1,
      resetAtMs: now + params.windowMs,
    });
    return {
      allowed: true,
      remaining: Math.max(0, params.limit - 1),
      retryAfterSec: 0,
    };
  }

  if (existing.count >= params.limit) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000));
    return {
      allowed: false,
      remaining: 0,
      retryAfterSec,
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    remaining: Math.max(0, params.limit - existing.count),
    retryAfterSec: 0,
  };
}

export function clearRateLimitKey(key: string): void {
  getStore().delete(key);
}

export function resetRateLimitStore(): void {
  getStore().clear();
}
