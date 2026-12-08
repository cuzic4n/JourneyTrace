import type { CorrelatedDebugLog, JourneyTrace, JourneyTraceStep } from './provider';

const SEVERE_LOG_LEVELS = new Set(['ERROR', 'FATAL', 'SEVERE']);
const BENIGN_EXCEPTION_NEGATION_RE = /\b(?:no|zero|without)\s+exceptions?\b/gi;
const EXCEPTION_WORD_RE = /\b[a-z0-9_$]*exception\b/i;
const ERROR_CLASS_RE =
  /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|URIError|EvalError|ScriptError|InternalError|AssertionError|IllegalStateError|OutOfMemoryError|StackOverflowError|NoClassDefFoundError)\b/;
const STACK_FRAME_LINE_RE = /^\s*at\s+[\w.$<>]+\([^)]+:\d+(?::\d+)?\)/m;
const CAUSED_BY_LINE_RE = /^\s*Caused by:\s+/im;
const REDACTED_STACK_RE = /\[(?:Internal\s+)?stack trace redacted/i;

const STACK_FRAME_ONLY_RE = /^at\s+/i;
const STACK_MORE_LINE_RE = /^\.\.\.\s*\d+\s+more$/i;

/**
 * Returns true when a correlated debug log represents a runtime exception,
 * severe error, or stack trace (including WARN-level exceptions caught inside
 * a node that still returned a passing outcome).
 */
export function isExceptionDebugLog(log: CorrelatedDebugLog): boolean {
  if (SEVERE_LOG_LEVELS.has(log.level.toUpperCase())) {
    return true;
  }

  const message = log.message;
  if (!message) {
    return false;
  }

  const cleanedMessage = message.replace(BENIGN_EXCEPTION_NEGATION_RE, ' ');
  if (EXCEPTION_WORD_RE.test(cleanedMessage)) {
    return true;
  }

  return (
    ERROR_CLASS_RE.test(message) ||
    STACK_FRAME_LINE_RE.test(message) ||
    CAUSED_BY_LINE_RE.test(message) ||
    REDACTED_STACK_RE.test(message)
  );
}

/**
 * Returns all debug logs on `step` that represent runtime exceptions.
 */
export function getStepExceptionLogs(step: JourneyTraceStep): CorrelatedDebugLog[] {
  if (!Array.isArray(step.debugLogs) || step.debugLogs.length === 0) {
    return [];
  }
  return step.debugLogs.filter(isExceptionDebugLog);
}

/**
 * Extracts a concise single-line summary from an exception debug log for node cards
 * and inspector callouts, skipping raw stack frame lines.
 */
export function summarizeExceptionLog(log: CorrelatedDebugLog, maxChars = 140): string {
  const normalized = (log.message || '').replace(/\r\n/g, '\n');
  const meaningfulLines = normalized
    .split('\n')
    .map((line) => line.trim())
    .filter(
      (line) =>
        line.length > 0 && !STACK_FRAME_ONLY_RE.test(line) && !STACK_MORE_LINE_RE.test(line),
    );

  let combined = meaningfulLines[0] ?? `${log.level} event from ${log.source}`;
  const secondLine = meaningfulLines[1];
  if (secondLine && (/^Message\s*:/i.test(secondLine) || /^Caused by\s*:/i.test(secondLine))) {
    const cleanedSecond = secondLine.replace(/^Message\s*:\s*/i, '').trim();
    if (cleanedSecond) {
      combined = `${combined} — ${cleanedSecond}`;
    }
  }

  const collapsed = combined.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxChars) {
    return collapsed;
  }
  return `${collapsed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

/**
 * Counts exception logs across all steps in `trace` and returns the affected steps.
 */
export function countTraceExceptionLogs(trace: JourneyTrace | null): {
  totalExceptions: number;
  affectedSteps: JourneyTraceStep[];
} {
  if (!trace || !Array.isArray(trace.steps) || trace.steps.length === 0) {
    return { totalExceptions: 0, affectedSteps: [] };
  }

  let totalExceptions = 0;
  const affectedSteps: JourneyTraceStep[] = [];

  for (const step of trace.steps) {
    const count = getStepExceptionLogs(step).length;
    if (count > 0) {
      totalExceptions += count;
      affectedSteps.push(step);
    }
  }

  return { totalExceptions, affectedSteps };
}
