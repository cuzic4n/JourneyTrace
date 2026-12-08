import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import { HttpRequestError } from '@/lib/auth/rbac';

export type AiProvider = 'google' | 'openai' | 'anthropic';

export const DEFAULT_AI_MODELS: Record<AiProvider, string> = {
  google: 'gemini-2.5-flash',
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-sonnet-4-5',
};

const PROVIDER_API_KEY_ENV: Record<AiProvider, string> = {
  google: 'GOOGLE_GENERATIVE_AI_API_KEY',
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
};

/**
 * Raised with HTTP 503 `AI_NOT_CONFIGURED` when `AI_PROVIDER` is invalid or its
 * required BYO LLM API key environment variable is unset.
 */
export class AiConfigurationError extends HttpRequestError {
  constructor(message: string) {
    super(503, message, 'AI_NOT_CONFIGURED');
    this.name = 'AiConfigurationError';
  }
}

function normalizeProvider(raw: string | undefined): AiProvider {
  const normalized = raw?.trim().toLowerCase() || 'google';
  if (normalized === 'google' || normalized === 'openai' || normalized === 'anthropic') {
    return normalized;
  }
  throw new AiConfigurationError(
    `Unsupported AI_PROVIDER "${normalized}". Supported values are google, openai, and anthropic.`,
  );
}

/**
 * Resolves a Vercel AI SDK `LanguageModel` from `AI_PROVIDER` (default `google`),
 * `AI_MODEL`, and the provider's corresponding BYO API key environment variable.
 */
export function resolveAiModel(env: NodeJS.ProcessEnv = process.env): LanguageModel {
  const provider = normalizeProvider(env.AI_PROVIDER);
  const modelId = env.AI_MODEL?.trim() || DEFAULT_AI_MODELS[provider];
  const keyEnvName = PROVIDER_API_KEY_ENV[provider];
  const apiKey = env[keyEnvName]?.trim();

  if (!apiKey) {
    throw new AiConfigurationError(
      `AI provider API key is not configured for "${provider}". Set ${keyEnvName} (or configure AI_PROVIDER and AI_MODEL).`,
    );
  }

  switch (provider) {
    case 'google': {
      const google = createGoogleGenerativeAI({ apiKey });
      return google(modelId);
    }
    case 'openai': {
      const openai = createOpenAI({ apiKey });
      return openai(modelId);
    }
    case 'anthropic': {
      const anthropic = createAnthropic({ apiKey });
      return anthropic(modelId);
    }
  }
}
