// One D1 database per user.
//
// A Worker can only use D1 databases bound in wrangler.jsonc, and bindings are fixed at deploy time,
// so databases created at runtime are provisioned and queried through Cloudflare's REST API instead.
// The DIRECTORY binding (a normal D1 binding) records which database belongs to which user.
// Each query is an HTTP round trip to api.cloudflare.com, so keep it to catalogue-sized work.

import type { Env } from './cf.ts';
import { USER_MIGRATIONS } from './schema.ts';

const API = 'https://api.cloudflare.com/client/v4';

interface Envelope<T> {
  success: boolean;
  errors: { code: number; message: string }[];
  result: T;
}

export class CloudflareError extends Error {
  status: number;
  errors: { code: number; message: string }[];
  /** Seconds Cloudflare asked us to wait (a 429's Retry-After), when it said. */
  retryAfter?: number;
  constructor(status: number, errors: { code: number; message: string }[], retryAfter?: number) {
    super(`Cloudflare API ${status}: ${errors.map((e) => e.message).join('; ') || 'request failed'}`);
    this.status = status;
    this.errors = errors;
    this.retryAfter = retryAfter;
  }
}

async function api<T>(env: Env, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}/accounts/${env.CF_ACCOUNT_ID}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${env.CF_API_TOKEN}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const envelope = (await response.json().catch(() => null)) as Envelope<T> | null;
  if (!response.ok || !envelope?.success) {
    const wait = Number(response.headers.get('retry-after'));
    throw new CloudflareError(response.status, envelope?.errors ?? [], Number.isFinite(wait) && wait > 0 ? wait : undefined);
  }
  return envelope.result;
}

/** Longest a cached list is trusted, in case an invalidation was lost. */
const CACHE_TTL_MS = 10 * 60 * 1000;
/** D1 rows are limited to 2 MB; a list bigger than this is just not cached. */
const CACHE_MAX_JSON = 900_000;

export class UserDb {
  private readonly env: Env;
  readonly databaseId: string;
  /** What this database's cached lists are filed under in the directory. */
  protected cacheKey: string;

  constructor(env: Env, databaseId: string) {
    this.env = env;
    this.databaseId = databaseId;
    this.cacheKey = databaseId;
  }

  async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const [result] = await api<{ results: T[] }[]>(this.env, `/d1/database/${this.databaseId}/query`, { sql, params });
    return result?.results ?? [];
  }

  /**
   * Every change goes through here (reads use `all` and `first`), so it is where cached lists are
   * dropped. Answers the statement's rows, so a write with `RETURNING` can tell whether it changed anything.
   */
  async run<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    const rows = await this.all<T>(sql, params);
    await this.invalidate();
    return rows;
  }

  /** Several changes in one request to Cloudflare, which D1 runs as a transaction (all or none), dropping the cached lists once. */
  async runAll(statements: { sql: string; params: unknown[] }[]): Promise<void> {
    if (!statements.length) return;
    await this.batch(statements);
    await this.invalidate();
  }

  protected async batch(statements: { sql: string; params: unknown[] }[]): Promise<void> {
    await api(this.env, `/d1/database/${this.databaseId}/query`, { batch: statements });
  }

  private async invalidate(): Promise<void> {
    try {
      await this.env.DIRECTORY.prepare(
        "INSERT INTO catalogue_cache (db_key, kind, json, cached_at, version) VALUES (?, '', '', ?, 1) ON CONFLICT(db_key, kind) DO UPDATE SET cached_at = excluded.cached_at, version = version + 1",
      )
        .bind(this.cacheKey, Date.now())
        .run();
    } catch {
      // No cache table yet (or the directory is down): lists are read afresh until the TTL passes.
    }
  }

  /** The cached copy of a list if it is current (else null), and the database's change count now. */
  private async peek<T>(kind: string): Promise<{ rows: T[] | null; version: number | null }> {
    try {
      const { results } = await this.env.DIRECTORY.prepare('SELECT kind, json, cached_at, version FROM catalogue_cache WHERE db_key = ?')
        .bind(this.cacheKey)
        .all<{ kind: string; json: string; cached_at: number; version: number }>();
      const version = results.find((r) => r.kind === '')?.version ?? 0;
      const hit = results.find((r) => r.kind === kind);
      // Read at the count there is now: nothing has changed since. (The time is only for the TTL.)
      const current = hit && hit.version === version && Date.now() - hit.cached_at < CACHE_TTL_MS;
      return { rows: current ? (JSON.parse(hit.json) as T[]) : null, version };
    } catch {
      // No cache: the caller reads the database itself.
      return { rows: null, version: null };
    }
  }

  /** How many times this database's documents and folders have changed (the count the cached lists go by); 0 when it can't be read. */
  async changeCount(): Promise<number> {
    try {
      const row = await this.env.DIRECTORY.prepare("SELECT version FROM catalogue_cache WHERE db_key = ? AND kind = ''").bind(this.cacheKey).first<{ version: number }>();
      return row?.version ?? 0;
    } catch {
      return 0;
    }
  }

  /** The cached copy of a list if it is current, else null. */
  async peekList<T>(kind: string): Promise<T[] | null> {
    return (await this.peek<T>(kind)).rows;
  }

  /**
   * A list from this database (`kind` names it), served from the directory's copy when that is
   * current. `load` reads it for real; it runs on a miss and its result is kept, marked with the
   * change count from before `load` started: a change made while it ran leaves the copy out of
   * date, never wrong.
   */
  async cachedList<T>(kind: string, load: () => Promise<T[]>): Promise<T[]> {
    const { rows: cached, version } = await this.peek<T>(kind);
    if (cached) return cached;
    const rows = await load();
    if (version === null) return rows;
    try {
      const json = JSON.stringify(rows);
      if (json.length <= CACHE_MAX_JSON) {
        await this.env.DIRECTORY.prepare(
          'INSERT INTO catalogue_cache (db_key, kind, json, cached_at, version) VALUES (?, ?, ?, ?, ?) ON CONFLICT(db_key, kind) DO UPDATE SET json = excluded.json, cached_at = excluded.cached_at, version = excluded.version',
        )
          .bind(this.cacheKey, kind, json, Date.now(), version)
          .run();
      }
    } catch {
      // Only a head start for the next listing.
    }
    return rows;
  }

  async first<T>(sql: string, params: unknown[] = []): Promise<T | null> {
    return (await this.all<T>(sql, params))[0] ?? null;
  }
}

