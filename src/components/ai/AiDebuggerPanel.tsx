'use client';

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, getToolName, isToolUIPart } from 'ai';
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Lock,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { UserRole } from '@/db/schema';
import type {
  AiModelOption,
  AiProvider,
  AvailableAiModelsResponse,
} from '@/lib/ai/model';
import type { JourneyBundle } from '@/lib/aic/journeys';
import type { JourneyTrace } from '@/lib/logs/provider';
import type { DebugLogSource } from '@/lib/logs/sources';
import { AiMarkdown } from './AiMarkdown';

const MODEL_STORAGE_KEY = 'journeytrace.ai.model';

const PROVIDER_LABELS: Record<AiProvider, string> = {
  google: 'Google Gemini',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
};

function toModelKey(provider: AiProvider, model: string): string {
  return `${provider}:${model}`;
}

export interface AiDebuggerPanelProps {
  tenantId: string;
  tenantName: string;
  isDemo: boolean;
  userRole: UserRole;
  trace: JourneyTrace | null;
  journey: JourneyBundle | null;
  selectedNodeId: string | null;
  activeStepIndex: number | null;
  beginTime?: string;
  endTime?: string;
  debugSources?: DebugLogSource[];
  isExpanded?: boolean;
  onTenantAsleep?: (message: string, httpStatus?: number | null) => void;
}

const QUICK_PROMPTS = [
  'Why did this fail?',
  'Explain failing node script',
  'Check MFA/passkey mismatch',
  'Draft support summary',
] as const;

interface ParsedApiError {
  message: string;
  code?: string;
  httpStatus?: number | null;
}

function parseApiError(error: Error): ParsedApiError {
  const raw = error.message?.trim() || 'Unable to reach AI Debugger.';
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as {
        error?: unknown;
        code?: unknown;
        httpStatus?: unknown;
      };
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        return {
          message: parsed.error.trim(),
          code: typeof parsed.code === 'string' ? parsed.code : undefined,
          httpStatus: typeof parsed.httpStatus === 'number' ? parsed.httpStatus : null,
        };
      }
    } catch {
      // Fall through to raw string message
    }
  }
  return { message: raw };
}

function getToolStatusMeta(state: string): { label: string; className: string } {
  switch (state) {
    case 'output-available':
      return {
        label: 'Done',
        className:
          'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300',
      };
    case 'output-error':
      return {
        label: 'Error',
        className: 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-200',
      };
    case 'output-denied':
      return {
        label: 'Denied',
        className: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-200',
      };
    default:
      return {
        label: 'Running…',
        className: 'bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-200',
      };
  }
}

