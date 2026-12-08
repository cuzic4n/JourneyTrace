import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { users } from '@/db/schema';
import { createSession, SESSION_COOKIE_NAME } from '@/lib/auth/session';
import { createFakeAicDb } from '../helpers/fake-aic-db';

const mockCookieStore = {
  get: vi.fn<(name: string) => { value: string } | undefined>(),
};

let fakeDbBundle = createFakeAicDb();

vi.mock('next/headers', () => ({
  cookies: async () => mockCookieStore,
}));

vi.mock('@/db', () => ({
  getDb: () => fakeDbBundle.db,
}));

import { GET as getAiModels } from '@/app/api/ai/models/route';

describe('GET /api/ai/models', () => {
  const originalProvider = process.env.AI_PROVIDER;
  const originalModel = process.env.AI_MODEL;
  const originalGoogleKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  const originalOpenAiKey = process.env.OPENAI_API_KEY;
  const originalAnthropicKey = process.env.ANTHROPIC_API_KEY;

  beforeEach(() => {
    fakeDbBundle = createFakeAicDb();
    mockCookieStore.get.mockReset();
    mockCookieStore.get.mockReturnValue(undefined);
  });

  afterEach(() => {
    if (originalProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = originalProvider;
    if (originalModel === undefined) delete process.env.AI_MODEL;
    else process.env.AI_MODEL = originalModel;
    if (originalGoogleKey === undefined) delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    else process.env.GOOGLE_GENERATIVE_AI_API_KEY = originalGoogleKey;
    if (originalOpenAiKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = originalOpenAiKey;
    if (originalAnthropicKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = originalAnthropicKey;
  });

  it('rejects unauthenticated callers with 401', async () => {
    const res = await getAiModels();
    expect(res.status).toBe(401);
  });

  it('returns configured models without exposing API keys', async () => {
    const [user] = await fakeDbBundle.db
      .insert(users)
      .values({
        email: 'engineer@example.com',
        name: 'Engineer',
        passwordHash: 'scrypt:salt:hash',
        role: 'iam_engineer',
      })
      .returning();

    const { token } = await createSession(user.id);
    mockCookieStore.get.mockImplementation((name) =>
      name === SESSION_COOKIE_NAME ? { value: token } : undefined,
    );

    process.env.AI_PROVIDER = 'google';
    delete process.env.AI_MODEL;
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'live-secret-google-xyz';
    delete process.env.OPENAI_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;

    const res = await getAiModels();
    expect(res.status).toBe(200);
    const bodyText = await res.text();
    expect(bodyText).not.toContain('live-secret-google-xyz');

    const json = JSON.parse(bodyText) as {
      configured: boolean;
      defaultProvider: string;
      defaultModel: string;
      configuredProviders: string[];
      models: Array<{ id: string; provider: string; isDefault?: boolean }>;
    };

    expect(json.configured).toBe(true);
    expect(json.defaultProvider).toBe('google');
    expect(json.defaultModel).toBe('gemini-4-hydrogen');
    expect(json.configuredProviders).toEqual(['google']);
    expect(json.models.map((m) => m.id)).toEqual([
      'gemini-4-hydrogen',
      'gemini-4-argon',
      'gemini-4-neon',
      'gemini-4-carbon',
      'gemini-3.5-flash-lite',
    ]);
    expect(json.models.find((m) => m.id === 'gemini-4-hydrogen')?.isDefault).toBe(true);
  });
});