/** Applies the migrations a database hasn't seen. Safe to repeat, and to run concurrently. */
async function migrate(db: UserDb): Promise<number> {
  await db.run('CREATE TABLE IF NOT EXISTS _migrations (version INTEGER PRIMARY KEY)');
  const applied = new Set((await db.all<{ version: number }>('SELECT version FROM _migrations')).map((r) => r.version));
  for (const [index, statements] of USER_MIGRATIONS.entries()) {
    const version = index + 1;
    if (applied.has(version)) continue;
    // In one transaction with its version: one stopped half way (a 429, a timeout) would otherwise
    // be run again from the start, and fail for good on the table it had already made.
    const record = { sql: 'INSERT INTO _migrations (version) VALUES (?)', params: [version] };
    try {
      await db.runAll([...statements.map((sql) => ({ sql, params: [] })), record]);
    } catch (error) {
      // A request running at the same time got there first (its batch went through, so this one's didn't).
      const now = await db.all<{ version: number }>('SELECT version FROM _migrations WHERE version = ?', [version]);
      if (!now.length) throw error;
    }
  }
  return USER_MIGRATIONS.length;
}

/**
 * Whether users' catalogues live in the DIRECTORY database (per-user tables) rather than a database
 * each: in local development (`ENVIRONMENT=local`), where Cloudflare's REST API for creating one
 * doesn't exist, and on a self-hosted server (`SINGLE_DATABASE=true`), where one database is simpler
 * and needs no API token.
 */
export const cataloguesInDirectory = (env: Env): boolean => env.ENVIRONMENT === 'local' || env.SINGLE_DATABASE === 'true';

/** Whether cloud documents can be stored: in the directory, or with what per-user databases need. */
export const cloudStorageConfigured = (env: Env): boolean =>
  cataloguesInDirectory(env) || (!!env.CF_API_TOKEN && !!env.CF_ACCOUNT_ID && !env.CF_ACCOUNT_ID.startsWith('REPLACE'));

/**
 * A user's catalogue in the DIRECTORY database (`cataloguesInDirectory`). The same SQL runs; the
 * per-user tables just get a per-user name (`local_<id>_` locally, `user_<id>_` on a self-hosted server).
 */
class DirectoryUserDb extends UserDb {
  private readonly prefix: string;

  constructor(
    private readonly directory: Env['DIRECTORY'],
    userId: string,
    env: Env,
    /** Run a batch as one transaction (D1's `batch`); locally they run one at a time, as before. */
    private readonly atomic: boolean,
  ) {
    super(env, 'local');
    if (!/^[0-9a-f]+$/.test(userId)) throw new Error('unexpected user id');
    this.prefix = `${atomic ? 'user' : 'local'}_${userId}_`;
    this.cacheKey = this.prefix;
  }

  protected override async batch(statements: { sql: string; params: unknown[] }[]): Promise<void> {
    if (this.atomic) {
      await this.directory.batch(statements.map(({ sql, params }) => this.directory.prepare(this.rewrite(sql)).bind(...params)));
      return;
    }
    for (const { sql, params } of statements) await this.all(sql, params);
  }

