import fs from 'node:fs';
import path from 'node:path';

/**
 * Minimal async SQL layer with two interchangeable drivers:
 *  - PostgreSQL when DATABASE_URL is set (recommended for production / serverless).
 *  - SQLite (built-in node:sqlite, no native deps) otherwise — file at DATA_DIR/pdfgo.db.
 *
 * All SQL in the app is written once with `?` placeholders and plain ANSI constructs
 * (TEXT / BIGINT / INTEGER columns, epoch-millisecond timestamps, ON CONFLICT upserts)
 * so it runs unchanged on both engines.
 */
export type Row = Record<string, any>;

export interface Db {
  readonly kind: 'sqlite' | 'postgres';
  get<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T | undefined>;
  all<T extends Row = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  run(sql: string, params?: unknown[]): Promise<{ changes: number }>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    created_at BIGINT NOT NULL,
    last_login_at BIGINT
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    ip TEXT,
    user_agent TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL UNIQUE,
    provider TEXT NOT NULL,
    provider_customer_id TEXT,
    provider_sub_id TEXT,
    cycle TEXT NOT NULL,
    status TEXT NOT NULL,
    current_period_end BIGINT,
    cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_subs_provider_sub ON subscriptions(provider, provider_sub_id)`,
  `CREATE INDEX IF NOT EXISTS idx_subs_provider_cust ON subscriptions(provider, provider_customer_id)`,
  `CREATE TABLE IF NOT EXISTS payments (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    provider_ref TEXT NOT NULL,
    amount BIGINT NOT NULL,
    currency TEXT NOT NULL,
    status TEXT NOT NULL,
    cycle TEXT,
    created_at BIGINT NOT NULL,
    UNIQUE (provider, provider_ref)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_payments_user ON payments(user_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS webhook_events (
    provider TEXT NOT NULL,
    event_id TEXT NOT NULL,
    received_at BIGINT NOT NULL,
    PRIMARY KEY (provider, event_id)
  )`,
  `CREATE TABLE IF NOT EXISTS usage (
    key TEXT NOT NULL,
    day TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (key, day)
  )`,
  `CREATE TABLE IF NOT EXISTS conversions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    tool_slug TEXT NOT NULL,
    file_name TEXT NOT NULL,
    size_bytes BIGINT NOT NULL,
    created_at BIGINT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_conv_user ON conversions(user_id, created_at)`,
];

// ---------- SQLite driver ----------
async function openSqlite(): Promise<Db> {
  const { DatabaseSync } = await import('node:sqlite');
  const dataDir = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), '.data'));
  fs.mkdirSync(dataDir, { recursive: true });
  const file = process.env.SQLITE_PATH || path.join(dataDir, 'pdfgo.db');
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

  // node:sqlite is synchronous; a transaction must not interleave with other
  // callers across awaits, so we serialize all work through a single queue.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T> | T): Promise<T> => {
    const p = queue.then(fn, fn);
    queue = p.catch(() => undefined);
    return p;
  };

  const exec = {
    get: (sql: string, params: unknown[] = []) => raw.prepare(sql).get(...(params as any[])) as Row | undefined,
    all: (sql: string, params: unknown[] = []) => raw.prepare(sql).all(...(params as any[])) as Row[],
    run: (sql: string, params: unknown[] = []) => {
      const r = raw.prepare(sql).run(...(params as any[]));
      return { changes: Number(r.changes) };
    },
  };

  const inner: Db = {
    kind: 'sqlite',
    get: async (s, p) => exec.get(s, p) as any,
    all: async (s, p) => exec.all(s, p) as any,
    run: async (s, p) => exec.run(s, p),
    tx: async (fn) => fn(inner), // already inside the serialized transaction
    close: async () => {},
  };

  return {
    kind: 'sqlite',
    get: (s, p) => serial(() => exec.get(s, p) as any),
    all: (s, p) => serial(() => exec.all(s, p) as any),
    run: (s, p) => serial(() => exec.run(s, p)),
    tx: <T>(fn: (db: Db) => Promise<T>) =>
      serial(async () => {
        raw.exec('BEGIN IMMEDIATE');
        try {
          const out = await fn(inner);
          raw.exec('COMMIT');
          return out;
        } catch (err) {
          raw.exec('ROLLBACK');
          throw err;
        }
      }),
    close: async () => {
      await queue;
      raw.close();
    },
  };
}

// ---------- PostgreSQL driver ----------
function toPg(sql: string): string {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

async function openPostgres(url: string): Promise<Db> {
  const pg = await import('pg');
  const Pool = (pg as any).Pool ?? (pg as any).default.Pool;
  const types = (pg as any).types ?? (pg as any).default.types;
  types.setTypeParser(20, (v: string) => Number(v)); // BIGINT -> number (epoch ms fit safely)
  const useSsl = !/localhost|127\.0\.0\.1/.test(url) && process.env.PGSSLMODE !== 'disable';
  const pool = new Pool({
    connectionString: url,
    max: Number(process.env.PG_POOL_MAX) || 5,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
  });

  const make = (q: { query: (t: string, p?: unknown[]) => Promise<any> }, inTx: boolean): Db => ({
    kind: 'postgres',
    get: async (s, p) => (await q.query(toPg(s), p as unknown[])).rows[0],
    all: async (s, p) => (await q.query(toPg(s), p as unknown[])).rows,
    run: async (s, p) => ({ changes: (await q.query(toPg(s), p as unknown[])).rowCount ?? 0 }),
    tx: async (fn) => {
      if (inTx) return fn(make(q, true));
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn(make(client, true));
        await client.query('COMMIT');
        return out;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: async () => {
      if (!inTx) await pool.end();
    },
  });
  return make(pool, false);
}

let dbPromise: Promise<Db> | null = null;

export function getDb(): Promise<Db> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const url = process.env.DATABASE_URL?.trim();
      if (url) {
        let pgDb: Db | null = null;
        try {
          pgDb = await openPostgres(url);
          for (const stmt of SCHEMA) await pgDb.run(stmt);
          return pgDb;
        } catch (err) {
          await pgDb?.close().catch(() => {});
          const isHostedProd =
            process.env.NODE_ENV === 'production' ||
            Boolean(process.env.VERCEL || process.env.RENDER || process.env.RAILWAY_ENVIRONMENT || process.env.FLY_APP_NAME);
          if (isHostedProd) throw err;
          console.warn(
            `[pdfgo] PostgreSQL unavailable in dev (${err instanceof Error ? err.message : String(err)}); falling back to local SQLite.`
          );
        }
      }
      const db = await openSqlite();
      for (const stmt of SCHEMA) await db.run(stmt);
      return db;
    })();
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}
