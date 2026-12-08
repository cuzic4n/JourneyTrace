import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import { HttpRequestError } from '@/lib/auth/rbac';

export type AiProvider = 'google' | 'openai' | 'anthropic';

export interface AiModelOption {
  id: string;
  provider: AiProvider;
  label: string;
  description: string;
  isDefault?: boolean;
}

export interface AvailableAiModelsResponse {
  configured: boolean;
  defaultProvider: AiProvider;
  defaultModel: string;
  configuredProviders: AiProvider[];
  models: AiModelOption[];
}

export interface AiModelSelection {
  provider?: AiProvider;
  model?: string;
}

export const DEFAULT_AI_MODELS: Record<AiProvider, string> = {
  google: 'gemini-4-hydrogen',
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-sonnet-4-5',
};

export const CURATED_AI_MODELS: Record<AiProvider, readonly AiModelOption[]> = {
  google: [
    {
      id: 'gemini-4-hydrogen',
      provider: 'google',
      label: 'Gemini 4 Hydrogen',
      description: 'Fast, balanced default for agentic debugging',
    },
    {
      id: 'gemini-4-argon',
      provider: 'google',
      label: 'Gemini 4 Argon',
      description: 'Efficient frontier reasoning & fast loops',
    },
    {
      id: 'gemini-4-neon',
      provider: 'google',
      label: 'Gemini 4 Neon',
      description: 'Frontier intelligence with fast completion',
    },
    {
      id: 'gemini-4-carbon',
      provider: 'google',
      label: 'Gemini 4 Carbon',
      description: 'Deepest reasoning for complex scripts & audits',
    },
    {
      id: 'gemini-3.5-flash-lite',
      provider: 'google',
      label: 'Gemini 3.5 Flash-Lite',
      description: 'Lowest latency & lowest cost',
    },
  ],
  openai: [
    {
      id: 'gpt-4.1-mini',
      provider: 'openai',
      label: 'GPT-4.1 mini',
      description: 'Fast, balanced OpenAI model',
    },
    {
      id: 'gpt-4.1',
      provider: 'openai',
      label: 'GPT-4.1',
      description: 'Strong general reasoning & code analysis',
    },
    {
      id: 'o4-mini',
      provider: 'openai',
      label: 'o4-mini',
      description: 'Reasoning-optimized OpenAI model',
    },
  ],
  anthropic: [
    {
      id: 'claude-sonnet-4-5',
      provider: 'anthropic',
      label: 'Claude Sonnet 4.5',
      description: 'Balanced Claude reasoning & coding',
    },
    {
      id: 'claude-opus-4-1',
      provider: 'anthropic',
      label: 'Claude Opus 4.1',
      description: 'Deepest Claude reasoning for complex traces',
    },
    {
      id: 'claude-haiku-4-5',
      provider: 'anthropic',
      label: 'Claude Haiku 4.5',
      description: 'Fast, low-cost Claude model',
    },
  ],
};

const PROVIDER_ORDER: readonly AiProvider[] = ['google', 'openai', 'anthropic'];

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

function resolveDefaultProviderSafe(raw: string | undefined): AiProvider {
  const normalized = raw?.trim().toLowerCase() || 'google';
  if (normalized === 'google' || normalized === 'openai' || normalized === 'anthropic') {
    return normalized;
  }
  return 'google';
}

function isAllowlistedModelForProvider(
  provider: AiProvider,
  modelId: string,
  env: NodeJS.ProcessEnv,
): boolean {
  if (CURATED_AI_MODELS[provider].some((option) => option.id === modelId)) {
    return true;
  }
  const envProvider = resolveDefaultProviderSafe(env.AI_PROVIDER);
  const envModel = env.AI_MODEL?.trim();
  return provider === envProvider && Boolean(envModel) && modelId === envModel;
}

/**
 * Lists curated AI models available for the currently configured provider API keys
 * without exposing any API keys or secrets.
 */
export function listAvailableAiModels(
  env: NodeJS.ProcessEnv = process.env,
): AvailableAiModelsResponse {
  const envDefaultProvider = resolveDefaultProviderSafe(env.AI_PROVIDER);
  const configuredProviders = PROVIDER_ORDER.filter((provider) =>
    Boolean(env[PROVIDER_API_KEY_ENV[provider]]?.trim()),
  );

  const defaultProvider =
    configuredProviders.includes(envDefaultProvider) || configuredProviders.length === 0
      ? envDefaultProvider
      : configuredProviders[0];

  const envModelOverride =
    defaultProvider === envDefaultProvider ? env.AI_MODEL?.trim() : undefined;
  const defaultModel = envModelOverride || DEFAULT_AI_MODELS[defaultProvider];

  const models: AiModelOption[] = [];
  for (const provider of configuredProviders) {
    const providerModels = CURATED_AI_MODELS[provider].map((option) => ({
      ...option,
      isDefault: provider === defaultProvider && option.id === defaultModel,
    }));

    if (
      provider === defaultProvider &&
      envModelOverride &&
      !providerModels.some((option) => option.id === envModelOverride)
    ) {
      providerModels.unshift({
        id: envModelOverride,
        provider,
        label: `${envModelOverride} (Custom)`,
        description: 'Configured via AI_MODEL environment variable',
        isDefault: true,
      });
    }

    models.push(...providerModels);
  }

  return {
    configured: configuredProviders.length > 0,
    defaultProvider,
    defaultModel,
    configuredProviders,
    models,
  };
}

/**
 * Resolves a Vercel AI SDK `LanguageModel` from `AI_PROVIDER` (default `google`),
 * `AI_MODEL`, optional UI-selected `{ provider, model }`, and the provider's BYO API key.
 */
export function resolveAiModel(
  env: NodeJS.ProcessEnv = process.env,
  selection?: AiModelSelection,
): LanguageModel {
  const provider = normalizeProvider(selection?.provider ?? env.AI_PROVIDER);
  const explicitModel = selection?.model?.trim();

  if (explicitModel && !isAllowlistedModelForProvider(provider, explicitModel, env)) {
    throw new HttpRequestError(
      400,
      `Model "${explicitModel}" is not supported for provider "${provider}".`,
      'INVALID_AI_MODEL',
    );
  }

  const envDefaultProvider = resolveDefaultProviderSafe(env.AI_PROVIDER);
  const fallbackModel =
    provider === envDefaultProvider
      ? env.AI_MODEL?.trim() || DEFAULT_AI_MODELS[provider]
      : DEFAULT_AI_MODELS[provider];

  const modelId = explicitModel || fallbackModel;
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
