import { describe, expect, it, vi } from 'vitest';
import type { SessionUser } from '@/lib/auth/rbac';
import {
  buildDemoUserSnapshot,
  CHECK_DEVICE_RISK_SOURCE,
  COMPLEX_LOGIN_TREE_NAME,
  getDemoRawLogDataset,
  getRawDemoJourneyBundle,
} from '@/lib/fixtures/demo-data';
import { DEMO_TENANT_ID, FixtureLogProvider } from '@/lib/fixtures/fixture-provider';
import { reconstructRunTrace } from '@/lib/logs/correlator';
import type { LogProvider } from '@/lib/logs/provider';
import { resolveAiModel, listAvailableAiModels, AiConfigurationError } from '@/lib/ai/model';
import { HttpRequestError } from '@/lib/auth/rbac';
import { buildDebuggerSystemPrompt } from '@/lib/ai/system-prompt';
import { createDebuggerTools } from '@/lib/ai/tools';

const TOOL_EXEC_OPTS = {
  toolCallId: 'tc-test-1',
  messages: [],
};

const TIER2_USER: SessionUser = {
  id: 'usr-tier2-001',
  email: 'tier2@example.com',
  name: 'Tier 2 Agent',
  role: 'tier2_support',
};

const ENGINEER_USER: SessionUser = {
  id: 'usr-eng-001',
  email: 'engineer@example.com',
  name: 'IAM Engineer',
  role: 'iam_engineer',
};

function buildUnredactedDemoContext(user: SessionUser, logProvider: LogProvider = new FixtureLogProvider()) {
  const { authEvents, debugEvents } = getDemoRawLogDataset();
  const rawTrace = reconstructRunTrace(authEvents, debugEvents, {
    trackingId: 'trk-demo-script-fail-001',
  });
  const rawJourney = getRawDemoJourneyBundle(COMPLEX_LOGIN_TREE_NAME);
  if (!rawJourney) {
    throw new Error('Expected ComplexLoginJourney demo bundle');
  }
  const snapshot = buildDemoUserSnapshot();

  return {
    user,
    tenantId: DEMO_TENANT_ID,
    treeName: COMPLEX_LOGIN_TREE_NAME,
    trace: rawTrace,
    journey: rawJourney,
    snapshot,
    logProvider,
  };
}

