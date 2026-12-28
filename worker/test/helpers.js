import { DatabaseSync } from "node:sqlite";

// D1 as the Worker uses it, over SQLite in memory. `made` is SQL that ran
// before the Worker came to the database.
export function d1(made = "") {
  const db = new DatabaseSync(":memory:");
  if (made) db.exec(made);
  const prepare = (sql, args = []) => ({
    bind: (...next) => prepare(sql, next),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  return {
    prepare: (sql) => prepare(sql),
    batch: async (statements) => {
      const results = [];
      for (const statement of statements) results.push(await statement.all());
      return results;
    },
  };
}

// The Gumroad sign-in of the Worker as the Gumroad user `uid`: /apply with an
// option, Gumroad, and the reply of the callback. Gumroad is the only place
// the sign-in may ask.
export async function signInAs(worker, env, option, { uid = "u_1" } = {}) {
  const origin = "https://antiwork.com";
  const full = {
    ...env,
    GUMROAD_CLIENT_ID: "id",
    GUMROAD_CLIENT_SECRET: "secret",
  };
  const started = await worker.fetch(
    new Request(`${origin}/apply?option=${option}`),
    full
  );
  const state = new URL(started.headers.get("location")).searchParams.get(
    "state"
  );
  globalThis.fetch = async (url) => {
    const href = String(url);
    const json = (data) => new Response(JSON.stringify(data));
    if (href.endsWith("/oauth/token")) return json({ access_token: "tok" });
    if (href.endsWith("/v2/user")) {
      return json({
        success: true,
        user: { user_id: uid, name: "Ada", email: "ada@example.com" },
      });
    }
    if (href.includes("/v2/sales/summary")) {
      return json({ success: true, net_cents: 5, gross_cents: 5 });
    }
    throw new Error(`unexpected fetch ${href}`);
  };
  return worker.fetch(
    new Request(
      `${origin}/apply/callback?code=c&state=${encodeURIComponent(state)}`,
      { headers: { cookie: `apply_state=${state}` } }
    ),
    full
  );
}