function formatJsonBlock(value: unknown): string {
  if (value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function CopyResponseButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  if (!text.trim()) return null;

  async function handleCopy() {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard errors
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label="Copy AI response"
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
    >
      {copied ? (
        <>
          <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <span>Copied</span>
        </>
      ) : (
        <>
          <Copy className="h-3 w-3" aria-hidden="true" />
          <span>Copy</span>
        </>
      )}
    </button>
  );
}

interface AiDebuggerChatSessionProps {
  tenantId: string;
  tenantName: string;
  isDemo: boolean;
  userRole: UserRole;
  trace: JourneyTrace;
  selectedNodeId: string | null;
  activeStepIndex: number | null;
  beginTime?: string;
  endTime?: string;
  selectedProvider?: AiProvider;
  selectedModel?: string;
  debugSources?: DebugLogSource[];
  isExpanded?: boolean;
  onTenantAsleep?: (message: string, httpStatus?: number | null) => void;
}

function AiDebuggerChatSession({
  tenantId,
  tenantName,
  isDemo,
  userRole,
  trace,
  selectedNodeId,
  activeStepIndex,
  beginTime,
  endTime,
  selectedProvider,
  selectedModel,
  debugSources,
  isExpanded = false,
  onTenantAsleep,
}: AiDebuggerChatSessionProps) {
  const inputId = useId();
  const [input, setInput] = useState('');
  const [promptsOpen, setPromptsOpen] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const chatId = `${tenantId}:${trace.run.trackingId}:${userRole}`;
  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: '/api/ai/debug',
        body: {
          tenantId,
          trackingId: trace.run.trackingId,
          treeName: trace.run.treeName,
          beginTime,
          endTime,
          selectedNodeId,
          activeStepIndex,
          ...(debugSources !== undefined ? { debugSources } : {}),
          ...(selectedProvider ? { provider: selectedProvider } : {}),
          ...(selectedModel ? { model: selectedModel } : {}),
        },
      }),
    [
      tenantId,
      trace.run.trackingId,
      trace.run.treeName,
      beginTime,
      endTime,
      selectedNodeId,
      activeStepIndex,
      debugSources,
      selectedProvider,
      selectedModel,
    ],
  );

  const { messages, sendMessage, status, error, stop, regenerate, setMessages, clearError } =
    useChat({
      id: chatId,
      transport,
      onError: (err) => {
        const parsed = parseApiError(err);
        if (parsed.code === 'TENANT_ASLEEP') {
          onTenantAsleep?.(parsed.message, parsed.httpStatus);
        }
      },
    });

  const isStreaming = status === 'streaming' || status === 'submitted';
  const parsedError = error ? parseApiError(error) : null;

  useEffect(() => {
    if (messages.length === 0) return;
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    messagesEndRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
      block: 'nearest',
    });
  }, [messages.length, status]);

  function handleSendText(rawText: string) {
    const trimmed = rawText.trim();
    if (!trimmed || isStreaming) {
      return;
    }
    if (error) {
      clearError();
    }
    void sendMessage({ text: trimmed });
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isStreaming) {
      return;
    }
    setInput('');
    handleSendText(trimmed);
  }

  function handleTextareaKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }
      event.currentTarget.form?.requestSubmit();
    }
  }

  const runStatusBadge =
    trace.run.status === 'success'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/60 dark:text-emerald-300'
      : trace.run.status === 'failure'
        ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900/70 dark:bg-rose-950/60 dark:text-rose-300'
        : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/60 dark:text-amber-300';

  const showQuickPrompts = messages.length === 0 || promptsOpen;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Run Context & RBAC Strip */}
      <div className="shrink-0 space-y-1.5 border-b border-slate-200 bg-slate-50/70 px-4 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/40">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold capitalize ${runStatusBadge}`}
            >
              {trace.run.status}
            </span>
            <span className="truncate font-mono text-[11px] font-medium text-slate-800 dark:text-slate-200">
              {trace.run.trackingId}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            {messages.length > 0 ? (
              <button
                type="button"
                onClick={() => setPromptsOpen((prev) => !prev)}
                aria-expanded={showQuickPrompts}
                className="inline-flex min-h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
              >
                <Sparkles className="h-3 w-3 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                <span>Prompts</span>
                <ChevronDown
                  className={`h-3 w-3 transition-transform ${showQuickPrompts ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
            ) : null}

            {messages.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  clearError();
                  setMessages([]);
                }}
                disabled={isStreaming}
                aria-label="Clear conversation"
                className="inline-flex min-h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                <span>Clear</span>
              </button>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400">
          <span className="truncate font-medium text-slate-700 dark:text-slate-300">
            {tenantName}
            {isDemo ? ' (Demo)' : ''}
          </span>
          <span aria-hidden="true">•</span>
          <span className="truncate font-mono">{trace.run.treeName}</span>
          <span aria-hidden="true">•</span>
          <span>{trace.run.principal || 'Anonymous'}</span>
        </div>

        {selectedNodeId || activeStepIndex !== null ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {selectedNodeId ? (
              <span className="rounded bg-blue-50 px-1.5 py-0.5 font-mono text-blue-800 dark:bg-blue-950/70 dark:text-blue-200">
                node: {selectedNodeId}
              </span>
            ) : null}
            {activeStepIndex !== null && trace.steps[activeStepIndex] ? (
              <span className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                step #{trace.steps[activeStepIndex].index}
              </span>
            ) : null}
          </div>
        ) : null}

        {userRole === 'tier2_support' ? (
          <div className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200">
            <Lock className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
            <span>
              <strong>Tier-2 Support Mode:</strong> Script source and raw payloads are withheld on
              the server; answers use sanitized logs, configs, and MFA metadata.
            </span>
          </div>
        ) : null}
      </div>

      {/* Quick Prompts */}
      {showQuickPrompts ? (
        <div className="shrink-0 border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
          <p className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <Sparkles className="h-3 w-3 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <span>Quick Prompts</span>
          </p>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={isStreaming}
                onClick={() => handleSendText(prompt)}
                className="inline-flex min-h-7 items-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-left text-[11px] font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:border-blue-700 dark:hover:bg-blue-950/60 dark:hover:text-blue-200"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Messages List */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-xs">
        <div className={isExpanded ? 'mx-auto w-full max-w-4xl space-y-3' : 'space-y-3'}>
        {messages.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-4 text-center text-slate-500 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
            <Bot className="mx-auto mb-2 h-5 w-5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <p className="font-medium text-slate-700 dark:text-slate-200">
              Ask about this journey run
            </p>
            <p className="mt-1 leading-relaxed text-[11px]">
              Pick a quick prompt above or ask a custom question. Responses cite only observed node
              IDs, outcomes, MFA factors, and timestamps.
            </p>
          </div>
        ) : (
          messages.map((message) => {
            const isUser = message.role === 'user';
            const fullResponseText = !isUser
              ? message.parts
                  .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
                  .map((p) => p.text)
                  .join('\n\n')
              : '';

            type MessageGroup =
              | { kind: 'text'; text: string; key: string }
              | { kind: 'tools'; tools: Array<Extract<(typeof message.parts)[number], { type: string }>>; key: string };

            const groups: MessageGroup[] = [];
            message.parts.forEach((part, idx) => {
              if (part.type === 'text') {
                if (part.text) {
                  groups.push({ kind: 'text', text: part.text, key: `${message.id}-text-${idx}` });
                }
              } else if (isToolUIPart(part)) {
                const last = groups[groups.length - 1];
                if (last && last.kind === 'tools') {
                  last.tools.push(part);
                } else {
                  groups.push({
                    kind: 'tools',
                    tools: [part],
                    key: `${message.id}-tools-${idx}`,
                  });
                }
              }
            });

            return (
              <article
                key={message.id}
                aria-label={isUser ? 'User prompt' : 'AI Debugger response'}
                className={`rounded-xl border p-3.5 ${
                  isUser
                    ? 'ml-6 border-blue-200 bg-blue-50/80 text-slate-900 dark:border-blue-900/70 dark:bg-blue-950/40 dark:text-slate-100'
                    : 'border-slate-200 bg-slate-50/70 text-slate-900 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-100'
                }`}
              >
                <div className="mb-2 flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <span>{isUser ? 'You' : 'AI Debugger'}</span>
                  {!isUser ? <CopyResponseButton text={fullResponseText} /> : null}
                </div>

                <div className="space-y-3">
                  {groups.map((group) => {
                    if (group.kind === 'text') {
                      if (isUser) {
                        return (
                          <div
                            key={group.key}
                            className="whitespace-pre-wrap break-words leading-relaxed text-slate-800 dark:text-slate-200"
                          >
                            {group.text}
                          </div>
                        );
                      }
                      return (
                        <AiMarkdown
                          key={group.key}
                          content={group.text}
                          isExpanded={isExpanded}
                        />
                      );
                    }

                    const toolParts = group.tools.filter((t) => isToolUIPart(t));
                    const uniqueNames = Array.from(new Set(toolParts.map((t) => getToolName(t))));
                    const anyRunning = toolParts.some(
                      (t) =>
                        t.state !== 'output-available' &&
                        t.state !== 'output-error' &&
                        t.state !== 'output-denied',
                    );
                    const anyError = toolParts.some((t) => t.state === 'output-error');
                    const anyDenied = toolParts.some((t) => t.state === 'output-denied');
                    const groupStatusMeta = anyRunning
                      ? getToolStatusMeta('input-streaming')
                      : anyError
                        ? getToolStatusMeta('output-error')
                        : anyDenied
                          ? getToolStatusMeta('output-denied')
                          : getToolStatusMeta('output-available');

                    return (
                      <details
                        key={group.key}
                        className="group/tools rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
                      >
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/70">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <ChevronRight
                              className="h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform group-open/tools:rotate-90"
                              aria-hidden="true"
                            />
                            <Wrench className="h-3 w-3 shrink-0 text-slate-500" aria-hidden="true" />
                            <span className="truncate">
                              Used {toolParts.length} tool{toolParts.length === 1 ? '' : 's'}:{' '}
                              <code className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                                {uniqueNames.join(', ')}
                              </code>
                            </span>
                          </span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${groupStatusMeta.className}`}
                          >
                            {groupStatusMeta.label}
                          </span>
                        </summary>

                        <div className="space-y-1.5 border-t border-slate-200 p-2 dark:border-slate-800">
                          {toolParts.map((part, tIdx) => {
                            const toolName = getToolName(part);
                            const statusMeta = getToolStatusMeta(part.state);
                            const inputText = formatJsonBlock(part.input);
                            const outputText =
                              part.state === 'output-available'
                                ? formatJsonBlock(part.output)
                                : part.state === 'output-error'
                                  ? part.errorText
                                  : '';

                            return (
                              <details
                                key={part.toolCallId || `${group.key}-${tIdx}`}
                                className="group/item rounded-md border border-slate-200/80 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/60"
                              >
                                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100/70 dark:text-slate-200 dark:hover:bg-slate-800/60">
                                  <span className="flex min-w-0 items-center gap-1.5">
                                    <ChevronRight
                                      className="h-3 w-3 shrink-0 text-slate-400 transition-transform group-open/item:rotate-90"
                                      aria-hidden="true"
                                    />
                                    <code className="truncate font-mono text-[10px]">
                                      {toolName}
                                    </code>
                                  </span>
                                  <span
                                    className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${statusMeta.className}`}
                                  >
                                    {statusMeta.label}
                                  </span>
                                </summary>

                                <div className="space-y-2 border-t border-slate-200 p-2 text-[11px] dark:border-slate-800">
                                  {inputText ? (
                                    <div>
                                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                        Input
                                      </div>
                                      <pre
                                        role="region"
                                        aria-label={`${toolName} input`}
                                        tabIndex={0}
                                        className="max-h-36 overflow-auto rounded bg-slate-950 p-2 font-mono text-[10px] text-slate-100"
                                      >
                                        <code>{inputText}</code>
                                      </pre>
                                    </div>
                                  ) : null}
                                  {outputText ? (
                                    <div>
                                      <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                        {part.state === 'output-error' ? 'Error' : 'Output'}
                                      </div>
                                      <pre
                                        role="region"
                                        aria-label={`${toolName} output`}
                                        tabIndex={0}
                                        className="max-h-48 overflow-auto rounded bg-slate-950 p-2 font-mono text-[10px] text-slate-100"
                                      >
                                        <code>{outputText}</code>
                                      </pre>
                                    </div>
                                  ) : null}
                                </div>
                              </details>
                            );
                          })}
                        </div>
                      </details>
                    );
                  })}
                </div>
              </article>
            );
          })
        )}

        {isStreaming ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-[11px] text-blue-900 dark:border-blue-900/70 dark:bg-blue-950/40 dark:text-blue-200">
            <span>
              {status === 'submitted'
                ? 'Analyzing run context and tools…'
                : 'Streaming AI response…'}
            </span>
            <button
              type="button"
              onClick={() => void stop()}
              className="inline-flex min-h-7 items-center gap-1 rounded-md border border-blue-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-200 dark:hover:bg-slate-800"
            >
              <Square className="h-3 w-3" aria-hidden="true" />
              <span>Stop</span>
            </button>
          </div>
        ) : null}

        {parsedError ? (
          <div
            role="alert"
            className="space-y-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/40 dark:text-rose-200"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">
                  {parsedError.code === 'AI_NOT_CONFIGURED'
                    ? 'AI Provider Not Configured'
                    : 'AI Debugger Error'}
                </p>
                <p className="leading-relaxed">{parsedError.message}</p>
                {parsedError.code === 'AI_NOT_CONFIGURED' ? (
                  <p className="text-[11px] opacity-90">
                    Configure <code className="font-mono">GOOGLE_GENERATIVE_AI_API_KEY</code> (or set{' '}
                    <code className="font-mono">AI_PROVIDER</code> to{' '}
                    <code className="font-mono">openai</code> /{' '}
                    <code className="font-mono">anthropic</code> with its matching key) in your
                    environment.
                  </p>
                ) : null}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void regenerate()}
                className="inline-flex min-h-7 items-center gap-1 rounded-md border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-200 dark:hover:bg-slate-800"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Retry</span>
              </button>
              <button
                type="button"
                onClick={() => clearError()}
                className="inline-flex min-h-7 items-center rounded-md px-2 py-1 text-[11px] font-medium text-rose-800 hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 dark:text-rose-200 dark:hover:bg-rose-900/40"
              >
                Dismiss
              </button>
            </div>
          </div>
        ) : null}

        <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Prompt Input Form */}
      <form
        onSubmit={handleFormSubmit}
        className="shrink-0 border-t border-slate-200 p-3 dark:border-slate-800"
      >
        <div className={isExpanded ? 'mx-auto w-full max-w-4xl space-y-2' : 'space-y-2'}>
          <label htmlFor={inputId} className="sr-only">
            Ask the AI Debugger about this journey run
          </label>
          <textarea
            id={inputId}
            rows={isExpanded ? 3 : 2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleTextareaKeyDown}
            disabled={isStreaming}
            placeholder="Ask why this run failed, check MFA alignment, or draft a ticket summary…"
            className="w-full resize-y rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              Enter to send • Shift+Enter for newline
            </span>
            <button
              type="submit"
              disabled={isStreaming || !input.trim()}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Send</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function ModelPickerBar({
  catalog,
  loading,
  selectedKey,
  onSelectKey,
}: {
  catalog: AvailableAiModelsResponse | null;
  loading: boolean;
  selectedKey: string;
  onSelectKey: (key: string) => void;
}) {
  const selectId = useId();

  const groupedModels = useMemo(() => {
    if (!catalog) return [];
    const groups = new Map<AiProvider, AiModelOption[]>();
    for (const option of catalog.models) {
      const existing = groups.get(option.provider) ?? [];
      existing.push(option);
      groups.set(option.provider, existing);
    }
    return Array.from(groups.entries());
  }, [catalog]);

  const selectedOption = useMemo(
    () =>
      catalog?.models.find((m) => toModelKey(m.provider, m.id) === selectedKey) ?? null,
    [catalog, selectedKey],
  );

  return (
    <div className="border-b border-slate-200 bg-slate-50/90 px-4 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/60">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={selectId}
          className="shrink-0 text-[11px] font-medium text-slate-600 dark:text-slate-400"
        >
          Model
        </label>
        {loading ? (
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Loading models…
          </span>
        ) : catalog && catalog.configured && catalog.models.length > 0 ? (
          <select
            id={selectId}
            value={selectedKey}
            onChange={(e) => onSelectKey(e.target.value)}
            aria-label="Select AI Debugger model"
            className="min-w-0 max-w-[235px] flex-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            {groupedModels.length > 1
              ? groupedModels.map(([provider, options]) => (
                  <optgroup key={provider} label={PROVIDER_LABELS[provider]}>
                    {options.map((opt) => (
                      <option key={toModelKey(opt.provider, opt.id)} value={toModelKey(opt.provider, opt.id)}>
                        {opt.label}
                        {opt.isDefault ? ' (Default)' : ''}
                      </option>
                    ))}
                  </optgroup>
                ))
              : catalog.models.map((opt) => (
                  <option key={toModelKey(opt.provider, opt.id)} value={toModelKey(opt.provider, opt.id)}>
                    {opt.label}
                    {opt.isDefault ? ' (Default)' : ''}
                  </option>
                ))}
          </select>
        ) : (
          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
            No LLM API key configured
          </span>
        )}
      </div>
      {selectedOption ? (
        <p className="mt-1 truncate text-[10px] text-slate-500 dark:text-slate-400">
          {selectedOption.description}
        </p>
      ) : null}
    </div>
  );
}

