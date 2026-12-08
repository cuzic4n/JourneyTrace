import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema';

const { Pool } = pg;

export type Database = NodePgDatabase<typeof schema>;

interface DbGlobalCache {
  pool?: pg.Pool;
  db?: Database;
}

const globalForDb = globalThis as typeof globalThis & { __journeyTraceDb?: DbGlobalCache };

function getCache(): DbGlobalCache {
  if (!globalForDb.__journeyTraceDb) {
    globalForDb.__journeyTraceDb = {};
  }
  return globalForDb.__journeyTraceDb;
}

function getPool(): pg.Pool {
  const cache = getCache();
  if (!cache.pool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL environment variable is required');
    }
    cache.pool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }
  return cache.pool;
}

/** Returns the lazily-initialized Drizzle database instance. */
export function getDb(): Database {
  const cache = getCache();
  if (!cache.db) {
    cache.db = drizzle(getPool(), { schema });
  }
  return cache.db;
}

/** Verifies PostgreSQL connectivity on demand without connecting at module load time. */
export async function checkDbHealth(): Promise<boolean> {
  if (!process.env.DATABASE_URL) {
    return false;
  }
  try {
    await getPool().query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}
