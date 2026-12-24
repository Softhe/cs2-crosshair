import type { Store, Session, Snapshot } from './store.js';
export type Query = (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;
export const schema = [
  'CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, owner TEXT NOT NULL, csrf TEXT NOT NULL, expires BIGINT NOT NULL)',
  "CREATE TABLE IF NOT EXISTS libraries (owner TEXT PRIMARY KEY, revision BIGINT NOT NULL CHECK (revision >= 0), entries JSONB NOT NULL DEFAULT '[]'::jsonb)",
  'CREATE TABLE IF NOT EXISTS nonces (nonce TEXT PRIMARY KEY, expires BIGINT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS states (id TEXT PRIMARY KEY, expires BIGINT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS rate_limits (id TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires BIGINT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS preferences (owner TEXT PRIMARY KEY, value JSONB NOT NULL, updated BIGINT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires)',
  'CREATE INDEX IF NOT EXISTS sessions_owner ON sessions(owner)',
  'CREATE INDEX IF NOT EXISTS states_expiry ON states(expires)',
  'CREATE INDEX IF NOT EXISTS nonces_expiry ON nonces(expires)',
  'CREATE INDEX IF NOT EXISTS rate_limits_expiry ON rate_limits(expires)',
] as const;
async function connection(databaseUrl: string): Promise<Query> {
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(databaseUrl);
  return async (text, params = []) => (await sql.query(text, params)) as Record<string, unknown>[];
}
export async function migrateDatabase(databaseUrl: string, query?: Query) {
  const run = query ?? (await connection(databaseUrl));
  for (const statement of schema) await run(statement);
}
export async function createNeonStore(databaseUrl: string, query?: Query): Promise<Store> {
  const run = query ?? (await connection(databaseUrl));
  const snapshot = (row: Record<string, unknown>): Snapshot => ({
    revision: Number(row.revision),
    entries: row.entries as unknown[],
  });
  return {
    async cleanup(now) {
      await run(
        'WITH expired_sessions AS (DELETE FROM sessions WHERE expires <= $1), expired_states AS (DELETE FROM states WHERE expires <= $1), expired_limits AS (DELETE FROM rate_limits WHERE expires <= $1) DELETE FROM nonces WHERE expires <= $1',
        [now],
      );
    },
    async session(id, now) {
      const [row] = await run('SELECT id, owner, csrf, expires FROM sessions WHERE id=$1 AND expires>$2', [
        id,
        now,
      ]);
      return row ? ({ ...row, expires: Number(row.expires) } as Session) : undefined;
    },
    async addSession(s, keep) {
      await run('INSERT INTO sessions(id,owner,csrf,expires) VALUES ($1,$2,$3,$4)', [
        s.id,
        s.owner,
        s.csrf,
        s.expires,
      ]);
      if (keep === undefined) return;
      // A separate statement, so it sees every session committed so far. Whichever of several
      // concurrent sign-ins prunes last sees them all, which a single insert-and-prune statement
      // cannot: each would prune from a snapshot taken before the other's insert.
      await run(
        'DELETE FROM sessions WHERE owner=$1 AND id NOT IN ' +
          '(SELECT id FROM sessions WHERE owner=$1 ORDER BY expires DESC, id LIMIT $2)',
        [s.owner, keep],
      );
    },
    async renewSession(id, expires) {
      await run('UPDATE sessions SET expires=$2 WHERE id=$1', [id, expires]);
    },
    async deleteSession(id) {
      await run('DELETE FROM sessions WHERE id=$1', [id]);
    },
    async deleteSessions(owner) {
      await run('DELETE FROM sessions WHERE owner=$1', [owner]);
    },
    async addState(id, expires) {
      await run('INSERT INTO states(id,expires) VALUES ($1,$2)', [id, expires]);
    },
    async consumeState(id, now) {
      return (
        (await run('DELETE FROM states WHERE id=$1 AND expires>$2 RETURNING id', [id, now])).length === 1
      );
    },
    async hasNonce(nonce) {
      return (await run('SELECT nonce FROM nonces WHERE nonce=$1', [nonce])).length !== 0;
    },
    async addNonce(nonce, expires) {
      return (
        (
          await run(
            'INSERT INTO nonces(nonce,expires) VALUES ($1,$2) ON CONFLICT(nonce) DO NOTHING RETURNING nonce',
            [nonce, expires],
          )
        ).length === 1
      );
    },
    async hit(bucket, expires) {
      const [row] = await run(
        'INSERT INTO rate_limits(id,hits,expires) VALUES ($1,1,$2) ON CONFLICT(id) DO UPDATE SET hits=rate_limits.hits+1 RETURNING hits',
        [bucket, expires],
      );
      return Number(row?.hits);
    },
    async latest(owner) {
      const [row] = await run('SELECT revision,entries FROM libraries WHERE owner=$1', [owner]);
      return row ? snapshot(row) : { revision: 0, entries: [] };
    },
    async save(owner, revision, entries) {
      // Conditional insertion and row-locked comparison keep concurrent first saves and updates atomic.
      const [row] =
        revision === 0
          ? await run(
              'INSERT INTO libraries(owner,revision,entries) VALUES ($1,1,$2::jsonb) ON CONFLICT(owner) DO NOTHING RETURNING revision,entries',
              [owner, JSON.stringify(entries)],
            )
          : await run(
              'UPDATE libraries SET revision=revision+1,entries=$3::jsonb WHERE owner=$1 AND revision=$2 RETURNING revision,entries',
              [owner, revision, JSON.stringify(entries)],
            );
      return row ? snapshot(row) : null;
    },
    async preferences(owner) {
      const [row] = await run('SELECT value,updated FROM preferences WHERE owner=$1', [owner]);
      return { preferences: row ? row.value : null, revision: Number(row?.updated ?? 0) };
    },
    async savePreferences(owner, value, updated, revision) {
      const next = Math.max(updated, revision + 1);
      const statement =
        revision === 0
          ? 'INSERT INTO preferences(owner,value,updated) VALUES ($1,$2::jsonb,$3) ON CONFLICT(owner) DO NOTHING RETURNING updated'
          : 'UPDATE preferences SET value=$2::jsonb,updated=$3 WHERE owner=$1 AND updated=$4 RETURNING updated';
      const params =
        revision === 0
          ? [owner, JSON.stringify(value), next]
          : [owner, JSON.stringify(value), next, revision];
      const [row] = await run(statement, params);
      return row ? Number(row.updated) : null;
    },
    close() {},
  };
}
