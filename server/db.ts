import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Pool, type PoolClient } from 'pg';

export function createPool(connectionString: string) {
  const pool = new Pool({ connectionString, max: 8, connectionTimeoutMillis: 5_000, statement_timeout: 15_000 });
  pool.on('error', () => console.error('DATABASE_IDLE_CONNECTION_ERROR'));
  return pool;
}

export async function withTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let reusable = true;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      reusable = false;
    }
    throw error;
  } finally {
    client.release(!reusable);
  }
}

export async function migrate(pool: Pool) {
  const directory = resolve('server/migrations');
  const files = (await readdir(directory)).filter((file) => /^\d+_[a-z_]+\.sql$/.test(file)).sort();
  if (files.length === 0) throw new Error('MIGRATIONS_MISSING');
  await withTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(65142, 1)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await client.query<{ name: string }>('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map(({ name }) => name));
    for (const file of files) {
      if (applied.has(file)) continue;
      await client.query(await readFile(resolve(directory, file), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
    }
  });
}

export async function lockLibrary(client: PoolClient, ownerId: string) {
  await client.query('INSERT INTO user_libraries (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [ownerId]);
  const { rows } = await client.query<{ revision: string }>(
    'SELECT revision::text FROM user_libraries WHERE user_id = $1 FOR UPDATE', [ownerId],
  );
  return rows[0].revision;
}

export async function advanceRevision(client: PoolClient, ownerId: string) {
  const { rows } = await client.query<{ revision: string }>(
    'UPDATE user_libraries SET revision = revision + 1 WHERE user_id = $1 RETURNING revision::text', [ownerId],
  );
  return rows[0].revision;
}