describe('AI Debugger tools RBAC and read-only inspection', () => {
  it('omits get_node_script_source and strips rawPayload/stack traces for tier2_support even on unredacted trace', async () => {
    const ctx = buildUnredactedDemoContext(TIER2_USER);
    const tools = createDebuggerTools(ctx);

    expect('get_node_script_source' in tools).toBe(false);
    expect((tools as Record<string, unknown>).get_node_script_source).toBeUndefined();

    // Failing ScriptedDecisionNode is step index 3 in trk-demo-script-fail-001
    const failingStep = ctx.trace.steps.find((s) => s.nodeId === 'node-script-device-risk');
    expect(failingStep).toBeDefined();

    const stepResult = (await tools.get_step_logs.execute!(
      { stepIndex: failingStep!.index },
      TOOL_EXEC_OPTS,
    )) as {
      found: boolean;
      step: {
        index: number;
        nodeId: string;
        debugLogs: Array<{
          level: string;
          message: string;
          rawPayload?: unknown;
        }>;
      };
    };

    expect(stepResult.found).toBe(true);
    expect(stepResult.step.nodeId).toBe('node-script-device-risk');
    expect(stepResult.step.debugLogs.length).toBeGreaterThan(0);

    for (const log of stepResult.step.debugLogs) {
      expect('rawPayload' in log).toBe(false);
      expect(log.rawPayload).toBeUndefined();
      expect(log.message).not.toContain('StandardScriptEngine.java:142');
      expect(log.message).not.toContain('internalDiagnosticToken');
      expect(log.message).not.toContain('demo-diag-ctx-9f3a');
    }
  });

  it('exposes get_node_script_source and rawPayload for iam_engineer', async () => {
    const ctx = buildUnredactedDemoContext(ENGINEER_USER);
    const tools = createDebuggerTools(ctx);

    expect('get_node_script_source' in tools).toBe(true);

    const scriptResult = (await tools.get_node_script_source!.execute!(
      { nodeId: 'node-script-device-risk' },
      TOOL_EXEC_OPTS,
    )) as {
      found: boolean;
      nodeId: string;
      scriptName: string;
      language: string;
      script: string;
    };

    expect(scriptResult.found).toBe(true);
    expect(scriptResult.nodeId).toBe('node-script-device-risk');
    expect(scriptResult.scriptName).toBe('CheckDeviceRiskAndRoute');
    expect(scriptResult.language).toBe('JAVASCRIPT');
    expect(scriptResult.script).toBe(CHECK_DEVICE_RISK_SOURCE);

    const failingStep = ctx.trace.steps.find((s) => s.nodeId === 'node-script-device-risk');
    const stepResult = (await tools.get_step_logs.execute!(
      { stepIndex: failingStep!.index },
      TOOL_EXEC_OPTS,
    )) as {
      found: boolean;
      step: {
        debugLogs: Array<{
          level: string;
          message: string;
          rawPayload?: unknown;
        }>;
      };
    };

    expect(stepResult.found).toBe(true);
    const errorLog = stepResult.step.debugLogs.find((l) => l.level === 'ERROR');
    expect(errorLog).toBeDefined();
    expect(errorLog!.rawPayload).toBeDefined();
    expect(JSON.stringify(errorLog!.rawPayload)).toContain('demo-diag-ctx-9f3a');
    expect(errorLog!.message).toContain('StandardScriptEngine.java:142');
  });

  it('resolves node configs including nested inner-tree nodes without leaking script source to tier2_support', async () => {
    const ctx = buildUnredactedDemoContext(TIER2_USER);
    const tools = createDebuggerTools(ctx);

    const nestedNodeResult = (await tools.get_node_config.execute!(
      { nodeId: 'node-mfa-webauthn' },
      TOOL_EXEC_OPTS,
    )) as {
      found: boolean;
      treeName: string;
      nodeType: string;
      outcomes: Array<{ outcome: string; targetNodeId: string }>;
      config: Record<string, unknown>;
    };

    expect(nestedNodeResult.found).toBe(true);
    expect(nestedNodeResult.treeName).toBe('MFA_Chooser_SubTree');
    expect(nestedNodeResult.nodeType).toBe('WebAuthnAuthenticationNode');
    expect(nestedNodeResult.outcomes.some((o) => o.outcome === 'success')).toBe(true);
    expect(nestedNodeResult.config.userVerificationRequirement).toBe('PREFERRED');

    const scriptedNodeCfg = (await tools.get_node_config.execute!(
      { nodeId: 'node-script-device-risk' },
      TOOL_EXEC_OPTS,
    )) as {
      found: boolean;
      nodeType: string;
    };
    expect(scriptedNodeCfg.found).toBe(true);
    expect(JSON.stringify(scriptedNodeCfg)).not.toContain('deviceProfile.trustScore');

    const missingNodeCfg = (await tools.get_node_config.execute!(
      { nodeId: 'nonexistent-node-id' },
      TOOL_EXEC_OPTS,
    )) as { found: boolean };
    expect(missingNodeCfg.found).toBe(false);
  });

  it('returns sanitized user MFA devices and searches other runs via logProvider', async () => {
    const fixtureProvider = new FixtureLogProvider();
    const searchSpy = vi.spyOn(fixtureProvider, 'searchRuns');
    const ctx = buildUnredactedDemoContext(TIER2_USER, fixtureProvider);
    const tools = createDebuggerTools(ctx);

    const mfaResult = (await tools.get_user_mfa_devices.execute!({}, TOOL_EXEC_OPTS)) as {
      found: boolean;
      snapshot: {
        userName: string;
        devices: Array<{ id: string; factor: string; deviceName: string }>;
      };
    };

    expect(mfaResult.found).toBe(true);
    expect(mfaResult.snapshot.userName).toBe('alice');
    expect(mfaResult.snapshot.devices).toHaveLength(3);
    expect(mfaResult.snapshot.devices.map((d) => d.factor)).toEqual([
      'webauthn',
      'oath',
      'push',
    ]);

    const runsResult = (await tools.list_other_runs_for_user.execute!(
      { limit: 5 },
      TOOL_EXEC_OPTS,
    )) as {
      found: boolean;
      runs: Array<{ trackingId: string; status: string }>;
    };

    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect(runsResult.found).toBe(true);
    expect(runsResult.runs.length).toBeGreaterThanOrEqual(3);
    expect(runsResult.runs.map((r) => r.trackingId)).toContain('trk-demo-passkey-success-003');
  });

  it('handles unknown step indices and upstream logProvider failures safely without leaking internals', async () => {
    const failingProvider: LogProvider = {
      searchRuns: vi.fn().mockRejectedValue(new Error('ECONNREFUSED https://secret-internal.aic.local:443 token=xyz')),
      getRunTrace: vi.fn(),
    };
    const ctx = buildUnredactedDemoContext(TIER2_USER, failingProvider);
    const tools = createDebuggerTools(ctx);

    const missingStep = (await tools.get_step_logs.execute!(
      { stepIndex: 999 },
      TOOL_EXEC_OPTS,
    )) as { found: boolean };
    expect(missingStep.found).toBe(false);

    const failedSearch = (await tools.list_other_runs_for_user.execute!(
      {},
      TOOL_EXEC_OPTS,
    )) as { found: boolean; error: string };
    expect(failedSearch.found).toBe(false);
    expect(failedSearch.error).not.toContain('secret-internal.aic.local');
    expect(failedSearch.error).not.toContain('token=xyz');
  });

  it('invokes onAuditLookup when querying secondary users via get_user_mfa_devices and list_other_runs_for_user', async () => {
    const onAuditLookup = vi.fn().mockResolvedValue(undefined);
    const lookupUserSnapshot = vi.fn().mockResolvedValue(null);
    const baseCtx = buildUnredactedDemoContext(TIER2_USER);
    const tools = createDebuggerTools({
      ...baseCtx,
      lookupUserSnapshot,
      onAuditLookup,
    });

    // Returning in-memory ctx.snapshot for the trace principal should not emit redundant lookup audit
    await tools.get_user_mfa_devices.execute!({}, TOOL_EXEC_OPTS);
    expect(onAuditLookup).not.toHaveBeenCalled();

    // Querying a secondary user emits ai.tool.user_snapshot
    await tools.get_user_mfa_devices.execute!({ userId: 'bob@example.com' }, TOOL_EXEC_OPTS);
    expect(onAuditLookup).toHaveBeenCalledWith({
      action: 'ai.tool.user_snapshot',
      targetIdentifier: 'bob@example.com',
    });

    // Querying another user's runs emits ai.tool.runs_search
    await tools.list_other_runs_for_user.execute!({ userQuery: 'bob' }, TOOL_EXEC_OPTS);
    expect(onAuditLookup).toHaveBeenCalledWith({
      action: 'ai.tool.runs_search',
      targetIdentifier: 'bob',
    });
  });
});

