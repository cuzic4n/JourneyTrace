'use client';

import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowRight,
  Bot,
  KeyRound,
  Loader2,
  LogOut,
  Maximize2,
  Minimize2,
  Palette,
  PanelLeftOpen,
  ScrollText,
  Server,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { JourneyTraceLogo } from '@/components/JourneyTraceLogo';
import { ThemeToggle } from '@/components/ThemeToggle';
import type { UserRole } from '@/db/schema';
import type { JourneyBundle } from '@/lib/aic/journeys';
import type { SessionUser } from '@/lib/auth/session';
import {
  SITE_THEME_HEADER_ACCENT,
  getSiteThemeDefinition,
  type SiteThemeId,
} from '@/lib/theme/site-themes';
import { DEMO_TENANT_ID } from '@/lib/aic/constants';
import {
  findSubTreePath,
  resolveFailureTargetInBundle,
  resolveLogExceptionTargetsInBundle,
  resolveStepTargetInBundle,
} from '@/lib/graph/builder';
import {
  MAX_LOG_WINDOW_MS,
  TIME_WINDOW_PRESET_LABELS,
  type TimeWindowPreset,
} from '@/lib/logs/time-window';
import type { JourneyRunSummary, JourneyTrace } from '@/lib/logs/provider';
import {
  ALLOWED_DEBUG_LOG_SOURCES,
  DEFAULT_DEBUG_LOG_SOURCES,
  resolveTenantLogSources,
  type DebugLogSource,
} from '@/lib/logs/sources';
import {
  describeApiFailure,
  isAsleepApiFailure,
  prependActivityEntry,
  updateActivityEntry,
  type ActivityLogEntry,
  type ActivityStepItem,
} from '@/lib/replay/activity';
import {
  buildWorkbenchDeepLinkUrl,
  parseWorkbenchDeepLink,
} from '@/lib/replay/deep-link';
import {
  dismissFirstTenantBanner,
  readFirstTenantBannerDismissed,
  shouldShowFirstTenantOnboarding,
  subscribeFirstTenantBannerDismissed,
} from '@/lib/replay/onboarding';
import type { RunStatusFilter, SavedQueryRecord } from '@/lib/replay/saved-queries';
import { mergeTailedRuns } from '@/lib/replay/live-tail';
import { buildTicketSummaryMarkdown } from '@/lib/replay/ticket-summary';
import { getTrackingIdShortSuffix } from '@/lib/replay/tracking-id';
import type { SerializedTenant } from '@/lib/tenants/client-actions';
import { AiDebuggerPanel } from '@/components/ai/AiDebuggerPanel';
import { ActivityStatusBar } from './ActivityStatusBar';
import { JourneyCanvas } from './JourneyCanvas';
import { NodeInspector } from './NodeInspector';
import { ReplayScrubber } from './ReplayScrubber';
import { RunCompareModal } from './RunCompareModal';
import { RunSearchPanel, type RunSearchCriteria } from './RunSearchPanel';
import {
  TenantSelector,
  type TenantAsleepBannerState,
  type TenantTestActivityEvent,
} from './TenantSelector';
import { UserMfaDrawer } from './UserMfaDrawer';

export interface WorkbenchAiContext {
  tenantId: string;
  tenantName: string;
  isDemo: boolean;
  userRole: UserRole;
  trace: JourneyTrace | null;
  journey: JourneyBundle | null;
  selectedNodeId: string | null;
  activeStepIndex: number | null;
}

interface WorkbenchClientProps {
  user: SessionUser;
  initialTenants: SerializedTenant[];
  siteTheme?: SiteThemeId;
  renderAiPanel?: (ctx: WorkbenchAiContext) => ReactNode;
}

function resolveTraceWindow(
  run: JourneyRunSummary,
  searchWindow: { beginTime: string; endTime: string } | null,
): { beginTime: string; endTime: string } | null {
  const startMs = Date.parse(run.startTime);
  const endMs = Date.parse(run.endTime);
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
    const padMs = 5 * 60_000;
    const beginIso = new Date(startMs - padMs).toISOString();
    const maxEndMs = Math.min(endMs + padMs, startMs - padMs + MAX_LOG_WINDOW_MS);
    const endIso = new Date(Math.max(maxEndMs, startMs + 1000)).toISOString();
    return { beginTime: beginIso, endTime: endIso };
  }
  return searchWindow;
}

function buildTraceUrl(
  tenantId: string,
  run: JourneyRunSummary,
  searchWindow: { beginTime: string; endTime: string } | null,
  debugSources: DebugLogSource[],
): string {
  const resolved = resolveTraceWindow(run, searchWindow);
  const params = new URLSearchParams(resolved ?? undefined);
  params.set('debugSources', debugSources.length > 0 ? debugSources.join(',') : 'none');
  return `/api/tenants/${encodeURIComponent(tenantId)}/runs/${encodeURIComponent(run.trackingId)}?${params.toString()}`;
}

let activitySeq = 0;