  /** Table and index names are the only identifiers the per-user schema uses (see schema.ts). */
  private rewrite(sql: string): string {
    return sql.replace(/\b(documents_updated|documents|folders|preferences|reading_places|word_counts|script_claims|live_marker|live_owner|seen_marks|seen_baseline|seen_comments|seen_muted|recent_opens|versions|trash|_migrations)\b/g, `${this.prefix}$1`);
  }

  override async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.directory.prepare(this.rewrite(sql)).bind(...params).all<T>()).results;
  }
}

/**
 * Migrations of catalogues kept in the directory, per directory database: one per user and process,
 * shared by requests that arrive together (locally a migration's statements run one at a time, not as
 * one transaction, so two at once would both make the same tables). Each user's entry is `'done'`, or
 * when the migration under way started.
 */
const migratedLocally = new WeakMap<object, Map<string, number | 'done'>>();

/** How often a request waiting on another's migration looks again, and when it gives up on that one and migrates itself. */
const MIGRATION_POLL_MS = 25;
const MIGRATION_STALE_MS = 30_000;

/**
 * Runs `run` for `key` once per process. A request that arrives while another's run is under way waits
 * for it on its own timers rather than awaiting that request's promise: in Workers a promise carries on
 * in the request that settled it, so the waiting request's next query would be refused as I/O on behalf
 * of a different request. A run that fails, or was left hanging (its request went away), is tried again.
 */
export async function onceAcrossRequests(
  started: Map<string, number | 'done'>,
  key: string,
  run: () => Promise<unknown>,
  now: () => number = Date.now,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<void> {
  for (;;) {
    const state = started.get(key);
    if (state === 'done') return;
    if (state !== undefined && now() - state < MIGRATION_STALE_MS) {
      await wait(MIGRATION_POLL_MS);
      continue;
    }
    const mine = now();
    started.set(key, mine);
    try {
      await run();
    } catch (error) {
      if (started.get(key) === mine) started.delete(key);
      throw error;
    }
    started.set(key, 'done');
    return;
  }
}

async function createDatabase(env: Env, userId: string): Promise<string> {
  // Dev databases live in the same account but can never be mistaken for (or collide with) production's.
  const name = `${env.ENVIRONMENT === 'production' ? 'golemdocs-user-' : 'golemdocs-dev-user-'}${userId}`;
  try {
    return (await api<{ uuid: string }>(env, '/d1/database', { name })).uuid;
  } catch (error) {
    // A concurrent first request may have created it already; the name is deterministic.
    const existing = await api<{ uuid: string; name: string }[]>(env, `/d1/database?name=${encodeURIComponent(name)}`).catch(() => []);
    const found = existing.find((d) => d.name === name);
    if (found) return found.uuid;
    throw error;
  }
}

interface DirectoryRow {
  database_id: string;
  schema_version: number;
}

/** The user's database if they have one already; never creates one (people without sync get none). */
export async function existingUserDb(env: Env, userId: string): Promise<UserDb | null> {
  if (!cataloguesInDirectory(env)) {
    const row = await env.DIRECTORY.prepare('SELECT 1 AS found FROM users WHERE user_id = ?').bind(userId).first<{ found: number }>();
    if (!row) return null;
  }
  return userDb(env, userId);
}

/** The user's database, created and migrated on first use. */
export async function userDb(env: Env, userId: string): Promise<UserDb> {
  if (cataloguesInDirectory(env)) {
    const local = new DirectoryUserDb(env.DIRECTORY, userId, env, env.ENVIRONMENT !== 'local');
    // Once per process: migrating on every request cost several queries (and dropped the cached lists each time).
    const started = migratedLocally.get(env.DIRECTORY) ?? new Map<string, number | 'done'>();
    migratedLocally.set(env.DIRECTORY, started);
    await onceAcrossRequests(started, userId, () => migrate(local));
    return local;
  }
  const lookup = () =>
    env.DIRECTORY.prepare('SELECT database_id, schema_version FROM users WHERE user_id = ?').bind(userId).first<DirectoryRow>();

  let row = await lookup();
  if (!row) {
    const databaseId = await createDatabase(env, userId);
    const version = await migrate(new UserDb(env, databaseId));
    await env.DIRECTORY.prepare(
      'INSERT INTO users (user_id, database_id, schema_version, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO NOTHING',
    )
      .bind(userId, databaseId, version, Date.now())
      .run();
    row = await lookup();
    if (!row) throw new Error('failed to register user database');
  }

  const db = new UserDb(env, row.database_id);
  if (row.schema_version < USER_MIGRATIONS.length) {
    const version = await migrate(db);
    await env.DIRECTORY.prepare('UPDATE users SET schema_version = ? WHERE user_id = ?').bind(version, userId).run();
  }
  return db;
}
