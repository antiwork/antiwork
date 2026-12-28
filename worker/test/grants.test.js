import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import worker, { sign } from "../index.js";
import { checked, grantOf, setGrant, todo } from "../grants.js";
import { d1, signInAs } from "./helpers.js";

const ORIGIN = "https://antiwork.com";
const TOKEN = "t".repeat(40);
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function makeEnv() {
  return {
    SITE_URL: "https://antiwork.com",
    GITHUB_REPO: "antiwork/artist-applications",
    GITHUB_TOKEN: "gh",
    SESSION_SECRET: "s".repeat(40),
    MIN_CENTS: "100000",
    OPEN_OPTIONS: "idea",
    GRANTS_API_TOKEN: TOKEN,
    DB: d1(),
  };
}

// A call to /api/grants as whoever runs the grants.
async function api(env, path, { method = "GET", body, token = TOKEN } = {}) {
  const response = await worker.fetch(
    new Request(`${ORIGIN}/api/grants${path}`, {
      method,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env
  );
  return { status: response.status, response, data: await response.json() };
}

const events = async (env, uid) =>
  (
    await env.DB.prepare(
      "SELECT actor, changed, note FROM grant_events WHERE uid = ? ORDER BY id"
    )
      .bind(uid)
      .all()
  ).results.map((event) => ({ ...event, changed: JSON.parse(event.changed) }));

// Sends a pitch as a signed-in seller, for the $2,000 grant unless `option`
// says the other. GitHub files it as issue `number`.
async function pitch(
  env,
  { uid = "u_1", email = "ada@example.com", number, option = "idea" }
) {
  const session = await sign(
    {
      uid,
      name: "Ada",
      email,
      url: "https://ada.gumroad.com",
      net: 2500000,
      gross: 2600000,
      exp: Math.floor(Date.now() / 1000) + 60,
    },
    env.SESSION_SECRET
  );
  globalThis.fetch = async (url) => {
    assert.match(String(url), /^https:\/\/api\.github\.com\//);
    return new Response(JSON.stringify({ number }), { status: 201 });
  };
  return worker.fetch(
    new Request(`${ORIGIN}/apply/submit`, {
      method: "POST",
      body: new URLSearchParams({ session, option, pitch: "A game." }),
    }),
    env
  );
}

test("a pitch that is sent is a row in the grants table, to be decided on", async () => {
  const env = makeEnv();
  const sent = await pitch(env, { number: 12 });
  assert.equal(sent.status, 303);
  const grant = await grantOf("u_1", env);
  assert.equal(grant.status, "applied");
  assert.equal(grant.name, "Ada");
  assert.equal(grant.email, "ada@example.com");
  assert.equal(grant.profile, "https://ada.gumroad.com");
  assert.equal(grant.option, "idea");
  assert.equal(grant.kind, "usage");
  assert.equal(grant.issue, 12);
  assert.equal(grant.net_cents, 2500000);
  assert.equal(grant.claude, "none");
  assert.equal(grant.codex, "none");
  assert.equal(grant.training, "none");
  assert.equal(grant.claude_extra_dollars, null);
  assert.equal(grant.key_dollars, 0);
  assert.ok(grant.applied_at > 0);
  const [first] = await events(env, "u_1");
  assert.equal(first.actor, "apply");
  assert.equal(first.changed.issue, 12);
});

test("pitching again keeps a running grant and the address its invites went to, and reopens any other", async () => {
  const env = makeEnv();
  await pitch(env, { number: 12 });
  await setGrant(
    "u_1",
    { status: "accepted", email: "work@example.com", claude: "active" },
    env
  );
  await pitch(env, { number: 13, email: "new@example.com" });
  let grant = await grantOf("u_1", env);
  assert.equal(grant.status, "accepted");
  assert.equal(grant.email, "work@example.com");
  assert.equal(grant.claude, "active");
  assert.equal(grant.issue, 13);

  await setGrant("u_1", { status: "declined" }, env);
  await pitch(env, { number: 14, email: "new@example.com" });
  grant = await grantOf("u_1", env);
  assert.equal(grant.status, "applied");
  assert.equal(grant.email, "new@example.com");
  assert.equal(grant.issue, 14);
});

test("the grant they pick is the kind of their row, and a running grant keeps its own", async () => {
  const env = { ...makeEnv(), OPEN_OPTIONS: "idea,plans" };
  await pitch(env, { number: 12, option: "plans" });
  let grant = await grantOf("u_1", env);
  assert.equal(grant.option, "plans");
  assert.equal(grant.kind, "plans");

  // They pitch again for the other one before we have decided.
  await pitch(env, { number: 13 });
  grant = await grantOf("u_1", env);
  assert.equal(grant.option, "idea");
  assert.equal(grant.kind, "usage");

  // Yes, and then they ask for the $200 one: the pitch is on the row, and
  // the grant stays what it is until someone changes it.
  await setGrant("u_1", { status: "accepted" }, env);
  await pitch(env, { number: 14, option: "plans" });
  grant = await grantOf("u_1", env);
  assert.equal(grant.status, "accepted");
  assert.equal(grant.option, "plans");
  assert.equal(grant.issue, 14);
  assert.equal(grant.kind, "usage");

  // Over, and they come back for the other kind: its limits are to be set.
  await setGrant(
    "u_1",
    { status: "ended", claude_extra_dollars: 900, codex_extra_dollars: 850 },
    env
  );
  await pitch(env, { number: 15, option: "plans" });
  grant = await grantOf("u_1", env);
  assert.equal(grant.status, "applied");
  assert.equal(grant.kind, "plans");
  assert.equal(grant.claude_extra_dollars, null);
  assert.equal(grant.codex_extra_dollars, null);
});

test("a database from before there were two grants gets what it lacks, and keeps its rows", async () => {
  // The two tables as they were, with a grant and a key in them.
  const env = {
    ...makeEnv(),
    DB: d1(`
      CREATE TABLE grants (uid TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', profile TEXT NOT NULL DEFAULT '', option TEXT NOT NULL DEFAULT '', issue INTEGER, net_cents INTEGER, status TEXT NOT NULL DEFAULT 'applied', claude TEXT NOT NULL DEFAULT 'none', codex TEXT NOT NULL DEFAULT 'none', claude_extra_dollars INTEGER, codex_extra_dollars INTEGER, training TEXT NOT NULL DEFAULT 'none', key_dollars INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', applied_at INTEGER, updated_at INTEGER NOT NULL);
      CREATE TABLE keys (uid TEXT PRIMARY KEY, name TEXT, email TEXT, issue INTEGER, key_hash TEXT NOT NULL UNIQUE, version INTEGER NOT NULL DEFAULT 1, limit_micro INTEGER NOT NULL, spent_micro INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, revoked_at INTEGER, checked_at INTEGER NOT NULL DEFAULT 0);
      INSERT INTO grants (uid, name, email, option, issue, status, updated_at) VALUES ('old==', 'Esme', 'esme@example.com', 'idea', 1, 'applied', 5);
      INSERT INTO keys (uid, key_hash, limit_micro, spent_micro, created_at) VALUES ('old==', 'h', 1000000, 250000, 5);
    `),
  };
  const grant = await grantOf("old==", env);
  assert.equal(grant.name, "Esme");
  assert.equal(grant.issue, 1);
  assert.equal(grant.updated_at, 5);
  // Everyone who applied when there was one grant applied for that one.
  assert.equal(grant.kind, "usage");
  const key = await env.DB.prepare("SELECT * FROM keys").first();
  assert.equal(key.spent_micro, 250000);
  assert.equal(key.month, "");
  assert.equal(key.month_micro, 0);
  // It takes the new field from then on.
  const set = await api(env, "/old==", {
    method: "POST",
    body: { kind: "plans", key_dollars: 50 },
  });
  assert.equal(set.status, 200);
  assert.equal(set.data.grant.kind, "plans");
  // Another copy of the Worker finds nothing to add.
  const db = env.DB;
  const second = {
    ...env,
    DB: { prepare: (sql) => db.prepare(sql), batch: (list) => db.batch(list) },
  };
  assert.equal((await grantOf("old==", second)).kind, "plans");
});

test("an application for a job is not a grant, and gets no row", async () => {
  const env = { ...makeEnv(), OPEN_OPTIONS: "idea,hourly" };
  const session = await sign(
    {
      uid: "u_1",
      name: "Ada",
      email: "ada@example.com",
      net: 2500000,
      gross: 2600000,
      exp: Math.floor(Date.now() / 1000) + 60,
    },
    env.SESSION_SECRET
  );
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ number: 3 }), { status: 201 });
  const sent = await worker.fetch(
    new Request(`${ORIGIN}/apply/submit`, {
      method: "POST",
      body: new URLSearchParams({ session, option: "hourly", pitch: "Hi." }),
    }),
    env
  );
  assert.equal(sent.status, 303);
  assert.equal(await grantOf("u_1", env), null);
});

