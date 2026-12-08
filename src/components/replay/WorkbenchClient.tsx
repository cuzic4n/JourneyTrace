'use client';

import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bot,
  LogOut,
  ScrollText,
  Server,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type { UserRole } from '@/db/schema';
import type { JourneyBundle } from '@/lib/aic/journeys';
import type { SessionUser } from '@/lib/auth/session';
import { DEMO_TENANT_ID } from '@/lib/aic/constants';
import { findSubTreePath } from '@/lib/graph/builder';
import type { JourneyRunSummary, JourneyTrace } from '@/lib/logs/provider';
import {
  ALLOWED_DEBUG_LOG_SOURCES,
  resolveTenantLogSources,
  type DebugLogSource,
} from '@/lib/logs/sources';
import type { SerializedTenant } from '@/lib/tenants/client-actions';
import { AiDebuggerPanel } from '@/components/ai/AiDebuggerPanel';
import { JourneyCanvas } from './JourneyCanvas';
import { NodeInspector } from './NodeInspector';
import { ReplayScrubber } from './ReplayScrubber';
import { RunSearchPanel, type RunSearchCriteria } from './RunSearchPanel';
import { TenantSelector, type TenantAsleepBannerState } from './TenantSelector';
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
    const maxEndMs = Math.min(endMs + padMs, startMs - padMs + 7 * 24 * 60 * 60 * 1000);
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