function formatActivityClock(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function makeActivityEntry(params: {
  tenantName: string;
  title: string;
  detail?: string;
  steps?: ActivityStepItem[];
}): ActivityLogEntry {
  const now = Date.now();
  activitySeq += 1;
  return {
    id: `act-${now}-${activitySeq}`,
    startedAtMs: now,
    timestamp: formatActivityClock(now),
    tenantName: params.tenantName,
    title: params.title,
    detail: params.detail,
    status: 'running',
    steps: params.steps ?? [],
  };
}

export function WorkbenchClient({
  user,
  initialTenants,
  siteTheme = 'classic',
  renderAiPanel,
}: WorkbenchClientProps) {
  const router = useRouter();
  const headerAccentClass = SITE_THEME_HEADER_ACCENT[siteTheme] ?? null;
  const themeDef = getSiteThemeDefinition(siteTheme);

  const [selectedTenantId, setSelectedTenantId] = useState<string>(() => {
    const firstActiveReal = initialTenants.find((t) => !t.isDemo && t.isActive);
    if (firstActiveReal) return firstActiveReal.id;
    const demo = initialTenants.find((t) => t.id === DEMO_TENANT_ID || t.isDemo);
    return demo?.id ?? initialTenants[0]?.id ?? DEMO_TENANT_ID;
  });
  const [activeDebugSources, setActiveDebugSources] = useState<DebugLogSource[]>(() => {
    const firstActiveReal = initialTenants.find((t) => !t.isDemo && t.isActive);
    const demo = initialTenants.find((t) => t.id === DEMO_TENANT_ID || t.isDemo);
    const initial = firstActiveReal ?? demo ?? initialTenants[0];
    return resolveTenantLogSources(initial?.logSources);
  });
  const [selectedPreset, setSelectedPreset] = useState<TimeWindowPreset>(() => {
    const firstActiveReal = initialTenants.find((t) => !t.isDemo && t.isActive);
    const demo = initialTenants.find((t) => t.id === DEMO_TENANT_ID || t.isDemo);
    const initial = firstActiveReal ?? demo ?? initialTenants[0];
    const initialIsDemo = Boolean(initial?.isDemo || initial?.id === DEMO_TENANT_ID);
    return initialIsDemo ? '1h' : '15m';
  });
  const [activeRealm, setActiveRealm] = useState<string>(() => {
    const firstActiveReal = initialTenants.find((t) => !t.isDemo && t.isActive);
    const demo = initialTenants.find((t) => t.id === DEMO_TENANT_ID || t.isDemo);
    const initial = firstActiveReal ?? demo ?? initialTenants[0];
    return initial?.realm ?? 'alpha';
  });

  const [runs, setRuns] = useState<JourneyRunSummary[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchWindow, setSearchWindow] = useState<{ beginTime: string; endTime: string } | null>(
    null,
  );

  const [selectedRun, setSelectedRun] = useState<JourneyRunSummary | null>(null);
  const [trace, setTrace] = useState<JourneyTrace | null>(null);
  const [journey, setJourney] = useState<JourneyBundle | null>(null);
  const [activeBundle, setActiveBundle] = useState<JourneyBundle | null>(null);
  const [subTreePath, setSubTreePath] = useState<string[]>([]);
  const [loadingRun, setLoadingRun] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState<string | null>(null);
  const [journeyError, setJourneyError] = useState<string | null>(null);
  const [syncingTree, setSyncingTree] = useState(false);

  const [activeStepIndex, setActiveStepIndex] = useState<number | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const [runsPanelCollapsed, setRunsPanelCollapsed] = useState(false);
  const [activityEntries, setActivityEntries] = useState<ActivityLogEntry[]>([]);
  const [asleepError, setAsleepError] = useState<TenantAsleepBannerState | null>(null);
  const [mfaDrawerOpen, setMfaDrawerOpen] = useState(false);
  const [drawerUserSeed, setDrawerUserSeed] = useState<string | null>(null);
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [aiPanelWidth, setAiPanelWidth] = useState(480);
  const [aiPanelExpanded, setAiPanelExpanded] = useState(false);
  const [isResizingAiPanel, setIsResizingAiPanel] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const [liveTailActive, setLiveTailActive] = useState(false);
  const [liveTailLastPollAt, setLiveTailLastPollAt] = useState<string | null>(null);
  const [liveTailError, setLiveTailError] = useState<string | null>(null);
  const [newRunTrackingIds, setNewRunTrackingIds] = useState<Set<string>>(() => new Set());
  const [savedQueries, setSavedQueries] = useState<SavedQueryRecord[]>([]);
  const [compareModalOpen, setCompareModalOpen] = useState(false);
  const [compareTargetTrace, setCompareTargetTrace] = useState<JourneyTrace | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);

  const needsFirstTenantSetup = shouldShowFirstTenantOnboarding(user.role, initialTenants);
  const [onboardingBannerDismissedLocal, setOnboardingBannerDismissedLocal] = useState(false);
  const onboardingBannerDismissedStored = useSyncExternalStore(
    subscribeFirstTenantBannerDismissed,
    () => readFirstTenantBannerDismissed(),
    () => false,
  );
  const showOnboardingBanner =
    needsFirstTenantSetup && !onboardingBannerDismissedLocal && !onboardingBannerDismissedStored;

  function handleDismissOnboardingBanner() {
    setOnboardingBannerDismissedLocal(true);
    dismissFirstTenantBanner();
  }

  useEffect(() => {
    if (!aiPanelExpanded) return;
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape') {
        setAiPanelExpanded(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [aiPanelExpanded]);

  const handleAiResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (aiPanelExpanded) return;
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = aiPanelWidth;
      setIsResizingAiPanel(true);

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const maxWidth = Math.min(960, Math.floor(window.innerWidth * 0.68));
        const nextWidth = Math.max(
          380,
          Math.min(maxWidth, startWidth + (startX - moveEvent.clientX)),
        );
        setAiPanelWidth(nextWidth);
      };

      const handlePointerUp = () => {
        setIsResizingAiPanel(false);
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
      };

      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerUp);
    },
    [aiPanelExpanded, aiPanelWidth],
  );

  const activeRequestRef = useRef(0);
  const testActivityIdRef = useRef<string | null>(null);
  const lastSearchCriteriaRef = useRef<RunSearchCriteria | null>(null);
  const didHydrateDeepLinkRef = useRef(false);
  const compareRequestRef = useRef(0);
  const tailCookieRef = useRef<string | null>(null);
  const tailInFlightRef = useRef(false);
  const selectedPresetRef = useRef(selectedPreset);
  const activeDebugSourcesRef = useRef(activeDebugSources);

  useEffect(() => {
    selectedPresetRef.current = selectedPreset;
    activeDebugSourcesRef.current = activeDebugSources;
  }, [selectedPreset, activeDebugSources]);

  const selectedTenant =
    initialTenants.find((t) => t.id === selectedTenantId) ?? initialTenants[0] ?? null;
  const isDemo = Boolean(selectedTenant?.isDemo || selectedTenant?.id === DEMO_TENANT_ID);
  const activeTraceWindow = trace ? resolveTraceWindow(trace.run, searchWindow) : null;
  const failureTarget = useMemo(
    () => resolveFailureTargetInBundle(journey, trace),
    [journey, trace],
  );
  const logExceptionTargets = useMemo(
    () => resolveLogExceptionTargetsInBundle(journey, trace),
    [journey, trace],
  );
  const jumpableExceptionTargets = useMemo(
    () =>
      logExceptionTargets.filter(
        (target) => !failureTarget || target.stepIndex !== failureTarget.stepIndex,
      ),
    [logExceptionTargets, failureTarget],
  );
  const primaryExceptionTarget = jumpableExceptionTargets[0] ?? null;
  const activeStepTreeName = useMemo(() => {
    if (activeStepIndex === null || !journey || !trace) {
      return undefined;
    }
    return resolveStepTargetInBundle(journey, trace, activeStepIndex)?.treeName;
  }, [activeStepIndex, journey, trace]);

  function resetRunState() {
    activeRequestRef.current += 1;
    setRuns([]);
    setHasSearched(false);
    setSearchError(null);
    setSearchWindow(null);
    setSelectedRun(null);
    setTrace(null);
    setJourney(null);
    setActiveBundle(null);
    setSubTreePath([]);
    setJourneyError(null);
    setLoadingMessage(null);
    setActiveStepIndex(null);
    setSelectedNodeId(null);
    setActivityEntries([]);
    setAsleepError(null);
    setLiveTailActive(false);
    setLiveTailLastPollAt(null);
    setLiveTailError(null);
    tailCookieRef.current = null;
    tailInFlightRef.current = false;
    setNewRunTrackingIds(new Set());
    setCompareModalOpen(false);
    setCompareTargetTrace(null);
    setCompareError(null);
  }

  const hasAutoLoadedDemoRef = useRef(false);

  const handleLoadDemoInitial = useCallback(async (demoTenantId: string) => {
    const reqId = ++activeRequestRef.current;
    setSearching(true);
    setSearchError(null);
    setAsleepError(null);
    setLoadingMessage('Loading Demo Sandbox runs & sample failure flow…');

    const entry = makeActivityEntry({
      tenantName: 'Demo Sandbox (Synthetic)',
      title: 'Loading Demo Sandbox sample flow',
      steps: [
        { id: 'search', label: 'Load 3 synthetic runs', status: 'running' },
        { id: 'trace', label: 'Reconstruct failure trace', status: 'running' },
        { id: 'journey', label: 'Load ComplexLoginJourney', status: 'running' },
      ],
    });
    setActivityEntries((prev) => prependActivityEntry(prev, entry));

    try {
      const searchStart = Date.now();
      const res = await fetch(
        `/api/tenants/${encodeURIComponent(demoTenantId)}/runs/search`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ query: 'alice', queryType: 'auto', preset: '1h' }),
        },
      );
      if (reqId !== activeRequestRef.current || !res.ok) return;
      const data = (await res.json().catch(() => ({}))) as {
        runs?: JourneyRunSummary[];
        window?: { beginTime: string; endTime: string };
      };
      if (reqId !== activeRequestRef.current || !Array.isArray(data.runs)) return;
      const searchMs = Date.now() - searchStart;
      const demoRuns = data.runs;
      setRuns(demoRuns);
      setSearchWindow(data.window ?? null);
      setHasSearched(true);
      setActivityEntries((prev) =>
        updateActivityEntry(prev, entry.id, (cur) => ({
          ...cur,
          steps: cur.steps.map((s) =>
            s.id === 'search'
              ? { ...s, status: 'success', detail: `${demoRuns.length} runs`, durationMs: searchMs }
              : s,
          ),
        })),
      );

      const defaultRun = demoRuns[0];
      if (!defaultRun) {
        setActivityEntries((prev) =>
          updateActivityEntry(prev, entry.id, (cur) => ({
            ...cur,
            status: 'success',
            durationMs: Date.now() - cur.startedAtMs,
            steps: cur.steps.filter((s) => s.id === 'search'),
          })),
        );
        return;
      }

      setSelectedRun(defaultRun);
      setLoadingRun(true);
      const demoSources = [...DEFAULT_DEBUG_LOG_SOURCES];
      const traceUrl = buildTraceUrl(demoTenantId, defaultRun, data.window ?? null, demoSources);
      const journeyUrl =
        defaultRun.treeName && defaultRun.treeName !== 'Unknown'
          ? `/api/tenants/${encodeURIComponent(demoTenantId)}/journeys/${encodeURIComponent(defaultRun.treeName)}`
          : null;

      const traceStart = Date.now();
      const journeyStart = Date.now();
      const tracePromise = fetch(traceUrl).then(async (r) => {
        const ms = Date.now() - traceStart;
        const body = (await r.json().catch(() => ({}))) as { trace?: JourneyTrace };
        if (reqId === activeRequestRef.current) {
          setActivityEntries((prev) =>
            updateActivityEntry(prev, entry.id, (cur) => ({
              ...cur,
              steps: cur.steps.map((s) =>
                s.id === 'trace'
                  ? {
                      ...s,
                      status: r.ok && body.trace ? 'success' : 'error',
                      detail:
                        r.ok && body.trace
                          ? `${body.trace.steps.length} steps`
                          : `HTTP ${r.status}`,
                      durationMs: ms,
                    }
                  : s,
              ),
            })),
          );
        }
        return { ok: r.ok, body };
      });

      const journeyPromise = journeyUrl
        ? fetch(journeyUrl).then(async (r) => {
            const ms = Date.now() - journeyStart;
            const body = (await r.json().catch(() => ({}))) as { journey?: JourneyBundle };
            if (reqId === activeRequestRef.current) {
              setActivityEntries((prev) =>
                updateActivityEntry(prev, entry.id, (cur) => ({
                  ...cur,
                  steps: cur.steps.map((s) =>
                    s.id === 'journey'
                      ? {
                          ...s,
                          status: r.ok && body.journey ? 'success' : 'error',
                          detail:
                            r.ok && body.journey
                              ? `rev ${body.journey.rev}`
                              : `HTTP ${r.status}`,
                          durationMs: ms,
                        }
                      : s,
                  ),
                })),
              );
            }
            return { ok: r.ok, body };
          })
        : Promise.resolve(null);

      const [traceResult, journeyResult] = await Promise.all([tracePromise, journeyPromise]);
      if (reqId !== activeRequestRef.current) return;

      if (traceResult.ok && traceResult.body.trace) {
        setTrace(traceResult.body.trace);
        const defaultFocusNode =
          traceResult.body.trace.run.lastNodeId ??
          traceResult.body.trace.steps[traceResult.body.trace.steps.length - 1]?.nodeId ??
          null;
        setSelectedNodeId(defaultFocusNode);
      }

      if (journeyResult && journeyResult.ok && journeyResult.body.journey) {
        setJourney(journeyResult.body.journey);
        setActiveBundle(journeyResult.body.journey);
        setSubTreePath([]);
      }

      setActivityEntries((prev) =>
        updateActivityEntry(prev, entry.id, (cur) => ({
          ...cur,
          status: 'success',
          detail: `Preloaded ${defaultRun.trackingId} (${defaultRun.treeName})`,
          durationMs: Date.now() - cur.startedAtMs,
        })),
      );
    } catch {
      if (reqId === activeRequestRef.current) {
        setActivityEntries((prev) =>
          updateActivityEntry(prev, entry.id, (cur) => ({
            ...cur,
            status: 'error',
            detail: 'Failed to load Demo Sandbox sample flow.',
            durationMs: Date.now() - cur.startedAtMs,
          })),
        );
      }
    } finally {
      if (reqId === activeRequestRef.current) {
        setSearching(false);
        setLoadingRun(false);
        setLoadingMessage(null);
      }
    }
  }, []);

  function handleSelectTenant(nextTenantId: string) {
    if (nextTenantId === selectedTenantId) return;
    resetRunState();
    setSelectedTenantId(nextTenantId);
    const nextTenant = initialTenants.find((t) => t.id === nextTenantId);
    const nextIsDemo = Boolean(nextTenant?.isDemo || nextTenant?.id === DEMO_TENANT_ID);
    setSelectedPreset(nextIsDemo ? '1h' : '15m');
    setActiveRealm(nextTenant?.realm ?? 'alpha');
    setActiveDebugSources(resolveTenantLogSources(nextTenant?.logSources));
    setDrawerUserSeed(null);
    if (nextTenantId === DEMO_TENANT_ID) {
      void handleLoadDemoInitial(nextTenantId);
    }
  }

  function handleSelectRealm(nextRealm: string) {
    if (!nextRealm || nextRealm === activeRealm) return;
    resetRunState();
    setActiveRealm(nextRealm);
  }

  function handleSwitchToDemo() {
    const demo = initialTenants.find((t) => t.id === DEMO_TENANT_ID || t.isDemo);
    if (demo) {
      handleSelectTenant(demo.id);
    }
  }

  useEffect(() => {
    if (hasAutoLoadedDemoRef.current) return;
    if (selectedTenant?.id === DEMO_TENANT_ID && runs.length === 0 && !hasSearched) {
      let cancelled = false;
      void Promise.resolve().then(() => {
        if (!cancelled && !hasAutoLoadedDemoRef.current) {
          hasAutoLoadedDemoRef.current = true;
          void handleLoadDemoInitial(DEMO_TENANT_ID);
        }
      });
      return () => {
        cancelled = true;
      };
    }
  }, [selectedTenant?.id, runs.length, hasSearched, handleLoadDemoInitial]);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      router.push('/login');
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  const handleSearch = useCallback(
    async (criteria: RunSearchCriteria) => {
      if (!selectedTenant) return;
      lastSearchCriteriaRef.current = criteria;
      tailCookieRef.current = null;
      const reqId = ++activeRequestRef.current;
      setSearching(true);
      setSearchError(null);
      setAsleepError(null);

      const windowLabel = criteria.preset ?? 'custom';
      const filterDesc = criteria.query.trim()
        ? `filter "${criteria.query.trim()}"`
        : criteria.errorText?.trim()
          ? `error "${criteria.errorText.trim()}"`
          : 'recent runs';
      const targetDesc = isDemo ? 'Demo Sandbox' : selectedTenant.fqdn;

      const entry = makeActivityEntry({
        tenantName: selectedTenant.name,
        title: isDemo
          ? 'Searching Demo Sandbox runs'
          : `Querying ${targetDesc} (/monitoring/logs)`,
        detail: `${filterDesc} · window ${windowLabel}${criteria.treeName ? ` · tree ${criteria.treeName}` : ''}`,
        steps: [
          {
            id: 'auth-logs',
            label: isDemo ? 'Filter fixture events' : 'Query am-authentication',
            status: 'running',
          },
        ],
      });
      setActivityEntries((prev) => prependActivityEntry(prev, entry));

      try {
        const res = await fetch(
          `/api/tenants/${encodeURIComponent(selectedTenant.id)}/runs/search`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              ...criteria,
              debugSources: activeDebugSources,
              ...(!isDemo ? { realm: activeRealm } : {}),
            }),
          },
        );

        if (res.status === 401) {
          router.push('/login');
          return;
        }

        const data = (await res.json().catch(() => ({}))) as {
          runs?: JourneyRunSummary[];
          window?: { beginTime: string; endTime: string };
          error?: string;
          code?: string;
          httpStatus?: number | null;
          upstreamStatus?: number | null;
        };

        if (reqId !== activeRequestRef.current) return;

        const elapsedMs = Date.now() - entry.startedAtMs;

        if (!res.ok || !Array.isArray(data.runs)) {
          const failure = describeApiFailure({
            httpStatus: res.status,
            error: data.error,
            code: data.code,
            upstreamStatus: data.upstreamStatus,
            fqdn: selectedTenant.fqdn,
          });
          if (failure.isAsleep) {
            setAsleepError({
              message: failure.detail,
              httpStatus: data.httpStatus ?? failure.displayHttpStatus,
              retryLabel: 'Retry Search',
              onRetry: () => void handleSearch(criteria),
            });
          }
          setSearchError(failure.detail);
          setActivityEntries((prev) =>
            updateActivityEntry(prev, entry.id, (cur) => ({
              ...cur,
              status: failure.status,
              title: failure.headline,
              detail: failure.detail,
              httpStatus: failure.displayHttpStatus,
              code: data.code,
              durationMs: elapsedMs,
              steps: cur.steps.map((s) => ({
                ...s,
                status: failure.status,
                detail: `HTTP ${failure.displayHttpStatus ?? res.status}`,
                durationMs: elapsedMs,
              })),
            })),
          );
          return;
        }

        setRuns(data.runs);
        setNewRunTrackingIds(new Set());
        setSearchWindow(data.window ?? null);
        setHasSearched(true);
        setActivityEntries((prev) =>
          updateActivityEntry(prev, entry.id, (cur) => ({
            ...cur,
            status: 'success',
            title: `Found ${data.runs!.length} run${data.runs!.length === 1 ? '' : 's'} from ${selectedTenant.name}`,
            httpStatus: 200,
            durationMs: elapsedMs,
            steps: cur.steps.map((s) => ({
              ...s,
              status: 'success',
              detail: `${data.runs!.length} run${data.runs!.length === 1 ? '' : 's'}`,
              durationMs: elapsedMs,
            })),
          })),
        );
      } catch {
        if (reqId !== activeRequestRef.current) return;
        const elapsedMs = Date.now() - entry.startedAtMs;
        const netMsg = `Network error reaching JourneyTrace server while querying ${targetDesc}.`;
        setSearchError(netMsg);
        setActivityEntries((prev) =>
          updateActivityEntry(prev, entry.id, (cur) => ({
            ...cur,
            status: 'error',
            title: 'Network error during run search',
            detail: netMsg,
            durationMs: elapsedMs,
            steps: cur.steps.map((s) => ({
              ...s,
              status: 'error',
              detail: 'Network error',
              durationMs: elapsedMs,
            })),
          })),
        );
      } finally {
        if (reqId === activeRequestRef.current) {
          setSearching(false);
        }
      }
    },
    [selectedTenant, isDemo, activeDebugSources, activeRealm, router],
  );

  const handleSelectRun = useCallback(
    async (run: JourneyRunSummary, initialStepZeroBased?: number | null) => {
      if (!selectedTenant) return;
      const reqId = ++activeRequestRef.current;
      setSelectedRun(run);
      setNewRunTrackingIds((prev) => {
        if (!prev.has(run.trackingId)) return prev;
        const next = new Set(prev);
        next.delete(run.trackingId);
        return next;
      });
      setLoadingRun(true);
      setLoadingMessage(
        isDemo
          ? `Reconstructing ${run.treeName} (…-${getTrackingIdShortSuffix(run.trackingId)})…`
          : `Fetching logs & journey "${run.treeName}" (…-${getTrackingIdShortSuffix(run.trackingId)}) from ${selectedTenant.fqdn}…`,
      );
      setJourneyError(null);
      setAsleepError(null);
      setActiveStepIndex(null);

      const traceUrl = buildTraceUrl(selectedTenant.id, run, searchWindow, activeDebugSources);
      const realmSuffix =
        !isDemo && activeRealm ? `?realm=${encodeURIComponent(activeRealm)}` : '';
      const journeyUrl =
        run.treeName && run.treeName !== 'Unknown'
          ? `/api/tenants/${encodeURIComponent(selectedTenant.id)}/journeys/${encodeURIComponent(run.treeName)}${realmSuffix}`
          : null;

      const sourcesLabel =
        activeDebugSources.length > 0 ? activeDebugSources.join(', ') : 'steps only';
      const entry = makeActivityEntry({
        tenantName: selectedTenant.name,
        title: `Loading run ${run.trackingId}`,
        detail: `${run.treeName} · Pass 2 sources: ${sourcesLabel}`,
        steps: [
          {
            id: 'trace',
            label: `Fetch logs (${sourcesLabel})`,
            status: 'running',
          },
          ...(journeyUrl
            ? [
                {
                  id: 'journey',
                  label: `Fetch journey "${run.treeName}"`,
                  status: 'running' as const,
                },
              ]
            : []),
        ],
      });
      setActivityEntries((prev) => prependActivityEntry(prev, entry));

      try {
        const traceStart = Date.now();
        const journeyStart = Date.now();

        const traceFetch = fetch(traceUrl).then(async (res) => {
          const ms = Date.now() - traceStart;
          const body = (await res.json().catch(() => ({}))) as {
            trace?: JourneyTrace;
            error?: string;
            code?: string;
            httpStatus?: number | null;
            upstreamStatus?: number | null;
          };
          if (reqId === activeRequestRef.current && res.status !== 401) {
            const ok = res.ok && Boolean(body.trace);
            const asleep = !ok && isAsleepApiFailure(res.status, body.code);
            const debugCount = ok
              ? body.trace!.steps.reduce((sum, s) => sum + s.debugLogs.length, 0)
              : 0;
            setActivityEntries((prev) =>
              updateActivityEntry(prev, entry.id, (cur) => ({
                ...cur,
                steps: cur.steps.map((s) =>
                  s.id === 'trace'
                    ? {
                        ...s,
                        status: ok ? 'success' : asleep ? 'warning' : 'error',
                        detail: ok
                          ? `${body.trace!.steps.length} steps, ${debugCount} logs`
                          : body.code || `HTTP ${body.upstreamStatus ?? res.status}`,
                        durationMs: ms,
                        httpStatus: body.upstreamStatus ?? res.status,
                      }
                    : s,
                ),
              })),
            );
          }
          return { res, body };
        });

        const journeyFetch = journeyUrl
          ? fetch(journeyUrl).then(async (res) => {
              const ms = Date.now() - journeyStart;
              const body = (await res.json().catch(() => ({}))) as {
                journey?: JourneyBundle;
                source?: 'fixture' | 'cache' | 'live';
                error?: string;
                code?: string;
                httpStatus?: number | null;
                upstreamStatus?: number | null;
              };
              if (reqId === activeRequestRef.current && res.status !== 401) {
                const ok = res.ok && Boolean(body.journey);
                const asleep = !ok && isAsleepApiFailure(res.status, body.code);
                const sourceTag =
                  body.source === 'cache'
                    ? 'from cache'
                    : body.source === 'live'
                      ? 'fetched live from AIC'
                      : 'fixture';
                setActivityEntries((prev) =>
                  updateActivityEntry(prev, entry.id, (cur) => ({
                    ...cur,
                    steps: cur.steps.map((s) =>
                      s.id === 'journey'
                        ? {
                            ...s,
                            status: ok ? 'success' : asleep ? 'warning' : 'error',
                            detail: ok
                              ? `${sourceTag}, rev ${body.journey!.rev}`
                              : body.code || `HTTP ${body.upstreamStatus ?? res.status}`,
                            durationMs: ms,
                            httpStatus: body.upstreamStatus ?? res.status,
                          }
                        : s,
                    ),
                  })),
                );
              }
              return { res, body };
            })
          : Promise.resolve(null);

        const [traceResult, journeyResult] = await Promise.all([traceFetch, journeyFetch]);

        if (traceResult.res.status === 401 || journeyResult?.res.status === 401) {
          router.push('/login');
          return;
        }

        if (reqId !== activeRequestRef.current) return;

        const totalMs = Date.now() - entry.startedAtMs;
        const traceAsleep =
          !traceResult.res.ok && isAsleepApiFailure(traceResult.res.status, traceResult.body.code);
        const journeyAsleep =
          journeyResult !== null &&
          !journeyResult.res.ok &&
          isAsleepApiFailure(journeyResult.res.status, journeyResult.body.code);

        if (traceAsleep || journeyAsleep) {
          const failureSource = traceAsleep ? traceResult : journeyResult!;
          const failure = describeApiFailure({
            httpStatus: failureSource.res.status,
            error: failureSource.body.error,
            code: failureSource.body.code,
            upstreamStatus: failureSource.body.upstreamStatus,
            fqdn: selectedTenant.fqdn,
          });
          setAsleepError({
            message: failure.detail,
            httpStatus: failureSource.body.httpStatus ?? failure.displayHttpStatus,
            retryLabel: 'Retry Run Load',
            onRetry: () => void handleSelectRun(run),
          });
        }

        let traceFailureMsg: string | null = null;
        let loadedTrace: JourneyTrace | null = null;
        if (traceResult.res.ok && traceResult.body.trace) {
          loadedTrace = traceResult.body.trace;
          setTrace(loadedTrace);
          const defaultFocusNode =
            loadedTrace.run.lastNodeId ??
            loadedTrace.steps[loadedTrace.steps.length - 1]?.nodeId ??
            null;
          setSelectedNodeId(defaultFocusNode);
        } else {
          setTrace(null);
          setSelectedNodeId(null);
          const failure = describeApiFailure({
            httpStatus: traceResult.res.status,
            error: traceResult.body.error,
            code: traceResult.body.code,
            upstreamStatus: traceResult.body.upstreamStatus,
            fqdn: selectedTenant.fqdn,
          });
          traceFailureMsg = failure.detail;
          if (!traceAsleep) {
            setJourneyError(failure.detail);
          }
        }

        let journeyFailureMsg: string | null = null;
        let loadedJourney: JourneyBundle | null = null;
        if (journeyResult && journeyResult.res.ok && journeyResult.body.journey) {
          loadedJourney = journeyResult.body.journey;
          setJourney(loadedJourney);
          setActiveBundle(loadedJourney);
          setSubTreePath([]);
        } else {
          setJourney(null);
          setActiveBundle(null);
          setSubTreePath([]);
          if (!journeyUrl) {
            journeyFailureMsg = null;
            setJourneyError(null);
          } else if (journeyResult && !journeyResult.res.ok) {
            const failure = describeApiFailure({
              httpStatus: journeyResult.res.status,
              error: journeyResult.body.error,
              code: journeyResult.body.code,
              upstreamStatus: journeyResult.body.upstreamStatus,
              fqdn: selectedTenant.fqdn,
            });
            journeyFailureMsg = failure.detail;
            if (!journeyAsleep) {
              setJourneyError(failure.detail);
            }
          }
        }

        if (
          loadedTrace &&
          typeof initialStepZeroBased === 'number' &&
          Number.isFinite(initialStepZeroBased) &&
          loadedTrace.steps.length > 0
        ) {
          const clampedIdx = Math.max(
            0,
            Math.min(loadedTrace.steps.length - 1, Math.floor(initialStepZeroBased)),
          );
          setActiveStepIndex(clampedIdx);
          const target = resolveStepTargetInBundle(loadedJourney, loadedTrace, clampedIdx);
          if (target) {
            setSubTreePath(target.subTreePath);
            setActiveBundle(target.bundle);
            setSelectedNodeId(target.canvasNodeId);
          } else {
            setSelectedNodeId(loadedTrace.steps[clampedIdx]?.nodeId ?? null);
          }
        }

        const hasSuccess =
          Boolean(traceResult.res.ok && traceResult.body.trace) &&
          (!journeyUrl || Boolean(journeyResult?.res.ok && journeyResult.body.journey));

        if (hasSuccess) {
          const debugCount = traceResult.body.trace!.steps.reduce(
            (sum, s) => sum + s.debugLogs.length,
            0,
          );
          setActivityEntries((prev) =>
            updateActivityEntry(prev, entry.id, (cur) => ({
              ...cur,
              status: 'success',
              title: `Loaded ${run.treeName} (${run.trackingId})`,
              detail: `${traceResult.body.trace!.steps.length} steps, ${debugCount} correlated debug logs`,
              httpStatus: 200,
              durationMs: totalMs,
            })),
          );
        } else {
          const isWarning = traceAsleep || journeyAsleep;
          setActivityEntries((prev) =>
            updateActivityEntry(prev, entry.id, (cur) => ({
              ...cur,
              status: isWarning ? 'warning' : 'error',
              title: isWarning
                ? 'Tenant appears asleep or warming up (~20m)'
                : `Failed loading ${run.trackingId}`,
              detail: traceFailureMsg ?? journeyFailureMsg ?? 'Unable to load run trace or journey.',
              durationMs: totalMs,
            })),
          );
        }
      } catch {
        if (reqId !== activeRequestRef.current) return;
        const totalMs = Date.now() - entry.startedAtMs;
        const netMsg = 'Network error while loading run trace and journey definition.';
        setJourneyError(netMsg);
        setActivityEntries((prev) =>
          updateActivityEntry(prev, entry.id, (cur) => ({
            ...cur,
            status: 'error',
            title: 'Network error loading run',
            detail: netMsg,
            durationMs: totalMs,
          })),
        );
      } finally {
        if (reqId === activeRequestRef.current) {
          setLoadingRun(false);
          setLoadingMessage(null);
        }
      }
    },
    [selectedTenant, isDemo, activeRealm, searchWindow, activeDebugSources, router],
  );

  const handleToggleDebugSource = useCallback(
    async (source: DebugLogSource) => {
      const nextSources = activeDebugSources.includes(source)
        ? activeDebugSources.filter((s) => s !== source)
        : ALLOWED_DEBUG_LOG_SOURCES.filter(
            (s) => s === source || activeDebugSources.includes(s),
          );
      setActiveDebugSources(nextSources);

      if (!selectedTenant || !selectedRun) {
        return;
      }

      const reqId = ++activeRequestRef.current;
      setLoadingRun(true);
      setLoadingMessage(
        `Re-fetching correlated logs (${nextSources.join(', ') || 'steps only'})…`,
      );
      setAsleepError(null);
      const sourcesLabel = nextSources.length > 0 ? nextSources.join(', ') : 'steps only';
      const entry = makeActivityEntry({
        tenantName: selectedTenant.name,
        title: `Re-querying trace logs (${sourcesLabel})`,
        detail: selectedRun.trackingId,
        steps: [
          {
            id: 'trace-reload',
            label: `Query ${sourcesLabel}`,
            status: 'running',
          },
        ],
      });
      setActivityEntries((prev) => prependActivityEntry(prev, entry));

      try {
        const res = await fetch(
          buildTraceUrl(selectedTenant.id, selectedRun, searchWindow, nextSources),
        );
        if (res.status === 401) {
          router.push('/login');
          return;
        }
        if (reqId !== activeRequestRef.current) return;

        const elapsedMs = Date.now() - entry.startedAtMs;
        const body = (await res.json().catch(() => ({}))) as {
          trace?: JourneyTrace;
          error?: string;
          code?: string;
          httpStatus?: number | null;
          upstreamStatus?: number | null;
        };

        if (!res.ok || !body.trace) {
          const failure = describeApiFailure({
            httpStatus: res.status,
            error: body.error,
            code: body.code,
            upstreamStatus: body.upstreamStatus,
            fqdn: selectedTenant.fqdn,
          });
          if (failure.isAsleep) {
            setAsleepError({
              message: failure.detail,
              httpStatus: body.httpStatus ?? failure.displayHttpStatus,
              retryLabel: 'Retry Trace Load',
              onRetry: () => void handleSelectRun(selectedRun),
            });
          }
          setActivityEntries((prev) =>
            updateActivityEntry(prev, entry.id, (cur) => ({
              ...cur,
              status: failure.status,
              title: failure.headline,
              detail: failure.detail,
              httpStatus: failure.displayHttpStatus,
              code: body.code,
              durationMs: elapsedMs,
              steps: cur.steps.map((s) => ({
                ...s,
                status: failure.status,
                detail: body.code || `HTTP ${failure.displayHttpStatus ?? res.status}`,
                durationMs: elapsedMs,
              })),
            })),
          );
          return;
        }

        setTrace(body.trace);
        const debugCount = body.trace.steps.reduce((sum, s) => sum + s.debugLogs.length, 0);
        setActivityEntries((prev) =>
          updateActivityEntry(prev, entry.id, (cur) => ({
            ...cur,
            status: 'success',
            title: `Updated trace (${sourcesLabel})`,
            detail: `${debugCount} correlated debug logs`,
            httpStatus: 200,
            durationMs: elapsedMs,
            steps: cur.steps.map((s) => ({
              ...s,
              status: 'success',
              detail: `${debugCount} logs`,
              durationMs: elapsedMs,
            })),
          })),
        );
      } catch {
        if (reqId === activeRequestRef.current) {
          const elapsedMs = Date.now() - entry.startedAtMs;
          setActivityEntries((prev) =>
            updateActivityEntry(prev, entry.id, (cur) => ({
              ...cur,
              status: 'error',
              title: 'Failed to reload trace logs',
              detail: 'Network error while re-querying trace logs.',
              durationMs: elapsedMs,
            })),
          );
        }
      } finally {
        if (reqId === activeRequestRef.current) {
          setLoadingRun(false);
          setLoadingMessage(null);
        }
      }
    },
    [activeDebugSources, selectedTenant, selectedRun, searchWindow, router, handleSelectRun],
  );

  async function handleSyncTree(treeName: string) {
    if (!selectedTenant || isDemo || user.role !== 'iam_engineer') {
      return;
    }
    setSyncingTree(true);
    setJourneyError(null);
    setAsleepError(null);
    const entry = makeActivityEntry({
      tenantName: selectedTenant.name,
      title: `Syncing journey "${treeName}" from ${selectedTenant.fqdn}`,
      steps: [
        {
          id: 'sync',
          label: 'Fetch live tree, nodes & scripts',
          status: 'running',
        },
      ],
    });
    setActivityEntries((prev) => prependActivityEntry(prev, entry));

    try {
      const realmSuffix =
        !isDemo && activeRealm ? `?realm=${encodeURIComponent(activeRealm)}` : '';
      const res = await fetch(
        `/api/tenants/${encodeURIComponent(selectedTenant.id)}/journeys/${encodeURIComponent(treeName)}/sync${realmSuffix}`,
        { method: 'POST' },
      );

      if (res.status === 401) {
        router.push('/login');
        return;
      }

      const elapsedMs = Date.now() - entry.startedAtMs;
      const data = (await res.json().catch(() => ({}))) as {
        journey?: JourneyBundle;
        error?: string;
        code?: string;
        httpStatus?: number | null;
        upstreamStatus?: number | null;
      };

      if (!res.ok || !data.journey) {
        const failure = describeApiFailure({
          httpStatus: res.status,
          error: data.error,
          code: data.code,
          upstreamStatus: data.upstreamStatus,
          fqdn: selectedTenant.fqdn,
        });
        if (failure.isAsleep) {
          setAsleepError({
            message: failure.detail,
            httpStatus: data.httpStatus ?? failure.displayHttpStatus,
            retryLabel: 'Retry Sync',
            onRetry: () => void handleSyncTree(treeName),
          });
        } else {
          setJourneyError(failure.detail);
        }
        setActivityEntries((prev) =>
          updateActivityEntry(prev, entry.id, (cur) => ({
            ...cur,
            status: failure.status,
            title: failure.headline,
            detail: failure.detail,
            httpStatus: failure.displayHttpStatus,
            code: data.code,
            durationMs: elapsedMs,
            steps: cur.steps.map((s) => ({
              ...s,
              status: failure.status,
              detail: data.code || `HTTP ${failure.displayHttpStatus ?? res.status}`,
              durationMs: elapsedMs,
            })),
          })),
        );
        return;
      }

      setJourney(data.journey);
      setActiveBundle(data.journey);
      setSubTreePath([]);
      setActivityEntries((prev) =>
        updateActivityEntry(prev, entry.id, (cur) => ({
          ...cur,
          status: 'success',
          title: `Synced journey "${treeName}"`,
          detail: `rev ${data.journey!.rev} · realm ${data.journey!.realm}`,
          httpStatus: 200,
          durationMs: elapsedMs,
          steps: cur.steps.map((s) => ({
            ...s,
            status: 'success',
            detail: `rev ${data.journey!.rev}`,
            durationMs: elapsedMs,
          })),
        })),
      );
    } catch {
      const elapsedMs = Date.now() - entry.startedAtMs;
      const netMsg = 'Network error while syncing journey definition from AIC.';
      setJourneyError(netMsg);
      setActivityEntries((prev) =>
        updateActivityEntry(prev, entry.id, (cur) => ({
          ...cur,
          status: 'error',
          title: 'Network error syncing journey',
          detail: netMsg,
          durationMs: elapsedMs,
        })),
      );
    } finally {
      setSyncingTree(false);
    }
  }

  function handleTestActivity(event: TenantTestActivityEvent) {
    if (!selectedTenant) return;
    if (event.phase === 'start') {
      const entry = makeActivityEntry({
        tenantName: selectedTenant.name,
        title: event.message,
        steps: [
          {
            id: 'ping',
            label: `GET /am/json/serverinfo/*`,
            status: 'running',
          },
        ],
      });
      testActivityIdRef.current = entry.id;
      setActivityEntries((prev) => prependActivityEntry(prev, entry));
      return;
    }

    const activeId = testActivityIdRef.current;
    if (!activeId) return;
    const status = event.status ?? 'success';
    setActivityEntries((prev) =>
      updateActivityEntry(prev, activeId, (cur) => ({
        ...cur,
        status,
        title:
          status === 'success'
            ? `Connected to ${selectedTenant.fqdn}`
            : status === 'warning'
              ? `Tenant ${selectedTenant.fqdn} appears asleep or warming up`
              : `Connection test failed for ${selectedTenant.fqdn}`,
        detail: event.message,
        httpStatus: event.httpStatus ?? null,
        durationMs: event.latencyMs ?? Date.now() - cur.startedAtMs,
        steps: cur.steps.map((s) => ({
          ...s,
          status,
          detail:
            typeof event.httpStatus === 'number' ? `HTTP ${event.httpStatus}` : status,
          durationMs: event.latencyMs ?? Date.now() - cur.startedAtMs,
        })),
      })),
    );
  }

  const handleChangeStepIndex = useCallback(
    (nextIndex: number | null) => {
      setActiveStepIndex(nextIndex);
      if (nextIndex === null || !trace?.steps[nextIndex]) {
        return;
      }
      const target = resolveStepTargetInBundle(journey, trace, nextIndex);
      if (target) {
        setSubTreePath(target.subTreePath);
        setActiveBundle(target.bundle);
        setSelectedNodeId(target.canvasNodeId);
      } else {
        setSelectedNodeId(trace.steps[nextIndex].nodeId);
      }
    },
    [journey, trace],
  );

  function handleJumpToFailure() {
    if (!failureTarget) return;
    if (journey) {
      let cursor: JourneyBundle | undefined = journey;
      for (const segment of failureTarget.subTreePath) {
        cursor = cursor?.nestedTrees?.[segment];
      }
      setSubTreePath(cursor ? failureTarget.subTreePath : []);
      setActiveBundle(cursor ?? journey);
    }
    setActiveStepIndex(failureTarget.stepIndex);
    setSelectedNodeId(failureTarget.nodeId);
  }

  function handleJumpToException() {
    if (jumpableExceptionTargets.length === 0) return;
    const target =
      (activeStepIndex !== null
        ? jumpableExceptionTargets.find((item) => item.stepIndex > activeStepIndex)
        : undefined) ?? jumpableExceptionTargets[0]!;
    if (journey) {
      let cursor: JourneyBundle | undefined = journey;
      for (const segment of target.subTreePath) {
        cursor = cursor?.nestedTrees?.[segment];
      }
      setSubTreePath(cursor ? target.subTreePath : []);
      setActiveBundle(cursor ?? journey);
    }
    setActiveStepIndex(target.stepIndex);
    setSelectedNodeId(target.canvasNodeId);
  }

  function handleInspectUser(principal: string) {
    setDrawerUserSeed(principal);
    setMfaDrawerOpen(true);
  }

  function handleOpenMfaFromTopBar() {
    setDrawerUserSeed(trace?.run.principal ?? selectedRun?.principal ?? (isDemo ? 'alice' : null));
    setMfaDrawerOpen(true);
  }

  // Load saved views for the selected tenant
  useEffect(() => {
    if (!selectedTenantId) return;
    let cancelled = false;
    void fetch(`/api/saved-queries?tenantId=${encodeURIComponent(selectedTenantId)}`)
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json().catch(() => ({}))) as {
          savedQueries?: SavedQueryRecord[];
        };
        if (!cancelled && Array.isArray(data.savedQueries)) {
          setSavedQueries(data.savedQueries);
        }
      })
      .catch(() => {
        // Non-fatal
      });
    return () => {
      cancelled = true;
    };
  }, [selectedTenantId]);

  // Hydrate initial deep-link (?tenant=...&realm=...&run=...&step=...&window=...)
  useEffect(() => {
    if (didHydrateDeepLinkRef.current || typeof window === 'undefined') return;
    didHydrateDeepLinkRef.current = true;
    const parsed = parseWorkbenchDeepLink(window.location.search);
    if (!parsed.tenantId && !parsed.trackingId) return;

    let cancelled = false;
    void Promise.resolve().then(async () => {
      if (cancelled) return;
      const targetTenant =
        (parsed.tenantId ? initialTenants.find((t) => t.id === parsed.tenantId) : undefined) ??
        selectedTenant;
      if (!targetTenant) return;

      const targetIsDemo = Boolean(targetTenant.isDemo || targetTenant.id === DEMO_TENANT_ID);
      const validRealms = new Set([
        targetTenant.realm,
        ...(targetTenant.additionalRealms ?? []),
      ]);
      const targetRealm =
        parsed.realm && validRealms.has(parsed.realm) ? parsed.realm : targetTenant.realm;
      const targetSources = resolveTenantLogSources(targetTenant.logSources);

      if (targetTenant.id !== selectedTenantId) {
        setSelectedTenantId(targetTenant.id);
        setActiveDebugSources(targetSources);
      }
      setActiveRealm(targetRealm);
      if (parsed.preset) {
        setSelectedPreset(parsed.preset);
      }

      if (!parsed.trackingId) return;

      const traceQs = new URLSearchParams({
        debugSources: targetSources.length > 0 ? targetSources.join(',') : 'none',
      });
      setLoadingRun(true);
      setLoadingMessage(`Loading shared run ${parsed.trackingId}…`);
      try {
        const traceRes = await fetch(
          `/api/tenants/${encodeURIComponent(targetTenant.id)}/runs/${encodeURIComponent(parsed.trackingId)}?${traceQs.toString()}`,
        );
        const traceData = (await traceRes.json().catch(() => ({}))) as {
          trace?: JourneyTrace;
        };
        if (cancelled || !traceRes.ok || !traceData.trace) return;

        const loadedTrace = traceData.trace;
        setSelectedRun(loadedTrace.run);
        setRuns((prev) =>
          prev.some((r) => r.trackingId === loadedTrace.run.trackingId)
            ? prev
            : [loadedTrace.run, ...prev],
        );
        setHasSearched(true);
        setTrace(loadedTrace);

        let loadedJourney: JourneyBundle | null = null;
        if (loadedTrace.run.treeName && loadedTrace.run.treeName !== 'Unknown') {
          const realmParam =
            !targetIsDemo && targetRealm
              ? `?realm=${encodeURIComponent(targetRealm)}`
              : '';
          const jRes = await fetch(
            `/api/tenants/${encodeURIComponent(targetTenant.id)}/journeys/${encodeURIComponent(loadedTrace.run.treeName)}${realmParam}`,
          );
          const jData = (await jRes.json().catch(() => ({}))) as {
            journey?: JourneyBundle;
          };
          if (!cancelled && jRes.ok && jData.journey) {
            loadedJourney = jData.journey;
            setJourney(loadedJourney);
            setActiveBundle(loadedJourney);
            setSubTreePath([]);
          }
        }

        if (cancelled) return;
        if (
          typeof parsed.step === 'number' &&
          loadedTrace.steps.length > 0
        ) {
          const idx = Math.max(0, Math.min(loadedTrace.steps.length - 1, parsed.step - 1));
          setActiveStepIndex(idx);
          const target = resolveStepTargetInBundle(loadedJourney, loadedTrace, idx);
          if (target) {
            setSubTreePath(target.subTreePath);
            setActiveBundle(target.bundle);
            setSelectedNodeId(target.canvasNodeId);
          } else {
            setSelectedNodeId(loadedTrace.steps[idx]?.nodeId ?? null);
          }
        } else {
          setSelectedNodeId(
            loadedTrace.run.lastNodeId ??
              loadedTrace.steps[loadedTrace.steps.length - 1]?.nodeId ??
              null,
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingRun(false);
          setLoadingMessage(null);
        }
      }
    });

    return () => {
      cancelled = true;
    };
  }, [initialTenants, selectedTenant, selectedTenantId]);

  // Sync URL query params passively for bookmarking/sharing
  useEffect(() => {
    if (!didHydrateDeepLinkRef.current || typeof window === 'undefined' || !selectedTenant) {
      return;
    }
    const nextPath = buildWorkbenchDeepLinkUrl(window.location.pathname, {
      tenantId: selectedTenant.id,
      realm:
        !isDemo && activeRealm !== selectedTenant.realm ? activeRealm : undefined,
      trackingId: trace?.run.trackingId,
      step: activeStepIndex !== null ? activeStepIndex + 1 : undefined,
      preset: selectedPreset,
    });
    window.history.replaceState(null, '', nextPath);
  }, [selectedTenant, isDemo, activeRealm, trace?.run.trackingId, activeStepIndex, selectedPreset]);

  const handleToggleLiveTail = useCallback(
    (criteria?: RunSearchCriteria) => {
      if (criteria) {
        lastSearchCriteriaRef.current = criteria;
      }
      tailCookieRef.current = null;
      setLiveTailError(null);
      if (liveTailActive) {
        setLiveTailActive(false);
        setLiveTailLastPollAt(null);
      } else {
        setLiveTailActive(true);
      }
    },
    [liveTailActive],
  );

  // Live Tail polling via PingOne AIC /monitoring/logs/tail (or sliding search when errorText filter is active)
  useEffect(() => {
    if (!liveTailActive || !selectedTenant) return;

    let cancelled = false;

    async function pollTail() {
      if (cancelled || tailInFlightRef.current || !selectedTenant) return;
      tailInFlightRef.current = true;

      try {
        const criteria = lastSearchCriteriaRef.current ?? {
          query: '',
          queryType: 'auto' as const,
          preset: selectedPresetRef.current,
        };
        const hasErrorTextFilter = Boolean(criteria.errorText?.trim());

        const res = await fetch(
          hasErrorTextFilter
            ? `/api/tenants/${encodeURIComponent(selectedTenant.id)}/runs/search`
            : `/api/tenants/${encodeURIComponent(selectedTenant.id)}/runs/tail`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(
              hasErrorTextFilter
                ? {
                    query: criteria.query,
                    queryType: criteria.queryType,
                    preset: criteria.preset ?? selectedPresetRef.current,
                    treeName: criteria.treeName,
                    errorText: criteria.errorText,
                    debugSources: activeDebugSourcesRef.current,
                    ...(!isDemo ? { realm: activeRealm } : {}),
                  }
                : {
                    cookie: tailCookieRef.current ?? undefined,
                    query: criteria.query,
                    treeName: criteria.treeName,
                    ...(!isDemo ? { realm: activeRealm } : {}),
                  },
            ),
          },
        );

        if (cancelled) return;

        if (res.status === 401) {
          setLiveTailActive(false);
          router.push('/login');
          return;
        }

        const data = (await res.json().catch(() => ({}))) as {
          runs?: JourneyRunSummary[];
          pagedResultsCookie?: string | null;
          polledAt?: string;
          window?: { beginTime: string; endTime: string };
          error?: string;
        };

        if (cancelled) return;

        if (!res.ok) {
          setLiveTailError(data.error || `Live Tail failed (HTTP ${res.status})`);
          return;
        }

        setLiveTailError(null);
        setLiveTailLastPollAt(data.polledAt ?? new Date().toISOString());

        if (!hasErrorTextFilter && typeof data.pagedResultsCookie === 'string' && data.pagedResultsCookie) {
          tailCookieRef.current = data.pagedResultsCookie;
        }
        if (hasErrorTextFilter && data.window) {
          setSearchWindow(data.window);
        }

        const incoming = Array.isArray(data.runs) ? data.runs : [];
        setHasSearched(true);

        if (incoming.length > 0) {
          let newlyAdded: string[] = [];
          setRuns((prev) => {
            if (hasErrorTextFilter) {
              const existingIds = new Set(prev.map((r) => r.trackingId));
              newlyAdded = incoming
                .filter((r) => !existingIds.has(r.trackingId))
                .map((r) => r.trackingId);
              return incoming;
            }
            const merged = mergeTailedRuns(prev, incoming);
            newlyAdded = merged.newTrackingIds;
            return merged.runs;
          });
          if (newlyAdded.length > 0) {
            setNewRunTrackingIds((cur) => {
              const next = new Set(cur);
              for (const id of newlyAdded) next.add(id);
              return next;
            });
          }
        }
      } catch (err) {
        if (!cancelled) {
          setLiveTailError(
            err instanceof Error ? err.message : 'Live Tail request failed — retrying.',
          );
        }
      } finally {
        tailInFlightRef.current = false;
      }
    }

    // Immediate poll on activation so new logins appear right away without waiting 5s
    void pollTail();

    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      void pollTail();
    }, 5_000);

    function handleVisibilityChange() {
      if (document.visibilityState === 'visible') {
        void pollTail();
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [liveTailActive, selectedTenant, isDemo, activeRealm, router]);

  async function handleCopyShareLink(): Promise<boolean> {
    if (
      typeof window === 'undefined' ||
      typeof navigator === 'undefined' ||
      !navigator.clipboard?.writeText ||
      !selectedTenant
    ) {
      return false;
    }
    const shareUrl = buildWorkbenchDeepLinkUrl(window.location.href, {
      tenantId: selectedTenant.id,
      realm: !isDemo && activeRealm !== selectedTenant.realm ? activeRealm : undefined,
      trackingId: trace?.run.trackingId,
      step: activeStepIndex !== null ? activeStepIndex + 1 : undefined,
      preset: selectedPreset,
    });
    try {
      await navigator.clipboard.writeText(shareUrl);
      return true;
    } catch {
      return false;
    }
  }

  async function handleCopyTicketSummary(): Promise<boolean> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.clipboard?.writeText ||
      !selectedTenant ||
      !trace
    ) {
      return false;
    }
    const deepLinkUrl =
      typeof window !== 'undefined'
        ? buildWorkbenchDeepLinkUrl(window.location.href, {
            tenantId: selectedTenant.id,
            realm: !isDemo && activeRealm !== selectedTenant.realm ? activeRealm : undefined,
            trackingId: trace.run.trackingId,
            step: activeStepIndex !== null ? activeStepIndex + 1 : undefined,
            preset: selectedPreset,
          })
        : null;
    const failureStep =
      failureTarget && trace.steps[failureTarget.stepIndex]
        ? trace.steps[failureTarget.stepIndex]
        : null;
    const markdown = buildTicketSummaryMarkdown({
      tenantName: selectedTenant.name,
      realm: isDemo ? selectedTenant.realm : activeRealm,
      trace,
      failureTarget: failureTarget
        ? {
            displayName: failureTarget.displayName,
            nodeType: failureStep?.nodeType,
            outcome: failureStep?.nodeOutcome,
            stepIndex: failureTarget.stepIndex,
          }
        : null,
      deepLinkUrl,
    });
    try {
      await navigator.clipboard.writeText(markdown);
      return true;
    } catch {
      return false;
    }
  }

  async function handleCompareRun(targetRun: JourneyRunSummary) {
    if (!selectedTenant || !trace) return;
    const reqId = ++compareRequestRef.current;
    setCompareModalOpen(true);
    setCompareLoading(true);
    setCompareError(null);
    setCompareTargetTrace(null);

    try {
      const url = buildTraceUrl(selectedTenant.id, targetRun, searchWindow, activeDebugSources);
      const res = await fetch(url);
      const body = (await res.json().catch(() => ({}))) as {
        trace?: JourneyTrace;
        error?: string;
      };
      if (reqId !== compareRequestRef.current) return;
      if (!res.ok || !body.trace) {
        setCompareError(body.error ?? `Unable to load comparison trace (HTTP ${res.status}).`);
        return;
      }
      setCompareTargetTrace(body.trace);
    } catch {
      if (reqId !== compareRequestRef.current) return;
      setCompareError('Network error while fetching comparison run trace.');
    } finally {
      if (reqId === compareRequestRef.current) {
        setCompareLoading(false);
      }
    }
  }

  function handleCompareDefaultRun() {
    if (!trace) return;
    const candidate =
      runs.find(
        (r) => r.trackingId !== trace.run.trackingId && r.status !== trace.run.status,
      ) ?? runs.find((r) => r.trackingId !== trace.run.trackingId);
    if (candidate) {
      void handleCompareRun(candidate);
    }
  }

  async function handleSaveQuery(input: {
    name: string;
    query: string;
    queryType: RunSearchCriteria['queryType'];
    preset: TimeWindowPreset;
    treeName?: string;
    errorText?: string;
    statusFilter: RunStatusFilter;
  }): Promise<boolean> {
    if (!selectedTenant) return false;
    try {
      const res = await fetch('/api/saved-queries', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          tenantId: selectedTenant.id,
          ...input,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        savedQuery?: SavedQueryRecord;
      };
      if (!res.ok || !data.savedQuery) return false;
      setSavedQueries((prev) => [data.savedQuery!, ...prev]);
      return true;
    } catch {
      return false;
    }
  }

  async function handleDeleteSavedQuery(id: string) {
    try {
      const res = await fetch(`/api/saved-queries/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) return;
      setSavedQueries((prev) => prev.filter((item) => item.id !== id));
    } catch {
      // ignore
    }
  }

  async function handleCopyDebugSnapshot(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      return false;
    }

    const snapshot = {
      capturedAt: new Date().toISOString(),
      tenant: selectedTenant
        ? {
            id: selectedTenant.id,
            name: selectedTenant.name,
            fqdn: selectedTenant.fqdn,
            realm: selectedTenant.realm,
            isDemo,
            activeDebugSources,
          }
        : null,
      search: {
        selectedPreset,
        searchWindow,
        hasSearched,
        searchError,
        runsCount: runs.length,
        runs: runs.slice(0, 25).map((r) => ({
          trackingId: r.trackingId,
          treeName: r.treeName,
          principal: r.principal,
          status: r.status,
          durationMs: r.durationMs,
          startTime: r.startTime,
          endTime: r.endTime,
          lastNodeDisplayName: r.lastNodeDisplayName,
          transactionIds: r.transactionIds,
        })),
      },
      selectedRun,
      trace: trace
        ? {
            redactedForRole: trace.redactedForRole,
            queriedDebugSources: trace.queriedDebugSources ?? [],
            stepCount: trace.steps.length,
            steps: trace.steps.map((s) => ({
              index: s.index,
              nodeId: s.nodeId,
              displayName: s.displayName,
              nodeType: s.nodeType,
              nodeOutcome: s.nodeOutcome,
              transactionId: s.transactionId,
              isFailure: s.isFailure,
              durationFromPrevMs: s.durationFromPrevMs,
              debugLogCount: s.debugLogs.length,
              sampleLogs: s.debugLogs.slice(0, 5).map((l) => ({
                level: l.level,
                logSource: l.logSource,
                source: l.source,
                timestamp: l.timestamp,
                message: l.message.slice(0, 300),
              })),
            })),
          }
        : null,
      journey: {
        loaded: Boolean(journey),
        treeName: journey?.treeName ?? null,
        rev: journey?.rev ?? null,
        nodeCount: journey ? Object.keys(journey.nodesJson).length : 0,
        journeyError,
      },
      recentActivity: activityEntries.slice(0, 10),
    };

    try {
      await navigator.clipboard.writeText(JSON.stringify(snapshot, null, 2));
      return true;
    } catch {
      return false;
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar */}
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        {headerAccentClass ? <div aria-hidden="true" className={`h-0.5 w-full ${headerAccentClass}`} /> : null}
        <div className="flex w-full flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2.5">
              <JourneyTraceLogo size={34} siteTheme={siteTheme} className="shrink-0" />
              <div>
                <h1 className="text-sm font-semibold leading-tight tracking-tight text-slate-900 dark:text-slate-100">
                  JourneyTrace
                </h1>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  AIC Journey Replay &amp; Debugger
                </div>
              </div>
            </div>

            {user.role === 'iam_engineer' ? (
              <nav aria-label="Primary workbench navigation" className="flex items-center gap-1.5">
                <Link
                  href="/settings/tenants"
                  className={
                    needsFirstTenantSetup
                      ? 'inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-2.5 py-1.5 text-xs font-medium text-blue-800 shadow-2xs transition-colors hover:bg-blue-100 hover:text-blue-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-blue-700/80 dark:bg-blue-950/70 dark:text-blue-200 dark:hover:bg-blue-900/70 dark:hover:text-blue-100'
                      : 'inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100'
                  }
                >
                  <Server className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Tenants</span>
                  {needsFirstTenantSetup ? (
                    <span className="inline-flex items-center rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-semibold leading-none tracking-wide text-white">
                      Start here
                    </span>
                  ) : null}
                </Link>
                <Link
                  href="/settings/users"
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                >
                  <Users className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Users &amp; Invites</span>
                </Link>
                <Link
                  href="/settings/audit"
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                >
                  <ScrollText className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Audit Logs</span>
                </Link>
                <Link
                  href="/settings/sso"
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                >
                  <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>SSO</span>
                </Link>
                <Link
                  href="/settings/theme"
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                >
                  <Palette className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Theme</span>
                  {siteTheme !== 'classic' ? (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                      {themeDef.shortTag}
                    </span>
                  ) : null}
                </Link>
              </nav>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleOpenMfaFromTopBar}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>User &amp; MFA</span>
            </button>

            <button
              type="button"
              onClick={() => setAiPanelOpen((prev) => !prev)}
              aria-expanded={aiPanelOpen}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                aiPanelOpen
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <Bot className="h-3.5 w-3.5" aria-hidden="true" />
              <span>AI Debugger</span>
            </button>

            <ThemeToggle />

            <div className="hidden h-5 w-px bg-slate-200 dark:bg-slate-800 sm:block" aria-hidden="true" />

            <div className="text-right text-xs">
              <div className="font-medium text-slate-900 dark:text-slate-100">{user.name}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {user.role === 'iam_engineer' ? 'IAM Engineer' : 'Tier-2 Support'}
              </div>
            </div>

            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{signingOut ? 'Signing out…' : 'Sign Out'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Workbench */}
      <main className="w-full space-y-3 px-4 py-4 sm:px-6">
        {showOnboardingBanner ? (
          <div
            data-testid="first-tenant-onboarding-banner"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/90 px-4 py-2.5 text-xs text-blue-950 shadow-2xs dark:border-blue-800/80 dark:bg-blue-950/50 dark:text-blue-100"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="inline-flex shrink-0 items-center rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-white">
                Start here
              </span>
              <p className="text-xs leading-relaxed text-blue-950 dark:text-blue-100">
                <span className="font-semibold">Connect your first AIC tenant.</span>{' '}
                <span className="text-blue-900/90 dark:text-blue-200/90">
                  You&apos;re exploring the synthetic Demo Sandbox — add a live tenant in Settings to
                  replay real journeys and correlate live logs.
                </span>
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Link
                href="/settings/tenants"
                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:hover:bg-blue-500"
              >
                <span>Connect AIC Tenant</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={handleDismissOnboardingBanner}
                aria-label="Dismiss first-run onboarding banner"
                className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-blue-800 transition-colors hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-blue-200 dark:hover:bg-blue-900/60"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Dismiss</span>
              </button>
            </div>
          </div>
        ) : null}

        <TenantSelector
          tenants={initialTenants}
          selectedTenantId={selectedTenantId}
          onSelectTenant={handleSelectTenant}
          activeRealm={activeRealm}
          onSelectRealm={handleSelectRealm}
          activeDebugSources={activeDebugSources}
          onToggleDebugSource={handleToggleDebugSource}
          onTestActivity={handleTestActivity}
          asleepError={asleepError}
          onDismissAsleepError={() => setAsleepError(null)}
          onSwitchToDemo={handleSwitchToDemo}
        />

        <ActivityStatusBar
          entries={activityEntries}
          tenantName={selectedTenant?.name ?? 'Tenant'}
          tenantFqdn={selectedTenant?.fqdn}
          isDemo={isDemo}
          onClear={() => setActivityEntries([])}
          onCopyDebugSnapshot={handleCopyDebugSnapshot}
        />

        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          {/* Left Rail: Collapsible Run Search & Results */}
          {runsPanelCollapsed ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:sticky lg:top-4 lg:w-12 lg:shrink-0 lg:flex-col lg:py-3">
              <button
                type="button"
                onClick={() => setRunsPanelCollapsed(false)}
                aria-label="Expand Authentication Runs panel"
                aria-expanded={false}
                title="Expand Authentication Runs panel"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              </button>
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300 lg:hidden">
                Authentication Runs ({runs.length})
              </span>
              {searching ? (
                <Loader2 className="h-4 w-4 animate-spin text-blue-600 dark:text-blue-400" aria-hidden="true" />
              ) : (
                <span
                  className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  title={`${runs.length} run(s) loaded`}
                >
                  {runs.length}
                </span>
              )}
            </div>
          ) : (
            <div className="w-full shrink-0 lg:sticky lg:top-4 lg:max-h-[calc(100vh-10rem)] lg:w-80 xl:w-[340px]">
              <RunSearchPanel
                key={selectedTenant?.id ?? 'none'}
                tenantName={selectedTenant?.name ?? 'Tenant'}
                tenantFqdn={selectedTenant?.fqdn}
                isDemo={isDemo}
                initialPreset={selectedPreset}
                runs={runs}
                selectedTrackingId={selectedRun?.trackingId ?? null}
                loadedTrackingId={trace?.run.trackingId ?? null}
                loadingRun={loadingRun}
                searching={searching}
                searchError={searchError}
                hasSearched={hasSearched}
                liveTailActive={liveTailActive}
                liveTailLastPollAt={liveTailLastPollAt}
                liveTailError={liveTailError}
                onToggleLiveTail={handleToggleLiveTail}
                newRunTrackingIds={newRunTrackingIds}
                savedQueries={savedQueries}
                onSaveQuery={handleSaveQuery}
                onDeleteSavedQuery={(id) => void handleDeleteSavedQuery(id)}
                onCompareRun={(targetRun) => void handleCompareRun(targetRun)}
                onSearch={handleSearch}
                onPresetChange={setSelectedPreset}
                onSelectRun={(run) => void handleSelectRun(run)}
                onInspectUser={handleInspectUser}
                onCollapse={() => setRunsPanelCollapsed(true)}
              />
            </div>
          )}

          {/* Center Workspace: Scrubber + React Flow Canvas + Node Inspector */}
          <div className="min-w-0 flex-1 space-y-4">
            <ReplayScrubber
              trace={trace}
              activeStepIndex={activeStepIndex}
              onChangeStepIndex={handleChangeStepIndex}
              activeTreeName={activeStepTreeName}
              failureTargetLabel={failureTarget?.displayName}
              failureStepIndex={failureTarget?.stepIndex ?? null}
              onJumpToFailure={failureTarget ? handleJumpToFailure : undefined}
              exceptionTargetLabel={primaryExceptionTarget?.displayName}
              exceptionTargetCount={jumpableExceptionTargets.length}
              onJumpToException={
                jumpableExceptionTargets.length > 0 ? handleJumpToException : undefined
              }
              onCopyLink={handleCopyShareLink}
              onCopyTicketSummary={handleCopyTicketSummary}
              canCompare={runs.length >= 2 && Boolean(trace)}
              onCompareRun={handleCompareDefaultRun}
            />

            <JourneyCanvas
              journey={journey}
              trace={trace}
              activeStepIndex={activeStepIndex}
              selectedNodeId={selectedNodeId}
              subTreePath={subTreePath}
              userRole={user.role}
              isDemo={isDemo}
              tenantName={selectedTenant?.name}
              tenantFqdn={selectedTenant?.fqdn}
              tenantRealm={isDemo ? selectedTenant?.realm : activeRealm}
              canManageTenants={user.role === 'iam_engineer'}
              searching={searching}
              loadingJourney={loadingRun}
              loadingMessage={loadingMessage}
              journeyError={journeyError}
              syncingTree={syncingTree}
              onSelectNode={(nodeId, bundle) => {
                setSelectedNodeId(nodeId);
                setActiveBundle(bundle);
              }}
              onSelectStepIndex={handleChangeStepIndex}
              onSubTreePathChange={(nextPath, bundle) => {
                setSubTreePath(nextPath);
                setActiveBundle(bundle);
                setSelectedNodeId(null);
              }}
              onSyncTree={handleSyncTree}
              onRetryJourney={selectedRun ? () => void handleSelectRun(selectedRun) : undefined}
              recentWindowLabel={TIME_WINDOW_PRESET_LABELS[selectedPreset]}
              onLoadRecentRuns={
                selectedTenant
                  ? () => void handleSearch({ query: '', queryType: 'auto', preset: selectedPreset })
                  : undefined
              }
              onSwitchToDemo={!isDemo ? handleSwitchToDemo : undefined}
            />

            {journey ? (
              <NodeInspector
                rootBundle={journey}
                activeBundle={activeBundle ?? journey}
                trace={trace}
                selectedNodeId={selectedNodeId}
                activeStepIndex={activeStepIndex}
                userRole={user.role}
                onOpenInnerTree={(treeName) => {
                  if (!journey) return;
                  const nextPath = findSubTreePath(journey, treeName);
                  if (!nextPath) return;
                  let cursor: JourneyBundle | undefined = journey;
                  for (const segment of nextPath) {
                    cursor = cursor?.nestedTrees?.[segment];
                  }
                  if (cursor) {
                    setSubTreePath(nextPath);
                    setActiveBundle(cursor);
                    setSelectedNodeId(null);
                  }
                }}
              />
            ) : null}
          </div>

          {/* Right Collapsible / Resizable / Fullscreen AI Debugger Panel Slot */}
          {aiPanelOpen ? (
            <>
              {aiPanelExpanded ? (
                <div
                  aria-hidden="true"
                  onClick={() => setAiPanelExpanded(false)}
                  className="fixed inset-0 z-40 bg-slate-950/50 backdrop-blur-xs"
                />
              ) : null}
              <aside
                aria-label="AI Debugger side panel"
                style={
                  !aiPanelExpanded
                    ? ({ '--ai-panel-width': `${aiPanelWidth}px` } as CSSProperties)
                    : undefined
                }
                className={
                  aiPanelExpanded
                    ? 'fixed inset-4 z-50 flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900 sm:inset-6'
                    : `relative flex w-full shrink-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:sticky lg:top-4 lg:h-[calc(100vh-11rem)] lg:min-h-[540px] lg:w-[var(--ai-panel-width)] ${
                        isResizingAiPanel ? 'select-none ring-2 ring-blue-500/30' : ''
                      }`
                }
              >
                {!aiPanelExpanded ? (
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Drag to resize AI Debugger width (double-click to reset)"
                    title="Drag left or right to resize (double-click to reset)"
                    onPointerDown={handleAiResizePointerDown}
                    onDoubleClick={() => setAiPanelWidth(480)}
                    className="group/resizer hidden lg:flex absolute inset-y-0 left-0 z-20 w-2.5 cursor-col-resize items-center justify-center hover:bg-blue-500/10"
                  >
                    <span className="h-10 w-1 rounded-full bg-slate-300 transition-colors group-hover/resizer:bg-blue-500 dark:bg-slate-700" />
                  </div>
                ) : null}

                <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <Bot className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                    <h2 className="text-sm font-semibold">AI Debugger</h2>
                    {!aiPanelExpanded ? (
                      <span className="hidden text-[10px] text-slate-400 lg:inline">
                        • drag left edge to widen
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setAiPanelExpanded((prev) => !prev)}
                      aria-label={
                        aiPanelExpanded ? 'Exit full screen AI Debugger' : 'Expand AI Debugger to full screen'
                      }
                      title={aiPanelExpanded ? 'Exit full screen (Esc)' : 'Full screen'}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                    >
                      {aiPanelExpanded ? (
                        <Minimize2 className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Maximize2 className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAiPanelExpanded(false);
                        setAiPanelOpen(false);
                      }}
                      aria-label="Close AI Debugger panel"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {renderAiPanel ? (
                  renderAiPanel({
                    tenantId: selectedTenant?.id ?? DEMO_TENANT_ID,
                    tenantName: selectedTenant?.name ?? 'Tenant',
                    isDemo,
                    userRole: user.role,
                    trace,
                    journey,
                    selectedNodeId,
                    activeStepIndex,
                  })
                ) : (
                  <AiDebuggerPanel
                    tenantId={selectedTenant?.id ?? DEMO_TENANT_ID}
                    tenantName={selectedTenant?.name ?? 'Tenant'}
                    isDemo={isDemo}
                    userRole={user.role}
                    trace={trace}
                    journey={journey}
                    selectedNodeId={selectedNodeId}
                    activeStepIndex={activeStepIndex}
                    beginTime={activeTraceWindow?.beginTime}
                    endTime={activeTraceWindow?.endTime}
                    debugSources={activeDebugSources}
                    isExpanded={aiPanelExpanded}
                    onTenantAsleep={(message, httpStatus) => {
                      setAsleepError({ message, httpStatus });
                    }}
                  />
                )}
              </aside>
            </>
          ) : null}
        </div>
      </main>

      {selectedTenant ? (
        <UserMfaDrawer
          key={`${selectedTenant.id}:${activeRealm}`}
          open={mfaDrawerOpen}
          tenantId={selectedTenant.id}
          tenantName={selectedTenant.name}
          tenantRealm={isDemo ? undefined : activeRealm}
          isDemo={isDemo}
          initialUserId={drawerUserSeed}
          trace={trace}
          onJumpToStep={(stepIndex) => {
            handleChangeStepIndex(stepIndex);
            setMfaDrawerOpen(false);
          }}
          onClose={() => setMfaDrawerOpen(false)}
          onTenantAsleep={(message, httpStatus) => {
            setAsleepError({ message, httpStatus });
          }}
        />
      ) : null}

      <RunCompareModal
        open={compareModalOpen}
        baseline={trace}
        target={compareTargetTrace}
        loading={compareLoading}
        error={compareError}
        onClose={() => setCompareModalOpen(false)}
      />
    </div>
  );
}
