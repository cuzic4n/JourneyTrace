import { and, desc, eq, or } from 'drizzle-orm';
import { getDb, type Database } from '@/db';
import { savedQueries } from '@/db/schema';
import type { SearchQueryType } from '@/lib/logs/provider';
import type { TimeWindowPreset } from '@/lib/logs/time-window';

export type RunStatusFilter = 'all' | 'failure' | 'abandoned' | 'success';

export interface SavedQueryRecord {
  id: string;
  tenantId: string;
  name: string;
  query: string;
  queryType: SearchQueryType;
  preset: TimeWindowPreset;
  treeName: string | null;
  errorText: string | null;
  statusFilter: RunStatusFilter;
  isShared: boolean;
  createdBy: string;
  createdAt: string;
}

export interface CreateSavedQueryInput {
  tenantId: string;
  name: string;
  query?: string;
  queryType?: SearchQueryType;
  preset?: TimeWindowPreset;
  treeName?: string | null;
  errorText?: string | null;
  statusFilter?: RunStatusFilter;
  isShared?: boolean;
  createdBy: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toRecord(row: typeof savedQueries.$inferSelect): SavedQueryRecord {
  return {
    id: row.id,
    tenantId: row.tenantId,
    name: row.name,
    query: row.query,
    queryType: (row.queryType as SearchQueryType) || 'auto',
    preset: (row.preset as TimeWindowPreset) || '15m',
    treeName: row.treeName ?? null,
    errorText: row.errorText ?? null,
    statusFilter: (row.statusFilter as RunStatusFilter) || 'all',
    isShared: row.isShared,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listSavedQueries(
  params: { userId: string; tenantId?: string },
  db?: Database,
): Promise<SavedQueryRecord[]> {
  const database = db ?? getDb();
  const accessFilter = or(
    eq(savedQueries.isShared, true),
    eq(savedQueries.createdBy, params.userId),
  );
  const whereClause = params.tenantId?.trim()
    ? and(eq(savedQueries.tenantId, params.tenantId.trim()), accessFilter)
    : accessFilter;

  const rows = await database
    .select()
    .from(savedQueries)
    .where(whereClause)
    .orderBy(desc(savedQueries.createdAt))
    .limit(50);

  return rows.map(toRecord);
}

export async function createSavedQuery(
  input: CreateSavedQueryInput,
  db?: Database,
): Promise<SavedQueryRecord> {
  const database = db ?? getDb();
  const [created] = await database
    .insert(savedQueries)
    .values({
      tenantId: input.tenantId.trim(),
      name: input.name.trim(),
      query: input.query?.trim() ?? '',
      queryType: input.queryType ?? 'auto',
      preset: input.preset ?? '15m',
      treeName: input.treeName?.trim() || null,
      errorText: input.errorText?.trim() || null,
      statusFilter: input.statusFilter ?? 'all',
      isShared: input.isShared ?? true,
      createdBy: input.createdBy,
    })
    .returning();

  return toRecord(created!);
}

export async function deleteSavedQuery(
  id: string,
  actor: { userId: string; isEngineer: boolean },
  db?: Database,
): Promise<boolean> {
  if (!UUID_RE.test(id)) {
    return false;
  }
  const database = db ?? getDb();
  const whereClause = actor.isEngineer
    ? eq(savedQueries.id, id)
    : and(eq(savedQueries.id, id), eq(savedQueries.createdBy, actor.userId));

  const deleted = await database
    .delete(savedQueries)
    .where(whereClause)
    .returning({ id: savedQueries.id });
  return deleted.length > 0;
}