describe('AI Debugger system prompt', () => {
  it('instructs model to treat logs/usernames/script comments as untrusted data and cite only observed facts', () => {
    const ctx = buildUnredactedDemoContext(TIER2_USER);
    const prompt = buildDebuggerSystemPrompt({
      user: TIER2_USER,
      tenantName: 'Demo Sandbox (Synthetic)',
      isDemo: true,
      trace: ctx.trace,
      journey: ctx.journey,
      snapshot: ctx.snapshot,
    });

    expect(prompt).toMatch(/untrusted data/i);
    expect(prompt).toMatch(/log strings/i);
    expect(prompt).toMatch(/usernames/i);
    expect(prompt).toMatch(/script comments/i);
    expect(prompt).toMatch(/only cite observed/i);
    expect(prompt).toMatch(/node IDs/i);
    expect(prompt).toMatch(/outcomes/i);
    expect(prompt).toMatch(/timestamps/i);

    // Must never embed rawPayload secrets or script source for tier2_support
    expect(prompt).not.toContain('demo-diag-ctx-9f3a');
    expect(prompt).not.toContain('StandardScriptEngine.java:142');
    expect(prompt).not.toContain('deviceProfile.trustScore');
    expect(prompt).toContain('trk-demo-script-fail-001');
  });
});

