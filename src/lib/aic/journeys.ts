import { and, eq } from 'drizzle-orm';
import { getDb, type Database } from '@/db';
import { journeyCache, type UserRole } from '@/db/schema';
import { canViewSensitiveDetails } from '@/lib/auth/rbac';
import type { TenantWithSecrets } from '@/lib/tenants/repository';
import { getServiceAccountAccessToken } from './auth';
import { AicApiError, assertSafePathSegment } from './errors';
import { aicFetch, amRealmBasePath } from './http';

export const MAX_INNER_TREE_DEPTH = 5;
const NODE_FETCH_CONCURRENCY = 8;

export interface DecodedScript {
  id: string;
  name: string;
  language: string;
  context?: string;
  description?: string;
  script: string;
}

export interface JourneyBundle {
  treeName: string;
  realm: string;
  rev: string;
  treeJson: Record<string, unknown>;
  nodesJson: Record<string, unknown>;
  scriptsJson: Record<string, unknown>;
  nestedTrees: Record<string, JourneyBundle>;
  syncedAt?: string;
}

export interface FetchJourneyOptions {
  force?: boolean;
  visited?: Set<string>;
  db?: Database;
}

interface InternalFetchContext {
  force: boolean;
  visited: Set<string>;
  depth: number;
  memo: Map<string, JourneyBundle>;
  db: Database;
  token: string;
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(limit, items.length);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const idx = nextIndex++;
        results[idx] = await worker(items[idx]);
      }
    }),
  );

  return results;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function extractNodeType(
  nodeId: string,
  nodeCfg: Record<string, unknown>,
  treeNodes: Record<string, unknown>,
  pageChildTypes: Map<string, string>,
): string | null {
  if (typeof nodeCfg.nodeType === 'string' && nodeCfg.nodeType) {
    return nodeCfg.nodeType;
  }
  const typeObj = asRecord(nodeCfg._type);
  if (typeof typeObj._id === 'string' && typeObj._id) {
    return typeObj._id;
  }
  const treeEntry = asRecord(treeNodes[nodeId]);
  if (typeof treeEntry.nodeType === 'string' && treeEntry.nodeType) {
    return treeEntry.nodeType;
  }
  return pageChildTypes.get(nodeId) ?? null;
}

function extractPageNodeChildren(
  nodeCfg: Record<string, unknown>,
): Array<{ id: string; nodeType: string }> {
  if (!Array.isArray(nodeCfg.nodes)) {
    return [];
  }
  const children: Array<{ id: string; nodeType: string }> = [];
  for (const rawChild of nodeCfg.nodes) {
    const child = asRecord(rawChild);
    const id =
      (typeof child._id === 'string' && child._id.trim()) ||
      (typeof child.id === 'string' && child.id.trim()) ||
      '';
    const nodeType = typeof child.nodeType === 'string' ? child.nodeType.trim() : '';
    if (id && nodeType) {
      children.push({ id, nodeType });
    }
  }
  return children;
}

function extractInnerTreeReferences(
  treeJson: Record<string, unknown>,
  nodesJson: Record<string, unknown>,
): string[] {
  const treeNodes = asRecord(treeJson.nodes);
  const pageChildTypes = new Map<string, string>();
  for (const rawNode of Object.values(nodesJson)) {
    for (const child of extractPageNodeChildren(asRecord(rawNode))) {
      pageChildTypes.set(child.id, child.nodeType);
    }
  }

  const referenced = new Set<string>();
  for (const [nodeId, rawNode] of Object.entries(nodesJson)) {
    const nodeCfg = asRecord(rawNode);
    const nodeType = extractNodeType(nodeId, nodeCfg, treeNodes, pageChildTypes);
    if (nodeType === 'InnerTreeEvaluatorNode' && typeof nodeCfg.tree === 'string') {
      const targetTree = nodeCfg.tree.trim();
      if (targetTree) {
        referenced.add(targetTree);
      }
    }
  }

  return Array.from(referenced);
}