test("a pitch is sent even when its row can't be written, or there is no database", async () => {
  const env = makeEnv();
  const noise = console.error;
  console.error = () => {};
  try {
    const broken = {
      ...env,
      DB: {
        batch: async () => {},
        prepare: () => {
          throw new Error("D1 is down");
        },
      },
    };
    assert.equal((await pitch(broken, { number: 12 })).status, 303);
  } finally {
    console.error = noise;
  }
  const without = { ...env };
  delete without.DB;
  assert.equal((await pitch(without, { number: 12 })).status, 303);
});

test("the work on a grant can be read off its row", () => {
  const grant = {
    kind: "usage",
    status: "applied",
    email: "ada@example.com",
    claude: "none",
    codex: "none",
    claude_extra_dollars: null,
    codex_extra_dollars: null,
    training: "none",
    key_dollars: 0,
  };
  const list = (values) => todo({ ...grant, ...values }, {});
  assert.deepEqual(list({}), [
    "decide on the pitch, then set status to accepted or declined",
  ]);
  assert.deepEqual(list({ status: "declined" }), []);
  assert.deepEqual(list({ status: "accepted" }), [
    "invite ada@example.com to the Claude team, then set claude to invited",
    "invite ada@example.com to the ChatGPT workspace, then set codex to invited",
    "invite ada@example.com to the training we host every two weeks, then set training to invited",
  ]);
  // Nobody can be invited without an address.
  assert.deepEqual(list({ status: "accepted", email: "" }), [
    "ask for an email address, then set email",
  ]);
  assert.deepEqual(
    list({
      status: "accepted",
      claude: "invited",
      codex: "active",
      training: "invited",
    }),
    [
      "check that they have joined the Claude team, then set claude to active",
      "set their ChatGPT workspace limit for usage past the seat, in dollars a month, then set codex_extra_dollars",
    ]
  );
  const running = {
    status: "accepted",
    claude: "active",
    codex: "active",
    claude_extra_dollars: 900,
    codex_extra_dollars: 0,
    training: "invited",
  };
  assert.deepEqual(list(running), []);
  // A grant that is over gives its seats back.
  assert.deepEqual(list({ ...running, status: "ended", codex: "invited" }), [
    "remove them from the Claude team, then set claude to none",
    "remove them from the ChatGPT workspace, then set codex to none",
    "take them off the training, then set training to none",
  ]);
});