export function WorkbenchClient({
  user,
  initialTenants,
  renderAiPanel,
}: WorkbenchClientProps) {
  const router = useRouter();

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
  const [journeyError, setJourneyError] = useState<string | null>(null);
  const [syncingTree, setSyncingTree] = useState(false);

  const [activeStepIndex, setActiveStepIndex] = useState<number | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const [asleepError, setAsleepError] = useState<TenantAsleepBannerState | null>(null);
  const [mfaDrawerOpen, setMfaDrawerOpen] = useState(false);
  const [drawerUserSeed, setDrawerUserSeed] = useState<string | null>(null);
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const activeRequestRef = useRef(0);

  const selectedTenant =
    initialTenants.find((t) => t.id === selectedTenantId) ?? initialTenants[0] ?? null;
  const isDemo = Boolean(selectedTenant?.isDemo || selectedTenant?.id === DEMO_TENANT_ID);
  const activeTraceWindow = trace ? resolveTraceWindow(trace.run, searchWindow) : null;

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
    setActiveStepIndex(null);
    setSelectedNodeId(null);
    setAsleepError(null);
  }

  const hasAutoLoadedDemoRef = useRef(false);

  const handleLoadDemoInitial = useCallback(async (demoTenantId: string) => {
    const reqId = ++activeRequestRef.current;
    setSearching(true);
    setSearchError(null);
    setAsleepError(null);
    try {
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
      setRuns(data.runs);
      setSearchWindow(data.window ?? null);
      setHasSearched(true);
    } catch {
      // Demo fallback stays manual if request fails
    } finally {
      if (reqId === activeRequestRef.current) {
        setSearching(false);
      }
    }
  }, []);

  function handleSelectTenant(nextTenantId: string) {
    if (nextTenantId === selectedTenantId) return;
    resetRunState();
    setSelectedTenantId(nextTenantId);
    const nextTenant = initialTenants.find((t) => t.id === nextTenantId);
    setActiveDebugSources(resolveTenantLogSources(nextTenant?.logSources));
    setDrawerUserSeed(null);
    if (nextTenantId === DEMO_TENANT_ID) {
      void handleLoadDemoInitial(nextTenantId);
    }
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
      const reqId = ++activeRequestRef.current;
      setSearching(true);
      setSearchError(null);
      setAsleepError(null);

      try {
        const res = await fetch(
          `/api/tenants/${encodeURIComponent(selectedTenant.id)}/runs/search`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(criteria),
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
        };

        if (reqId !== activeRequestRef.current) return;

        if (res.status === 502 || res.status === 503 || data.code === 'TENANT_ASLEEP') {
          const msg =
            data.error ?? 'Tenant appears asleep or warming up (~20 min after spin-up).';
          setAsleepError({
            message: msg,
            httpStatus: data.httpStatus ?? res.status,
            retryLabel: 'Retry Search',
            onRetry: () => void handleSearch(criteria),
          });
          setSearchError(msg);
          return;
        }

        if (!res.ok || !Array.isArray(data.runs)) {
          setSearchError(data.error ?? `Run search failed (HTTP ${res.status}).`);
          return;
        }

        setRuns(data.runs);
        setSearchWindow(data.window ?? null);
        setHasSearched(true);
      } catch {
        if (reqId !== activeRequestRef.current) return;
        setSearchError('Network error while searching PingOne AIC logs.');
      } finally {
        if (reqId === activeRequestRef.current) {
          setSearching(false);
        }
      }
    },
    [selectedTenant, router],
  );

  const handleSelectRun = useCallback(
    async (run: JourneyRunSummary) => {
      if (!selectedTenant) return;
      const reqId = ++activeRequestRef.current;
      setSelectedRun(run);
      setLoadingRun(true);
      setJourneyError(null);
      setAsleepError(null);
      setActiveStepIndex(null);

      const traceUrl = buildTraceUrl(selectedTenant.id, run, searchWindow, activeDebugSources);
      const journeyUrl =
        run.treeName && run.treeName !== 'Unknown'
          ? `/api/tenants/${encodeURIComponent(selectedTenant.id)}/journeys/${encodeURIComponent(run.treeName)}`
          : null;

      try {
        const [traceRes, journeyRes] = await Promise.all([
          fetch(traceUrl),
          journeyUrl ? fetch(journeyUrl) : Promise.resolve(null),
        ]);

        if (traceRes.status === 401 || journeyRes?.status === 401) {
          router.push('/login');
          return;
        }

        if (reqId !== activeRequestRef.current) return;

        const traceBody = (await traceRes.json().catch(() => ({}))) as {
          trace?: JourneyTrace;
          error?: string;
          code?: string;
          httpStatus?: number | null;
        };

        const journeyBody = journeyRes
          ? ((await journeyRes.json().catch(() => ({}))) as {
              journey?: JourneyBundle;
              error?: string;
              code?: string;
              httpStatus?: number | null;
            })
          : null;

        const traceAsleep =
          traceRes.status === 502 ||
          traceRes.status === 503 ||
          traceBody.code === 'TENANT_ASLEEP';
        const journeyAsleep =
          journeyRes !== null &&
          (journeyRes.status === 502 ||
            journeyRes.status === 503 ||
            journeyBody?.code === 'TENANT_ASLEEP');

        if (traceAsleep || journeyAsleep) {
          const msg =
            (traceAsleep ? traceBody.error : journeyBody?.error) ??
            'Tenant appears asleep or warming up (~20 min after spin-up).';
          setAsleepError({
            message: msg,
            httpStatus:
              (traceAsleep ? traceBody.httpStatus : journeyBody?.httpStatus) ??
              (traceAsleep ? traceRes.status : journeyRes?.status ?? 503),
            retryLabel: 'Retry Run Load',
            onRetry: () => void handleSelectRun(run),
          });
        }

        if (traceRes.ok && traceBody.trace) {
          setTrace(traceBody.trace);
          const defaultFocusNode =
            traceBody.trace.run.lastNodeId ??
            traceBody.trace.steps[traceBody.trace.steps.length - 1]?.nodeId ??
            null;
          setSelectedNodeId(defaultFocusNode);
        } else {
          setTrace(null);
          setSelectedNodeId(null);
          if (!traceAsleep) {
            setJourneyError(traceBody.error ?? `Failed to load trace (HTTP ${traceRes.status}).`);
          }
        }

        if (journeyRes && journeyRes.ok && journeyBody?.journey) {
          setJourney(journeyBody.journey);
          setActiveBundle(journeyBody.journey);
          setSubTreePath([]);
        } else {
          setJourney(null);
          setActiveBundle(null);
          setSubTreePath([]);
          if (!journeyUrl) {
            setJourneyError('This authentication run did not record a journey treeName.');
          } else if (journeyRes && !journeyRes.ok && !journeyAsleep) {
            setJourneyError(
              journeyBody?.error ?? `Failed to load journey tree "${run.treeName}" (HTTP ${journeyRes.status}).`,
            );
          }
        }
      } catch {
        if (reqId !== activeRequestRef.current) return;
        setJourneyError('Network error while loading run trace and journey definition.');
      } finally {
        if (reqId === activeRequestRef.current) {
          setLoadingRun(false);
        }
      }
    },
    [selectedTenant, searchWindow, activeDebugSources, router],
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
      setAsleepError(null);
      try {
        const res = await fetch(
          buildTraceUrl(selectedTenant.id, selectedRun, searchWindow, nextSources),
        );
        if (res.status === 401) {
          router.push('/login');
          return;
        }
        if (reqId !== activeRequestRef.current) return;

        const body = (await res.json().catch(() => ({}))) as {
          trace?: JourneyTrace;
          error?: string;
          code?: string;
          httpStatus?: number | null;
        };

        if (res.status === 502 || res.status === 503 || body.code === 'TENANT_ASLEEP') {
          setAsleepError({
            message:
              body.error ?? 'Tenant appears asleep or warming up (~20 min after spin-up).',
            httpStatus: body.httpStatus ?? res.status,
            retryLabel: 'Retry Trace Load',
            onRetry: () => void handleSelectRun(selectedRun),
          });
          return;
        }

        if (res.ok && body.trace) {
          setTrace(body.trace);
        }
      } catch {
        // Keep previously loaded trace if transient reload fails
      } finally {
        if (reqId === activeRequestRef.current) {
          setLoadingRun(false);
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
    try {
      const res = await fetch(
        `/api/tenants/${encodeURIComponent(selectedTenant.id)}/journeys/${encodeURIComponent(treeName)}/sync`,
        { method: 'POST' },
      );

      if (res.status === 401) {
        router.push('/login');
        return;
      }

      const data = (await res.json().catch(() => ({}))) as {
        journey?: JourneyBundle;
        error?: string;
        code?: string;
        httpStatus?: number | null;
      };

      if (res.status === 502 || res.status === 503 || data.code === 'TENANT_ASLEEP') {
        const msg =
          data.error ?? 'Tenant appears asleep or warming up (~20 min after spin-up).';
        setAsleepError({
          message: msg,
          httpStatus: data.httpStatus ?? res.status,
          retryLabel: 'Retry Sync',
          onRetry: () => void handleSyncTree(treeName),
        });
        return;
      }

      if (!res.ok || !data.journey) {
        setJourneyError(data.error ?? `Unable to sync journey "${treeName}".`);
        return;
      }

      setJourney(data.journey);
      setActiveBundle(data.journey);
      setSubTreePath([]);
    } catch {
      setJourneyError('Network error while syncing journey definition from PingOne AIC.');
    } finally {
      setSyncingTree(false);
    }
  }

  function handleChangeStepIndex(nextIndex: number | null) {
    setActiveStepIndex(nextIndex);
    if (nextIndex !== null && trace?.steps[nextIndex]) {
      setSelectedNodeId(trace.steps[nextIndex].nodeId);
    }
  }

  function handleInspectUser(principal: string) {
    setDrawerUserSeed(principal);
    setMfaDrawerOpen(true);
  }

  function handleOpenMfaFromTopBar() {
    setDrawerUserSeed(trace?.run.principal ?? selectedRun?.principal ?? (isDemo ? 'alice' : null));
    setMfaDrawerOpen(true);
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar */}
      <header className="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h1 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                  PingOne AIC Journey Replay &amp; Debugger
                </h1>
              </div>
            </div>

            {user.role === 'iam_engineer' ? (
              <nav aria-label="Primary workbench navigation" className="flex items-center gap-1.5">
                <Link
                  href="/settings/tenants"
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                >
                  <Server className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Tenants</span>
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
      <main className="mx-auto max-w-[1680px] space-y-4 px-4 py-4 sm:px-6">
        <TenantSelector
          tenants={initialTenants}
          selectedTenantId={selectedTenantId}
          onSelectTenant={handleSelectTenant}
          activeDebugSources={activeDebugSources}
          onToggleDebugSource={handleToggleDebugSource}
          asleepError={asleepError}
          onDismissAsleepError={() => setAsleepError(null)}
          onSwitchToDemo={handleSwitchToDemo}
        />

        <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
          {/* Left Rail: Run Search & Results */}
          <div className="w-full shrink-0 lg:w-80 xl:w-96 lg:max-h-[calc(100vh-11rem)] lg:sticky lg:top-4">
            <RunSearchPanel
              key={selectedTenant?.id ?? 'none'}
              tenantName={selectedTenant?.name ?? 'Tenant'}
              isDemo={isDemo}
              runs={runs}
              selectedTrackingId={selectedRun?.trackingId ?? null}
              searching={searching}
              searchError={searchError}
              hasSearched={hasSearched}
              onSearch={handleSearch}
              onSelectRun={handleSelectRun}
              onInspectUser={handleInspectUser}
            />
          </div>

          {/* Center Workspace: Scrubber + React Flow Canvas + Node Inspector */}
          <div className="min-w-0 flex-1 space-y-4">
            <ReplayScrubber
              trace={trace}
              activeStepIndex={activeStepIndex}
              onChangeStepIndex={handleChangeStepIndex}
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
              tenantRealm={selectedTenant?.realm}
              canManageTenants={user.role === 'iam_engineer'}
              searching={searching}
              loadingJourney={loadingRun}
              journeyError={journeyError}
              syncingTree={syncingTree}
              onSelectNode={(nodeId, bundle) => {
                setSelectedNodeId(nodeId);
                setActiveBundle(bundle);
              }}
              onSubTreePathChange={(nextPath, bundle) => {
                setSubTreePath(nextPath);
                setActiveBundle(bundle);
                setSelectedNodeId(null);
              }}
              onSyncTree={handleSyncTree}
              onRetryJourney={selectedRun ? () => void handleSelectRun(selectedRun) : undefined}
              onLoadRecentRuns={
                selectedTenant
                  ? () => void handleSearch({ query: '', queryType: 'auto', preset: '24h' })
                  : undefined
              }
              onSwitchToDemo={!isDemo ? handleSwitchToDemo : undefined}
            />

            {journey || trace ? (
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

          {/* Right Collapsible AI Debugger Panel Slot */}
          {aiPanelOpen ? (
            <aside
              aria-label="AI Debugger side panel"
              className="w-full shrink-0 rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900 xl:w-[400px]"
            >
              <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <Bot className="h-4 w-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  <h2 className="text-sm font-semibold">AI Debugger</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setAiPanelOpen(false)}
                  aria-label="Close AI Debugger panel"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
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
                  onTenantAsleep={(message, httpStatus) => {
                    setAsleepError({ message, httpStatus });
                  }}
                />
              )}
            </aside>
          ) : null}
        </div>
      </main>

      {selectedTenant ? (
        <UserMfaDrawer
          key={selectedTenant.id}
          open={mfaDrawerOpen}
          tenantId={selectedTenant.id}
          tenantName={selectedTenant.name}
          isDemo={isDemo}
          initialUserId={drawerUserSeed}
          onClose={() => setMfaDrawerOpen(false)}
          onTenantAsleep={(message, httpStatus) => {
            setAsleepError({ message, httpStatus });
          }}
        />
      ) : null}
    </div>
  );
}
