// The database of the Worker (D1, bound as DB): who has a grant and where it
// stands (grants.js), and the keys with their calls (gateway.js).

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS grants (uid TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', profile TEXT NOT NULL DEFAULT '', option TEXT NOT NULL DEFAULT '', issue INTEGER, net_cents INTEGER, status TEXT NOT NULL DEFAULT 'applied', claude TEXT NOT NULL DEFAULT 'none', codex TEXT NOT NULL DEFAULT 'none', claude_extra_dollars INTEGER, codex_extra_dollars INTEGER, training TEXT NOT NULL DEFAULT 'none', key_dollars INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', applied_at INTEGER, updated_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS grant_events (id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL, at INTEGER NOT NULL, actor TEXT NOT NULL, changed TEXT NOT NULL, note TEXT NOT NULL DEFAULT '')`,
  `CREATE INDEX IF NOT EXISTS grant_events_uid ON grant_events (uid, id)`,
  // A key's limit and whether it works are its grant's (key_dollars, status).
  // name, email, issue, limit_micro, revoked_at and checked_at are from when
  // a key carried them itself; nothing reads them now.
  `CREATE TABLE IF NOT EXISTS keys (uid TEXT PRIMARY KEY, name TEXT, email TEXT, issue INTEGER, key_hash TEXT NOT NULL UNIQUE, version INTEGER NOT NULL DEFAULT 1, limit_micro INTEGER NOT NULL, spent_micro INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, revoked_at INTEGER, checked_at INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, uid TEXT NOT NULL, at INTEGER NOT NULL, provider TEXT NOT NULL, model TEXT, path TEXT, status INTEGER, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_write_tokens INTEGER NOT NULL DEFAULT 0, cost_micro INTEGER NOT NULL DEFAULT 0, priced INTEGER NOT NULL DEFAULT 1, ms INTEGER, log TEXT, first_words TEXT)`,
  `CREATE INDEX IF NOT EXISTS requests_uid_at ON requests (uid, at)`,
  `CREATE INDEX IF NOT EXISTS requests_at ON requests (at)`,
];
const ready = new WeakSet();

// The tables are made on the first use of a database.
export async function store(env) {
  if (!env.DB) return null;
  if (!ready.has(env.DB)) {
    await env.DB.batch(SCHEMA.map((sql) => env.DB.prepare(sql)));
    ready.add(env.DB);
  }
  return env.DB;
}