test("a $200 grant has its key to open, and nothing past the seats", () => {
  const grant = {
    kind: "plans",
    status: "accepted",
    email: "ada@example.com",
    claude: "none",
    codex: "none",
    claude_extra_dollars: null,
    codex_extra_dollars: null,
    training: "invited",
    key_dollars: 0,
  };
  const list = (values, env = {}) => todo({ ...grant, ...values }, env);
  assert.deepEqual(list({}), [
    "set key_dollars to what their two seats leave of $200 a month, which opens their key for DeepSeek and Google models",
    "invite ada@example.com to the Claude team, then set claude to invited",
    "invite ada@example.com to the ChatGPT workspace, then set codex to invited",
  ]);
  assert.match(
    list({}, { PLANS_MONTHLY_DOLLARS: "300" })[0],
    /leave of \$300 a month/
  );
  const active = { key_dollars: 50, claude: "active", codex: "active" };
  assert.deepEqual(list(active), [
    "turn off usage past the seat for them in the Claude team, then set claude_extra_dollars to 0",
    "turn off usage past the seat for them in the ChatGPT workspace, then set codex_extra_dollars to 0",
  ]);
  // A limit that lets them spend past the seat is not what this grant is.
  assert.deepEqual(
    list({ ...active, claude_extra_dollars: 0, codex_extra_dollars: 40 }),
    [
      "turn off usage past the seat for them in the ChatGPT workspace, then set codex_extra_dollars to 0",
    ]
  );
  assert.deepEqual(
    list({ ...active, claude_extra_dollars: 0, codex_extra_dollars: 0 }),
    []
  );
});

test("the grants API is closed without its token", async () => {
  const env = makeEnv();
  assert.equal((await api(env, "", { token: "" })).status, 401);
  const wrong = await api(env, "", { token: "u".repeat(40) });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.response.headers.get("www-authenticate"), "Bearer");
  assert.equal(wrong.response.headers.get("cache-control"), "no-store");
  assert.equal(
    (await api(env, "/u_1", { method: "POST", body: {}, token: "" })).status,
    401
  );
  assert.equal(await grantOf("u_1", env), null);

  // Not set up: no token, a token too short to be a secret, or no database.
  for (const change of [
    { GRANTS_API_TOKEN: undefined },
    { GRANTS_API_TOKEN: "short" },
    { DB: undefined },
  ]) {
    const off = await api({ ...env, ...change }, "", {
      token: change.GRANTS_API_TOKEN || TOKEN,
    });
    assert.equal(off.status, 503);
    assert.match(off.data.error, /not set up/);
  }
});