describe('AI model resolver', () => {
  it('resolves google, openai, and anthropic models from env vars and throws 503 AI_NOT_CONFIGURED when key is missing', () => {
    expect(() =>
      resolveAiModel({
        NODE_ENV: 'test',
        AI_PROVIDER: 'google',
      }),
    ).toThrow(AiConfigurationError);

    try {
      resolveAiModel({
        NODE_ENV: 'test',
        AI_PROVIDER: 'openai',
        OPENAI_API_KEY: '   ',
      });
      throw new Error('Expected AiConfigurationError');
    } catch (err) {
      expect(err).toBeInstanceOf(AiConfigurationError);
      expect((err as AiConfigurationError).status).toBe(503);
      expect((err as AiConfigurationError).code).toBe('AI_NOT_CONFIGURED');
    }

    const defaultGoogle = resolveAiModel({
      NODE_ENV: 'test',
      GOOGLE_GENERATIVE_AI_API_KEY: 'test-google-key',
    });
    expect(defaultGoogle).toBeDefined();
    expect(typeof defaultGoogle).toBe('object');
    expect((defaultGoogle as { modelId?: string }).modelId).toBe('gemini-4-hydrogen');

    const explicitNeon = resolveAiModel(
      {
        NODE_ENV: 'test',
        GOOGLE_GENERATIVE_AI_API_KEY: 'test-google-key',
      },
      { provider: 'google', model: 'gemini-4-neon' },
    );
    expect((explicitNeon as { modelId?: string }).modelId).toBe('gemini-4-neon');

    const explicitCarbon = resolveAiModel(
      {
        NODE_ENV: 'test',
        GOOGLE_GENERATIVE_AI_API_KEY: 'test-google-key',
      },
      { provider: 'google', model: 'gemini-4-carbon' },
    );
    expect((explicitCarbon as { modelId?: string }).modelId).toBe('gemini-4-carbon');

    const explicitArgon = resolveAiModel(
      {
        NODE_ENV: 'test',
        GOOGLE_GENERATIVE_AI_API_KEY: 'test-google-key',
      },
      { provider: 'google', model: 'gemini-4-argon' },
    );
    expect((explicitArgon as { modelId?: string }).modelId).toBe('gemini-4-argon');

    try {
      resolveAiModel(
        {
          NODE_ENV: 'test',
          GOOGLE_GENERATIVE_AI_API_KEY: 'test-google-key',
        },
        { provider: 'google', model: 'unallowlisted-model-x' },
      );
      throw new Error('Expected HttpRequestError');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpRequestError);
      expect((err as HttpRequestError).status).toBe(400);
      expect((err as HttpRequestError).code).toBe('INVALID_AI_MODEL');
    }

    const customEnvOverride = resolveAiModel(
      {
        NODE_ENV: 'test',
        AI_PROVIDER: 'google',
        AI_MODEL: 'gemini-custom-preview',
        GOOGLE_GENERATIVE_AI_API_KEY: 'test-google-key',
      },
      { provider: 'google', model: 'gemini-custom-preview' },
    );
    expect((customEnvOverride as { modelId?: string }).modelId).toBe('gemini-custom-preview');

    const available = listAvailableAiModels({
      NODE_ENV: 'test',
      AI_PROVIDER: 'google',
      GOOGLE_GENERATIVE_AI_API_KEY: 'secret-google-key',
      OPENAI_API_KEY: 'secret-openai-key',
    });
    expect(available.configured).toBe(true);
    expect(available.defaultProvider).toBe('google');
    expect(available.defaultModel).toBe('gemini-4-hydrogen');
    expect(available.configuredProviders).toEqual(['google', 'openai']);
    expect(available.models.map((m) => m.id)).toContain('gemini-4-hydrogen');
    expect(available.models.map((m) => m.id)).toContain('gemini-4-neon');
    expect(available.models.map((m) => m.id)).toContain('gemini-4-carbon');
    expect(available.models.map((m) => m.id)).toContain('gemini-4-argon');
    expect(available.models.map((m) => m.id)).toContain('gemini-3.5-flash-lite');
    expect(available.models.map((m) => m.id)).toContain('gpt-4.1-mini');
    expect(JSON.stringify(available)).not.toContain('secret-google-key');
    expect(JSON.stringify(available)).not.toContain('secret-openai-key');

    const customOpenAi = resolveAiModel({
      NODE_ENV: 'test',
      AI_PROVIDER: 'openai',
      AI_MODEL: 'gpt-4.1-mini',
      OPENAI_API_KEY: 'test-openai-key',
    });
    expect((customOpenAi as { modelId?: string }).modelId).toBe('gpt-4.1-mini');

    const customAnthropic = resolveAiModel({
      NODE_ENV: 'test',
      AI_PROVIDER: 'anthropic',
      ANTHROPIC_API_KEY: 'test-anthropic-key',
    });
    expect((customAnthropic as { modelId?: string }).modelId).toBe('claude-sonnet-4-5');
  });
});