async function fetchNodeConfig(
  tenant: TenantWithSecrets,
  token: string,
  realm: string,
  nodeType: string,
  nodeId: string,
): Promise<Record<string, unknown>> {
  const safeRealm = assertSafePathSegment(realm, 'Tenant realm', 'INVALID_REALM');
  const safeNodeType = assertSafePathSegment(nodeType, 'Node type', 'INVALID_NODE_TYPE');
  const safeNodeId = assertSafePathSegment(nodeId, 'Node ID', 'INVALID_NODE_ID');
  const path = `${amRealmBasePath(safeRealm)}/realm-config/authentication/authenticationtrees/nodes/${encodeURIComponent(safeNodeType)}/${encodeURIComponent(safeNodeId)}`;
  try {
    const res = await aicFetch(tenant, path, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
    });
    return asRecord(await res.json());
  } catch (err) {
    if (err instanceof AicApiError && err.status === 404) {
      return { _id: safeNodeId, nodeType: safeNodeType, missingConfig: true };
    }
    throw err;
  }
}

async function fetchDecodedScript(
  tenant: TenantWithSecrets,
  token: string,
  realm: string,
  scriptId: string,
): Promise<DecodedScript | null> {
  const safeRealm = assertSafePathSegment(realm, 'Tenant realm', 'INVALID_REALM');
  const safeScriptId = assertSafePathSegment(scriptId, 'Script ID', 'INVALID_SCRIPT_ID');
  const path = `${amRealmBasePath(safeRealm)}/scripts/${encodeURIComponent(safeScriptId)}`;
  try {
    const res = await aicFetch(tenant, path, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
    });
    const raw = asRecord(await res.json());
    const encoded = typeof raw.script === 'string' ? raw.script : '';
    const decodedSource = encoded ? Buffer.from(encoded, 'base64').toString('utf8') : '';

    return {
      id: typeof raw._id === 'string' && raw._id ? raw._id : safeScriptId,
      name: typeof raw.name === 'string' && raw.name ? raw.name : safeScriptId,
      language: typeof raw.language === 'string' && raw.language ? raw.language : 'JAVASCRIPT',
      ...(typeof raw.context === 'string' && raw.context ? { context: raw.context } : {}),
      ...(typeof raw.description === 'string' && raw.description
        ? { description: raw.description }
        : {}),
      script: decodedSource,
    };
  } catch (err) {
    if (err instanceof AicApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

/**
 * Strips decoded script source across root and nested journey bundles when the
 * caller does not have permission to inspect proprietary node scripts (`tier2_support`).
 */
export function redactJourneyForRole(bundle: JourneyBundle, role: UserRole): JourneyBundle {
  const includeScripts = canViewSensitiveDetails(role);
  const redactedNested: Record<string, JourneyBundle> = {};

  for (const [key, nested] of Object.entries(bundle.nestedTrees)) {
    redactedNested[key] = redactJourneyForRole(nested, role);
  }

  return {
    ...bundle,
    scriptsJson: includeScripts ? bundle.scriptsJson : {},
    nestedTrees: redactedNested,
  };
}

async function fetchAndCacheJourneyInternal(
  tenant: TenantWithSecrets,
  treeName: string,
  ctx: InternalFetchContext,
): Promise<JourneyBundle> {
  const safeTreeName = assertSafePathSegment(treeName, 'Journey tree name', 'INVALID_TREE_NAME');
  const realm = assertSafePathSegment(tenant.realm?.trim() || 'alpha', 'Tenant realm', 'INVALID_REALM');
  const nextVisited = new Set(ctx.visited);
  nextVisited.add(safeTreeName);

  const treeRes = await aicFetch(
    tenant,
    `${amRealmBasePath(realm)}/realm-config/authentication/authenticationtrees/trees/${encodeURIComponent(safeTreeName)}`,
    {
      method: 'GET',
      headers: { authorization: `Bearer ${ctx.token}` },
    },
  );
  const treeJson = asRecord(await treeRes.json());
  const rev =
    typeof treeJson._rev === 'string' && treeJson._rev
      ? treeJson._rev
      : String(treeJson._rev ?? '0');

  const existingRows = await ctx.db
    .select()
    .from(journeyCache)
    .where(
      and(
        eq(journeyCache.tenantId, tenant.id),
        eq(journeyCache.realm, realm),
        eq(journeyCache.treeName, safeTreeName),
      ),
    )
    .limit(1);
  const existing = existingRows[0];

  let finalTreeJson: Record<string, unknown>;
  let finalNodesJson: Record<string, unknown>;
  let finalScriptsJson: Record<string, unknown>;
  let syncedAtIso: string;

  if (!ctx.force && existing && existing.rev === rev) {
    finalTreeJson = existing.treeJson;
    finalNodesJson = existing.nodesJson;
    finalScriptsJson = existing.scriptsJson;
    syncedAtIso = existing.syncedAt.toISOString();
  } else {
    finalTreeJson = treeJson;
    finalNodesJson = {};
    finalScriptsJson = {};

    const treeNodes = asRecord(treeJson.nodes);
    const pendingNodes: Array<{ id: string; nodeType: string }> = [];
    for (const [nodeId, rawMeta] of Object.entries(treeNodes)) {
      const meta = asRecord(rawMeta);
      if (typeof meta.nodeType === 'string' && meta.nodeType.trim()) {
        pendingNodes.push({ id: nodeId, nodeType: meta.nodeType.trim() });
      }
    }

    // Resolve top-level nodes and recursively discover PageNode child nodes
    while (pendingNodes.length > 0) {
      const batch = pendingNodes.splice(0, pendingNodes.length).filter((n) => !finalNodesJson[n.id]);
      if (batch.length === 0) {
        break;
      }
      const fetched = await runWithConcurrency(batch, NODE_FETCH_CONCURRENCY, async (item) => ({
        id: item.id,
        config: await fetchNodeConfig(tenant, ctx.token, realm, item.nodeType, item.id),
      }));

      for (const { id, config } of fetched) {
        finalNodesJson[id] = config;
        for (const child of extractPageNodeChildren(config)) {
          if (!finalNodesJson[child.id]) {
            pendingNodes.push(child);
          }
        }
      }
    }

    const scriptIds = new Set<string>();
    for (const rawNode of Object.values(finalNodesJson)) {
      const nodeCfg = asRecord(rawNode);
      if (typeof nodeCfg.script === 'string') {
        const trimmedScriptId = nodeCfg.script.trim();
        if (trimmedScriptId && trimmedScriptId !== '[none]') {
          scriptIds.add(trimmedScriptId);
        }
      }
    }

    const decodedScripts = await runWithConcurrency(
      Array.from(scriptIds),
      NODE_FETCH_CONCURRENCY,
      async (scriptId) => ({
        scriptId,
        decoded: await fetchDecodedScript(tenant, ctx.token, realm, scriptId),
      }),
    );

    for (const { scriptId, decoded } of decodedScripts) {
      if (decoded) {
        finalScriptsJson[scriptId] = decoded;
      }
    }

    const syncedAt = new Date();
    syncedAtIso = syncedAt.toISOString();

    await ctx.db
      .insert(journeyCache)
      .values({
        tenantId: tenant.id,
        realm,
        treeName: safeTreeName,
        rev,
        treeJson: finalTreeJson,
        nodesJson: finalNodesJson,
        scriptsJson: finalScriptsJson,
        syncedAt,
      })
      .onConflictDoUpdate({
        target: [journeyCache.tenantId, journeyCache.realm, journeyCache.treeName],
        set: {
          rev,
          treeJson: finalTreeJson,
          nodesJson: finalNodesJson,
          scriptsJson: finalScriptsJson,
          syncedAt,
        },
      });
  }

  const nestedTrees: Record<string, JourneyBundle> = {};
  if (ctx.depth < MAX_INNER_TREE_DEPTH) {
    const childTreeNames = extractInnerTreeReferences(finalTreeJson, finalNodesJson);
    for (const childTreeName of childTreeNames) {
      if (nextVisited.has(childTreeName)) {
        continue;
      }
      const memoized = ctx.memo.get(childTreeName);
      if (memoized) {
        nestedTrees[childTreeName] = memoized;
        continue;
      }
      const childBundle = await fetchAndCacheJourneyInternal(tenant, childTreeName, {
        ...ctx,
        visited: nextVisited,
        depth: ctx.depth + 1,
      });
      ctx.memo.set(childTreeName, childBundle);
      nestedTrees[childTreeName] = childBundle;
    }
  }

  return {
    treeName: safeTreeName,
    realm,
    rev,
    treeJson: finalTreeJson,
    nodesJson: finalNodesJson,
    scriptsJson: finalScriptsJson,
    nestedTrees,
    syncedAt: syncedAtIso,
  };
}

/**
 * Fetches an authentication journey tree, all referenced node configs (including `PageNode`
 * children), Base64-decoded scripts, and nested `InnerTreeEvaluatorNode` trees (with cycle
 * and depth guards), caching non-PII artifacts in Postgres `journey_cache`.
 */
export async function fetchAndCacheJourney(
  tenant: TenantWithSecrets,
  treeName: string,
  opts?: FetchJourneyOptions,
): Promise<JourneyBundle> {
  const cleanTreeName = assertSafePathSegment(treeName, 'Journey tree name', 'INVALID_TREE_NAME');
  assertSafePathSegment(tenant.realm?.trim() || 'alpha', 'Tenant realm', 'INVALID_REALM');

  const db = opts?.db ?? getDb();
  const token = await getServiceAccountAccessToken(tenant);

  return fetchAndCacheJourneyInternal(tenant, cleanTreeName, {
    force: opts?.force ?? false,
    visited: opts?.visited ?? new Set<string>(),
    depth: 0,
    memo: new Map<string, JourneyBundle>(),
    db,
    token,
  });
}

async function loadCachedJourneyInternal(
  tenantId: string,
  realm: string,
  treeName: string,
  visited: Set<string>,
  depth: number,
  db: Database,
): Promise<JourneyBundle | null> {
  const safeRealm = assertSafePathSegment(realm, 'Tenant realm', 'INVALID_REALM');
  const safeTreeName = assertSafePathSegment(treeName, 'Journey tree name', 'INVALID_TREE_NAME');
  const rows = await db
    .select()
    .from(journeyCache)
    .where(
      and(
        eq(journeyCache.tenantId, tenantId),
        eq(journeyCache.realm, safeRealm),
        eq(journeyCache.treeName, safeTreeName),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) {
    return null;
  }

  const nextVisited = new Set(visited);
  nextVisited.add(safeTreeName);

  const nestedTrees: Record<string, JourneyBundle> = {};
  if (depth < MAX_INNER_TREE_DEPTH) {
    const childTreeNames = extractInnerTreeReferences(row.treeJson, row.nodesJson);
    for (const childTreeName of childTreeNames) {
      if (nextVisited.has(childTreeName)) {
        continue;
      }
      const childBundle = await loadCachedJourneyInternal(
        tenantId,
        safeRealm,
        childTreeName,
        nextVisited,
        depth + 1,
        db,
      );
      if (childBundle) {
        nestedTrees[childTreeName] = childBundle;
      }
    }
  }

  return {
    treeName: row.treeName,
    realm: row.realm,
    rev: row.rev,
    treeJson: row.treeJson,
    nodesJson: row.nodesJson,
    scriptsJson: row.scriptsJson,
    nestedTrees,
    syncedAt: row.syncedAt.toISOString(),
  };
}

/**
 * Loads a cached journey bundle (plus cached nested inner trees) from Postgres
 * `journey_cache`, redacting `scriptsJson` to `{}` when the caller role is `tier2_support`.
 */
export async function getCachedJourneyForRole(
  tenant: Pick<TenantWithSecrets, 'id' | 'realm'>,
  treeName: string,
  role: UserRole,
  opts?: { db?: Database; visited?: Set<string> },
): Promise<JourneyBundle | null> {
  const cleanTreeName = assertSafePathSegment(treeName, 'Journey tree name', 'INVALID_TREE_NAME');
  const realm = assertSafePathSegment(tenant.realm?.trim() || 'alpha', 'Tenant realm', 'INVALID_REALM');
  const db = opts?.db ?? getDb();
  const bundle = await loadCachedJourneyInternal(
    tenant.id,
    realm,
    cleanTreeName,
    opts?.visited ?? new Set<string>(),
    0,
    db,
  );

  if (!bundle) {
    return null;
  }

  return redactJourneyForRole(bundle, role);
}