export function AiDebuggerPanel({
  tenantId,
  tenantName,
  isDemo,
  userRole,
  trace,
  selectedNodeId,
  activeStepIndex,
  beginTime,
  endTime,
  debugSources,
  isExpanded = false,
  onTenantAsleep,
}: AiDebuggerPanelProps) {
  const [modelsCatalog, setModelsCatalog] = useState<AvailableAiModelsResponse | null>(null);
  const [loadingModels, setLoadingModels] = useState(true);
  const [selectedModelKey, setSelectedModelKey] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function loadModels() {
      try {
        const res = await fetch('/api/ai/models');
        if (!res.ok) {
          return;
        }
        const data = (await res.json()) as AvailableAiModelsResponse;
        if (cancelled) return;
        setModelsCatalog(data);

        let savedKey: string | null = null;
        try {
          savedKey = window.localStorage.getItem(MODEL_STORAGE_KEY);
        } catch {
          savedKey = null;
        }

        const hasSaved =
          savedKey &&
          data.models.some((opt) => toModelKey(opt.provider, opt.id) === savedKey);
        const fallbackKey = toModelKey(data.defaultProvider, data.defaultModel);
        const resolvedKey = hasSaved
          ? savedKey!
          : data.models.some((opt) => toModelKey(opt.provider, opt.id) === fallbackKey)
            ? fallbackKey
            : data.models[0]
              ? toModelKey(data.models[0].provider, data.models[0].id)
              : '';
        setSelectedModelKey(resolvedKey);
      } catch {
        // Leave catalog null; POST /api/ai/debug falls back to server defaults
      } finally {
        if (!cancelled) {
          setLoadingModels(false);
        }
      }
    }
    void loadModels();
    return () => {
      cancelled = true;
    };
  }, []);

  function handleSelectModelKey(nextKey: string) {
    setSelectedModelKey(nextKey);
    try {
      window.localStorage.setItem(MODEL_STORAGE_KEY, nextKey);
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }

  const activeSelection = useMemo(() => {
    if (!modelsCatalog || !selectedModelKey) {
      return undefined;
    }
    return modelsCatalog.models.find(
      (opt) => toModelKey(opt.provider, opt.id) === selectedModelKey,
    );
  }, [modelsCatalog, selectedModelKey]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0">
        <ModelPickerBar
          catalog={modelsCatalog}
          loading={loadingModels}
          selectedKey={selectedModelKey}
          onSelectKey={handleSelectModelKey}
        />
      </div>
      {!trace ? (
        <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs text-slate-600 dark:text-slate-300">
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-4 text-center dark:border-slate-800 dark:bg-slate-950/40">
            <Bot className="mx-auto mb-2 h-5 w-5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <p className="font-semibold text-slate-800 dark:text-slate-100">No Journey Run Selected</p>
            <p className="mt-1 leading-relaxed text-[11px] text-slate-500 dark:text-slate-400">
              Search and select an authentication run on the left to diagnose failures, inspect node
              behavior, and check MFA alignment with the AI Debugger.
            </p>
          </div>

          <dl className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/50">
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Tenant</dt>
              <dd className="font-medium">
                {tenantName}
                {isDemo ? ' (Demo)' : ''}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 dark:text-slate-400">Caller Role</dt>
              <dd className="font-mono">{userRole}</dd>
            </div>
          </dl>
        </div>
      ) : (
        <AiDebuggerChatSession
          key={`${tenantId}:${trace.run.trackingId}:${userRole}`}
          tenantId={tenantId}
          tenantName={tenantName}
          isDemo={isDemo}
          userRole={userRole}
          trace={trace}
          selectedNodeId={selectedNodeId}
          activeStepIndex={activeStepIndex}
          beginTime={beginTime}
          endTime={endTime}
          selectedProvider={activeSelection?.provider}
          selectedModel={activeSelection?.id}
          debugSources={debugSources}
          isExpanded={isExpanded}
          onTenantAsleep={onTenantAsleep}
        />
      )}
    </div>
  );
}