test("through the API a grant is read, said yes to, and followed to the end", async () => {
  const env = makeEnv();
  assert.deepEqual((await api(env, "")).data, { grants: [] });
  await pitch(env, { uid: "u_1", number: 12 });
  await pitch(env, { uid: "u_2", number: 13, email: "grace@example.com" });

  const waiting = await api(env, "?status=applied");
  assert.equal(waiting.status, 200);
  assert.equal(waiting.data.grants.length, 2);
  const [first] = waiting.data.grants.filter((grant) => grant.uid === "u_1");
  assert.equal(
    first.pitch,
    "https://github.com/antiwork/artist-applications/issues/12"
  );
  assert.match(first.applied_at, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(first.todo, [
    "decide on the pitch, then set status to accepted or declined",
  ]);

  // Yes to one, no to the other.
  const yes = await api(env, "/u_1", {
    method: "POST",
    body: { status: "accepted", note: "Said yes on Monday." },
  });
  assert.equal(yes.status, 200);
  assert.equal(yes.data.grant.status, "accepted");
  assert.equal(yes.data.grant.note, "Said yes on Monday.");
  assert.equal(yes.data.grant.kind, "usage");
  assert.equal(yes.data.grant.monthly_dollars, 2000);
  assert.equal(yes.data.grant.todo.length, 3);
  await api(env, "/u_2", { method: "PATCH", body: { status: "declined" } });
  assert.deepEqual(
    (await api(env, "?todo=1")).data.grants.map((grant) => grant.uid),
    ["u_1"]
  );
  assert.deepEqual(
    (await api(env, "?status=declined")).data.grants.map((grant) => grant.uid),
    ["u_2"]
  );

  // The invites, the seats and the limits, as they are done.
  await api(env, "/u_1", {
    method: "POST",
    body: { claude: "invited", codex: "invited", training: "invited" },
  });
  const done = await api(env, "/u_1", {
    method: "POST",
    body: {
      claude: "active",
      codex: "active",
      claude_extra_dollars: 900,
      codex_extra_dollars: 850,
    },
  });
  assert.deepEqual(done.data.grant.todo, []);
  assert.equal(done.data.grant.claude_extra_dollars, 900);
  assert.deepEqual((await api(env, "?todo=1")).data.grants, []);

  // The history is every change, newest first, with who made it.
  const one = await api(env, "/u_1");
  assert.equal(one.status, 200);
  assert.deepEqual(
    one.data.history.map((event) => [event.by, event.changed, event.note]),
    [
      [
        "api",
        {
          claude: "active",
          codex: "active",
          claude_extra_dollars: 900,
          codex_extra_dollars: 850,
        },
        "",
      ],
      ["api", { claude: "invited", codex: "invited", training: "invited" }, ""],
      [
        "api",
        { status: "accepted", note: "Said yes on Monday." },
        "Said yes on Monday.",
      ],
      ["apply", one.data.history[3].changed, ""],
    ]
  );
  assert.equal(one.data.history[3].changed.issue, 12);
  assert.match(one.data.history[3].changed.applied_at, /^\d{4}-\d\d-\d\dT/);

  // Setting what is already so changes nothing; a note alone is kept.
  await api(env, "/u_1", { method: "POST", body: { claude: "active" } });
  assert.equal((await api(env, "/u_1")).data.history.length, 4);
  await api(env, "/u_1", {
    method: "POST",
    body: { note: "Checked: both seats in use." },
  });
  const noted = await api(env, "/u_1");
  assert.equal(noted.data.history.length, 5);
  assert.equal(noted.data.history[0].note, "Checked: both seats in use.");
  assert.equal(noted.data.grant.note, "Checked: both seats in use.");
});

test("through the API a grant is the $200 one, and goes from one kind to the other", async () => {
  const env = makeEnv();
  const post = (body) => api(env, "/u_1", { method: "POST", body });
  const made = await post({
    email: "ada@example.com",
    kind: "plans",
    status: "accepted",
  });
  assert.equal(made.data.grant.kind, "plans");
  assert.equal(made.data.grant.monthly_dollars, 200);
  assert.match(made.data.grant.todo[0], /^set key_dollars/);

  // $200 is all of it, so no key of it has more.
  const more = await post({ key_dollars: 201 });
  assert.equal(more.status, 400);
  assert.match(
    more.data.error,
    /"plans" is up to \$200 a month in all, so its key_dollars can't be more than 200/
  );
  assert.equal((await grantOf("u_1", env)).key_dollars, 0);
  const set = await post({
    key_dollars: 50,
    claude_extra_dollars: 0,
    codex_extra_dollars: 0,
  });
  assert.equal(set.data.grant.key_dollars, 50);

  // To the $2,000 one: what each seat may spend past it is to be set again.
  const up = await post({ kind: "usage" });
  assert.equal(up.data.grant.monthly_dollars, 2000);
  assert.equal(up.data.grant.claude_extra_dollars, null);
  assert.equal(up.data.grant.codex_extra_dollars, null);
  assert.equal(up.data.grant.key_dollars, 50);
  assert.deepEqual(up.data.history[0].changed, {
    kind: "usage",
    claude_extra_dollars: null,
    codex_extra_dollars: null,
  });
  // A key of more than the $200 grant allows is not carried into one, and a
  // limit that comes with the change is the one that counts.
  await post({ key_dollars: 900 });
  assert.equal((await post({ kind: "plans" })).status, 400);
  const down = await post({
    kind: "plans",
    key_dollars: 50,
    claude_extra_dollars: 0,
  });
  assert.equal(down.status, 200);
  assert.equal(down.data.grant.claude_extra_dollars, 0);
  assert.equal(down.data.grant.codex_extra_dollars, null);
  assert.equal(
    (await post({ kind: "both" })).data.error,
    "kind is one of: usage, plans."
  );
});

test("the API makes the row of someone who never used the form, by their Gumroad user ID", async () => {
  const env = makeEnv();
  // Gumroad's IDs end in "==", which an address carries encoded.
  const uid = "G_-mnBf9b1j9A7a4ub4nFQ==";
  const path = `/${encodeURIComponent(uid)}`;
  assert.equal((await api(env, path)).status, 404);
  const made = await api(env, path, {
    method: "POST",
    body: { name: " Grace ", email: "grace@example.com", status: "accepted" },
  });
  assert.equal(made.status, 200);
  assert.equal(made.data.grant.uid, uid);
  assert.equal(made.data.grant.name, "Grace");
  assert.equal(made.data.grant.pitch, null);
  assert.equal(made.data.grant.applied_at, null);
  assert.equal((await api(env, path)).data.grant.email, "grace@example.com");
  // A row starts where the form's would.
  const plain = await api(env, "/u_9", {
    method: "POST",
    body: { email: "lin@example.com" },
  });
  assert.equal(plain.data.grant.status, "applied");
  assert.equal(plain.data.history.length, 1);
  // Without an address nothing is made, so a mistyped ID is not a new row.
  const typo = await api(env, "/u_l", {
    method: "POST",
    body: { claude: "invited" },
  });
  assert.equal(typo.status, 404);
  assert.match(typo.data.error, /To make one, set its email/);
  assert.equal(await grantOf("u_l", env), null);
});

test("the API says what is wrong with what it is sent, and changes nothing", async () => {
  const env = makeEnv();
  await setGrant("u_1", { status: "accepted", email: "ada@example.com" }, env);
  const before = await grantOf("u_1", env);
  for (const [body, message] of [
    [{ status: "yes" }, /status is one of: applied, accepted, declined, ended/],
    [{ claude: "removed" }, /claude is one of: none, invited, active/],
    [{ training: true }, /training is one of: none, invited/],
    [{ claude_extra_dollars: 9.5 }, /whole dollars, or null for not set/],
    [{ codex_extra_dollars: -1 }, /whole dollars/],
    [{ key_dollars: null }, /key_dollars is whole dollars\./],
    [{ key_dollars: "10000" }, /key_dollars is whole dollars\./],
    [{ issue: 0 }, /issue is the number/],
    [{ email: "not an address" }, /email is an email address/],
    [{ note: "x".repeat(2001) }, /note is text of up to 2000 characters/],
    [{ name: 7 }, /name is text/],
    [
      { uid: "u_2" },
      /There is no field "uid"\. The fields are: status, kind, claude/,
    ],
    [{ status: "ended", net_cents: 1 }, /There is no field "net_cents"/],
    [[], /Send a JSON object/],
    ["accepted", /Send a JSON object/],
  ]) {
    const refused = await api(env, "/u_1", { method: "POST", body });
    assert.equal(refused.status, 400, JSON.stringify(body));
    assert.match(refused.data.error, message);
  }
  const garbled = await worker.fetch(
    new Request(`${ORIGIN}/api/grants/u_1`, {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}` },
      body: "{status:",
    }),
    env
  );
  assert.equal(garbled.status, 400);
  assert.deepEqual(await grantOf("u_1", env), before);

  // What can be unset can be: a limit back to null, an address to nothing.
  await setGrant("u_1", { claude_extra_dollars: 500 }, env);
  const unset = await api(env, "/u_1", {
    method: "POST",
    body: { claude_extra_dollars: null, email: "" },
  });
  assert.equal(unset.data.grant.claude_extra_dollars, null);
  assert.equal(unset.data.grant.email, "");

  assert.equal((await api(env, "?status=maybe")).status, 400);
  assert.equal((await api(env, "", { method: "POST", body: {} })).status, 405);
  assert.equal((await api(env, "/u_1", { method: "DELETE" })).status, 405);
  assert.equal((await api(env, "/u_1/history")).status, 404);
  assert.equal((await api(env, "/%E0%A4%A")).status, 404);
});

test("checked passes what the API may set, trimmed", () => {
  assert.deepEqual(
    checked({ status: "accepted", key_dollars: 0, name: " Ada ", issue: null }),
    { values: { status: "accepted", key_dollars: 0, name: "Ada", issue: null } }
  );
});

test("the grant page says where each part of the grant stands", async () => {
  const env = makeEnv();
  const page = async (who) => {
    const response = await signInAs(worker, env, "grant", who);
    return { status: response.status, html: await response.text() };
  };

  // No row, a pitch not decided on, and a no all read the same.
  assert.match((await page()).html, /Nothing yet\./);
  await setGrant("u_1", { name: "Ada L", email: "work@example.com" }, env);
  assert.match((await page()).html, /Nothing yet\./);
  await setGrant("u_1", { status: "declined" }, env);
  assert.match((await page()).html, /Nothing yet\./);

  // Yes: the invites are to come, to the address on the row.
  await setGrant("u_1", { status: "accepted" }, env);
  let { status, html } = await page();
  assert.equal(status, 200);
  assert.match(html, /You're in, Ada L\./);
  assert.match(html, /up to \$2,000 of AI a month/);
  assert.match(html, /We'll invite work@example\.com to our Claude team\./);
  assert.match(
    html,
    /We'll invite work@example\.com to our ChatGPT workspace, which Codex comes with\./
  );
  assert.match(html, /<strong>More when you run out\.<\/strong>/);
  assert.match(
    html,
    /Every two weeks we host a training on how to use these tools\. We'll email you the dates\./
  );
  assert.doesNotMatch(html, /aw_|API|BASE_URL|Your key|DeepSeek/);

  // Invited to one and in the other, and to the training.
  await setGrant(
    "u_1",
    { claude: "invited", codex: "active", training: "invited" },
    env
  );
  ({ html } = await page());
  assert.match(
    html,
    /We've invited work@example\.com to our Claude team\. Accept the invite, then sign in at <a href="https:\/\/claude\.ai">claude\.ai<\/a>\./
  );
  assert.match(
    html,
    /You're in our ChatGPT workspace, which Codex comes with\. Sign in at <a href="https:\/\/chatgpt\.com">chatgpt\.com<\/a> with work@example\.com\./
  );
  assert.match(html, /these tools\. The invite is in your inbox\./);
  assert.doesNotMatch(html, /the dates/);
  await setGrant("u_1", { claude: "active" }, env);
  ({ html } = await page());
  assert.match(html, /You're on our Claude team\. Sign in at/);

  // A state written by hand that the page has no words for is not an error.
  await env.DB.prepare("UPDATE grants SET codex = 'paused'").run();
  const odd = await page();
  assert.equal(odd.status, 200);
  assert.match(
    odd.html,
    /We'll invite work@example\.com to our ChatGPT workspace/
  );
  await setGrant("u_1", { codex: "active" }, env);

  // Another creator sees their own row, or nothing.
  assert.match((await page({ uid: "u_2" })).html, /Nothing yet\./);

  // Over.
  await setGrant("u_1", { status: "ended" }, env);
  ({ html } = await page());
  assert.match(html, /Your grant has ended\./);
  assert.doesNotMatch(html, /Claude/);
});

test("the page of a $200 grant says what it comes with, and has its key once there is one", async () => {
  const env = { ...makeEnv(), OPENROUTER_API_KEY: "real", LOGS: {} };
  const page = async (values = {}) =>
    (await signInAs(worker, { ...env, ...values }, "grant")).text();
  await setGrant(
    "u_1",
    { kind: "plans", status: "accepted", email: "ada@example.com" },
    env
  );
  let html = await page();
  assert.match(
    html,
    /up to \$200 of AI a month: a seat on Claude, a seat on ChatGPT, and a key for DeepSeek and Google models\./
  );
  assert.match(html, /We'll invite ada@example\.com to our Claude team\./);
  assert.match(html, /We'll invite ada@example\.com to our ChatGPT workspace/);
  assert.match(html, /It resets by itself\. Until then, use the other seat/);
  assert.match(html, /Every two weeks we host a training/);
  // Nothing past the seats is covered, and nothing says it is.
  assert.doesNotMatch(html, /2,000|It's covered|keep going/);
  assert.match(html, /They come with a key\. We're setting yours up/);
  assert.doesNotMatch(html, /aw_|BASE_URL/);

  await setGrant("u_1", { key_dollars: 50 }, env);
  html = await page();
  assert.match(html, /<strong>\$50 a month<\/strong>/);
  assert.match(
    html,
    /on your key, for DeepSeek and Google models\. \$0\.00 used this month\. It starts again on the 1st\./
  );
  const key = html.match(/<textarea id="key"[^>]*>(aw_[^<]+)<\/textarea>/)[1];
  assert.ok(
    html.includes(
      `OPENROUTER_BASE_URL=${ORIGIN}/openrouter/v1\nOPENROUTER_API_KEY=${key}`
    )
  );
  assert.match(html, /<td>deepseek\/deepseek-v4-pro<\/td>/);
  assert.match(html, /<td>google\/gemini-3\.8-flash<\/td>/);
  // Claude Code: it works on a model that can look at pictures, and each of
  // the three names it asks for has a model that this key opens.
  assert.ok(
    html.includes(
      [
        `export ANTHROPIC_BASE_URL=${ORIGIN}/openrouter`,
        `export ANTHROPIC_AUTH_TOKEN=${key}`,
        "export ANTHROPIC_MODEL=deepseek/deepseek-v4.1-flash",
        "export ANTHROPIC_DEFAULT_OPUS_MODEL=google/gemini-3.8-flash",
        "export ANTHROPIC_DEFAULT_SONNET_MODEL=deepseek/deepseek-v4-pro",
        "export ANTHROPIC_DEFAULT_HAIKU_MODEL=deepseek/deepseek-v4.1-flash",
        "claude</pre>",
      ].join("\n")
    )
  );
  assert.match(html, /We keep everything\./);

  // The providers this key does not open are not on the page, even when they
  // are open for the other grant.
  html = await page({ OPENAI_API_KEY: "real", ANTHROPIC_API_KEY: "real" });
  assert.doesNotMatch(html, /\/openai\/v1|ANTHROPIC_API_KEY|GPT models/);

  // No key of ours at OpenRouter yet.
  html = await page({ OPENROUTER_API_KEY: "" });
  assert.match(html, /Keys are not open yet\. Come back soon\./);
});

test("the grant page takes the amount from the app's setting, falls back to the Gumroad address, and needs the database", async () => {
  const env = makeEnv();
  await setGrant("u_1", { status: "accepted" }, env);
  const more = await signInAs(
    worker,
    { ...env, GRANT_MONTHLY_DOLLARS: "3500" },
    "grant"
  );
  const html = await more.text();
  assert.match(html, /up to \$3,500 a month in all/);
  // No name or address on the row yet: the ones Gumroad just gave.
  assert.match(html, /You're in, Ada\./);
  assert.match(html, /We'll invite ada@example\.com to our Claude team/);

  // The old /key link is the same page.
  const old = await signInAs(worker, env, "key");
  assert.match(await old.text(), /<strong>Claude\.<\/strong>/);

  const without = { ...env };
  delete without.DB;
  const down = await signInAs(worker, without, "grant");
  assert.equal(down.status, 503);
  assert.match(await down.text(), /We couldn&#39;t check just now/);
});

test("no page of the app falls back to a coding font", async () => {
  const env = makeEnv();
  await setGrant("u_1", { status: "accepted", key_dollars: 100 }, env);
  const html = await (
    await signInAs(
      worker,
      { ...env, ANTHROPIC_API_KEY: "real", LOGS: {} },
      "grant"
    )
  ).text();
  // The key's block is a <pre>, which a browser sets in monospace by itself.
  assert.match(html, /<pre /);
  assert.match(html, /pre, code \{ font-family:inherit; \}/);
  assert.doesNotMatch(html, /monospace|ui-monospace|Menlo|Courier/i);
});

test("the public count is the running grants out of the spots, with no names", async () => {
  const env = { ...makeEnv(), GRANT_SPOTS: "10" };
  const spots = async () =>
    (await worker.fetch(new Request(`${ORIGIN}/api/spots`), env)).json();
  assert.deepEqual(await spots(), { taken: 0, total: 10 });
  await setGrant("a==", { status: "accepted" }, env);
  await setGrant("b==", { status: "applied" }, env);
  // The $200 grants have no number to be counted against.
  await setGrant("c==", { status: "accepted", kind: "plans" }, env);
  assert.deepEqual(await spots(), { taken: 1, total: 10 });
});

// Signed in as a seller over the bar: the session cookie the callback gives.
async function sessionOf(env, path = "/apply") {
  const full = { ...env, GUMROAD_CLIENT_ID: "id", GUMROAD_CLIENT_SECRET: "s" };
  const started = await worker.fetch(new Request(`${ORIGIN}${path}`), full);
  const state = new URL(started.headers.get("location")).searchParams.get(
    "state"
  );
  globalThis.fetch = async (url) => {
    const href = String(url);
    const json = (data) => new Response(JSON.stringify(data));
    if (href.endsWith("/oauth/token")) return json({ access_token: "tok" });
    if (href.endsWith("/v2/user")) {
      return json({ user: { user_id: "u_9", name: "Ada", email: "a@b.co" } });
    }
    if (href.includes("/v2/sales/summary")) {
      return json({ net_cents: 5000000, gross_cents: 5000000 });
    }
    throw new Error(`unexpected fetch ${href}`);
  };
  const back = await worker.fetch(
    new Request(
      `${ORIGIN}/apply/callback?code=c&state=${encodeURIComponent(state)}`,
      { headers: { cookie: `apply_state=${state}` } }
    ),
    full
  );
  return back.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .find((pair) => pair.startsWith("apply_session="));
}

test("when the grants are all given, /apply says the spots are full and takes no pitch", async () => {
  const env = { ...makeEnv(), GRANT_SPOTS: "2" };
  await setGrant("a==", { status: "accepted" }, env);
  await setGrant("c==", { status: "applied" }, env);

  // One spot left: the way to Gumroad, and the form after it.
  const open = await worker.fetch(new Request(`${ORIGIN}/apply`), {
    ...env,
    GUMROAD_CLIENT_ID: "id",
  });
  assert.equal(open.status, 302);
  const cookie = await sessionOf(env);
  const form = await worker.fetch(
    new Request(`${ORIGIN}/apply`, { headers: { cookie } }),
    env
  );
  const session = (await form.text()).match(
    /name="session" value="([^"]+)"/
  )[1];

  // The last one is given while that form is open.
  await setGrant("b==", { status: "accepted" }, env);
  const filed = [];
  globalThis.fetch = async (url) => {
    filed.push(String(url));
    return new Response(JSON.stringify({ number: 7 }), { status: 201 });
  };

  // GET, signed in or not, with or without the option named: the page, and
  // nobody is sent to Gumroad.
  for (const [path, headers] of [
    ["/apply", {}],
    ["/apply/", {}],
    ["/apply?option=idea", {}],
    ["/apply?option=fulltime", {}],
    ["/start", {}],
    ["/apply", { cookie }],
  ]) {
    const response = await worker.fetch(
      new Request(`${ORIGIN}${path}`, { headers }),
      env
    );
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get("location"), null);
    const html = await response.text();
    assert.match(html, /<h1>Spots for 2027 are full\.<\/h1>/);
    assert.match(html, /All 2 grants for 2027 are taken/);
    assert.doesNotMatch(html, /<form|<textarea/);
  }
  const head = await worker.fetch(
    new Request(`${ORIGIN}/apply`, { method: "HEAD" }),
    env
  );
  assert.equal(head.status, 200);

  // POST of the form that was open: told the same, and nothing is filed or
  // written.
  const sent = await worker.fetch(
    new Request(`${ORIGIN}/apply/submit`, {
      method: "POST",
      body: new URLSearchParams({ session, option: "idea", pitch: "A game" }),
    }),
    env
  );
  assert.equal(sent.status, 409);
  assert.match(await sent.text(), /Spots for 2027 are full\./);
  assert.deepEqual(filed, []);
  assert.equal(await grantOf("u_9", env), null);

  // A creator with a grant still reaches it, and the count says full.
  const grant = await worker.fetch(new Request(`${ORIGIN}/grant`), {
    ...env,
    GUMROAD_CLIENT_ID: "id",
  });
  assert.equal(grant.status, 302);
  assert.deepEqual(
    await (await worker.fetch(new Request(`${ORIGIN}/api/spots`), env)).json(),
    { taken: 2, total: 2 }
  );

  // A grant that ends frees its spot.
  await setGrant("b==", { status: "ended" }, env);
  const again = await worker.fetch(
    new Request(`${ORIGIN}/apply/submit`, {
      method: "POST",
      body: new URLSearchParams({ session, option: "idea", pitch: "A game" }),
    }),
    env
  );
  assert.equal(again.status, 303);
  assert.equal(filed.length, 1);
  assert.equal((await grantOf("u_9", env)).status, "applied");
});

test("when the $2,000 spots are gone the $200 grant is still open, and nobody loses what they wrote", async () => {
  const env = {
    ...makeEnv(),
    GRANT_SPOTS: "1",
    OPEN_OPTIONS: "idea,plans",
    GUMROAD_CLIENT_ID: "id",
  };
  const cookie = await sessionOf(env);
  const formAt = async (path) => {
    const response = await worker.fetch(
      new Request(`${ORIGIN}${path}`, { headers: { cookie } }),
      env
    );
    return { status: response.status, html: await response.text() };
  };
  const both = await formAt("/apply");
  assert.match(both.html, /value="idea"/);
  assert.match(both.html, /value="plans"/);
  const session = both.html.match(/name="session" value="([^"]+)"/)[1];

  // The one spot goes while that form is open.
  await setGrant("a==", { status: "accepted" }, env);
  const filed = [];
  globalThis.fetch = async (url, init) => {
    filed.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ number: 7 }), { status: 201 });
  };
  const send = (fields) =>
    worker.fetch(
      new Request(`${ORIGIN}/apply/submit`, {
        method: "POST",
        body: new URLSearchParams({ session, ...fields }),
      }),
      env
    );
  const late = await send({
    option: "idea",
    pitch: "A film about <b>bees</b>.",
    link: "https://bees.example",
  });
  assert.equal(late.status, 409);
  const back = await late.text();
  assert.match(back, /<h1>Not sent yet\.<\/h1>/);
  assert.match(
    back,
    /<textarea id="pitch"[^>]*>A film about &lt;b&gt;bees&lt;\/b&gt;\.<\/textarea>/
  );
  assert.match(back, /id="link"[^>]*value="https:\/\/bees\.example"/);
  assert.match(back, /value="plans" checked/);
  assert.doesNotMatch(back, /value="idea"/);
  assert.deepEqual(filed, []);
  assert.equal(await grantOf("u_9", env), null);

  // Whoever comes now gets the form, not a closed door, whichever they ask
  // for; signed out, they are sent to sign in.
  for (const path of ["/apply", "/apply?option=idea", "/apply?option=plans"]) {
    const { status, html } = await formAt(path);
    assert.equal(status, 200, path);
    assert.match(
      html,
      /All 1 spots at up to \$2,000 a month are taken for 2027\. The other grant is still open\./
    );
    assert.match(html, /value="plans" checked/);
    assert.doesNotMatch(html, /value="idea"|Spots for 2027 are full/);
    const out = await worker.fetch(new Request(`${ORIGIN}${path}`), env);
    assert.equal(out.status, 302, path);
  }

  // Sent for the $200 grant, it is filed.
  const sent = await send({ option: "plans", pitch: "A film about bees." });
  assert.equal(sent.status, 303);
  assert.equal(filed.length, 1);
  assert.match(filed[0].title, /Up to \$200 a month/);
  assert.equal((await grantOf("u_9", env)).kind, "plans");

  // $200 grants take no spot, however many there are.
  await setGrant("a==", { status: "ended" }, env);
  for (const uid of ["b==", "c==", "d=="]) {
    await setGrant(uid, { status: "accepted", kind: "plans" }, env);
  }
  assert.match((await formAt("/apply")).html, /value="idea"/);
});

test("full grants close only the grant: an open job still takes applications", async () => {
  const env = {
    ...makeEnv(),
    GRANT_SPOTS: "1",
    OPEN_OPTIONS: "idea,hourly",
    GUMROAD_CLIENT_ID: "id",
  };
  await setGrant("a==", { status: "accepted" }, env);
  const idea = await worker.fetch(new Request(`${ORIGIN}/apply`), env);
  assert.match(await idea.text(), /Spots for 2027 are full\./);
  const job = await worker.fetch(
    new Request(`${ORIGIN}/apply?option=hourly`),
    env
  );
  assert.equal(job.status, 302);
  const cookie = await sessionOf(env, "/apply?option=hourly");
  const form = await (
    await worker.fetch(
      new Request(`${ORIGIN}/apply?option=hourly`, { headers: { cookie } }),
      env
    )
  ).text();
  assert.match(form, /<input type="hidden" name="option" value="hourly">/);
  assert.doesNotMatch(form, /I have my own idea/);
});

test("the form is not closed by a count that can't be made", async () => {
  // No number of spots, and a database that fails.
  const none = makeEnv();
  await setGrant("a==", { status: "accepted" }, none);
  const broken = {
    ...makeEnv(),
    GRANT_SPOTS: "1",
    DB: {
      batch: async () => {
        throw new Error("down");
      },
    },
  };
  const realError = console.error;
  console.error = () => {};
  try {
    for (const env of [none, broken]) {
      const response = await worker.fetch(new Request(`${ORIGIN}/apply`), {
        ...env,
        GUMROAD_CLIENT_ID: "id",
      });
      assert.equal(response.status, 302);
    }
  } finally {
    console.error = realError;
  }
});
