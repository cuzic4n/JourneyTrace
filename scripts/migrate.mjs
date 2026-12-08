import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';

const { Pool } = pg;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForDb(pool, maxAttempts = 10) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      if (attempt === maxAttempts) {
        throw err;
      }
      console.log(`Waiting for database (attempt ${attempt}/${maxAttempts})...`);
      await sleep(1000);
    }
  }
}

async function runMigrations() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required to run migrations');
  }

  const pool = new Pool({ connectionString });
  try {
    await waitForDb(pool);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS "_migrations" (
        "filename" TEXT PRIMARY KEY,
        "applied_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const migrationsDir = path.resolve(process.cwd(), 'drizzle');
    let entries = [];
    try {
      entries = await fs.readdir(migrationsDir);
    } catch (err) {
      if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
        console.log('No drizzle directory found; skipping migrations.');
        return;
      }
      throw err;
    }

    const sqlFiles = entries.filter((name) => name.endsWith('.sql')).sort();
    for (const filename of sqlFiles) {
      const existing = await pool.query(
        'SELECT 1 FROM "_migrations" WHERE "filename" = $1',
        [filename],
      );
      if (existing.rowCount && existing.rowCount > 0) {
        continue;
      }

      const fullPath = path.join(migrationsDir, filename);
      const rawSql = await fs.readFile(fullPath, 'utf8');
      const statements = rawSql
        .split('--> statement-breakpoint')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        for (const stmt of statements) {
          await client.query(stmt);
        }
        await client.query(
          'INSERT INTO "_migrations" ("filename") VALUES ($1) ON CONFLICT ("filename") DO NOTHING',
          [filename],
        );
        await client.query('COMMIT');
        console.log(`Applied migration: ${filename}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }
  } finally {
    await pool.end();
  }
}

runMigrations().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
