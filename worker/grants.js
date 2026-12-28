// Who has a grant and where each part of it stands: one row for each creator,
// by Gumroad user ID. The apply form writes the row. After that it is run
// from outside, through /api/grants: whoever runs the grants (Gumclaw) reads
// what is waiting, does it in Claude and ChatGPT, and writes back what it
// did. The seats and their limits live in those two workspaces; this is the
// record of them, and what the creator's own page (/grant) reads.
import { store } from "./store.js";

// The fields with a fixed set of values. The first of each is where a row
// starts.
export const STATES = {
  status: ["applied", "accepted", "declined", "ended"],
  // Both kinds are a seat on the Claude team and one on the ChatGPT workspace.
  // "usage" is the grant that the site offers, up to GRANT_MONTHLY_DOLLARS a
  // month: the seats, and what they use past them. "plans" is not offered, and
  // no application makes one; it is set through the API. It is up to
  // PLANS_MONTHLY_DOLLARS a month: the seats and nothing past them, and a key
  // for DeepSeek and Google models.
  kind: ["usage", "plans"],
  claude: ["none", "invited", "active"],
  codex: ["none", "invited", "active"],
  // The training we host every two weeks.
  training: ["none", "invited"],
};
// Whole dollars. The two extras are the limit a month on usage past the seat,
// as set for this member in each workspace (null until it is set). key_dollars
// is the limit of their API key, and 0 is no key: on a "plans" grant it is for
// each month, on a "usage" grant it is given once.
const DOLLARS = ["claude_extra_dollars", "codex_extra_dollars", "key_dollars"];
const TEXT = { name: 200, email: 320, note: 2000 };
const MAX_DOLLARS = 10_000_000;
const API_FIELDS = [
  ...Object.keys(STATES),
  ...DOLLARS,
  "issue",
  "name",
  "email",
  "note",
];
const COLUMNS = [...API_FIELDS, "profile", "option", "net_cents", "applied_at"];

const SEATS = [
  ["claude", "Claude team"],
  ["codex", "ChatGPT workspace"],
];

// What a grant of each kind comes to in a month, in dollars.
export function monthlyDollars(kind, env) {
  return kind === "plans"
    ? Number(env.PLANS_MONTHLY_DOLLARS) || 200
    : Number(env.GRANT_MONTHLY_DOLLARS) || 2000;
}

// What is left to do for a grant, in the order to do it. The API gives it
// with each row, so the work can be read from the rows.
export function todo(grant, env) {
  const list = [];
  if (grant.status === "applied") {
    list.push("decide on the pitch, then set status to accepted or declined");
  }
  if (grant.status === "accepted") {
    const plans = grant.kind === "plans";
    if (!grant.email) list.push("ask for an email address, then set email");
    if (plans && !grant.key_dollars) {
      list.push(
        `set key_dollars to what their two seats leave of $${monthlyDollars("plans", env)} a month, which opens their key for DeepSeek and Google models`
      );
    }
    for (const [seat, place] of SEATS) {
      const extra = `${seat}_extra_dollars`;
      if (grant[seat] === "none") {
        if (grant.email) {
          list.push(
            `invite ${grant.email} to the ${place}, then set ${seat} to invited`
          );
        }
      } else if (grant[seat] === "invited") {
        list.push(
          `check that they have joined the ${place}, then set ${seat} to active`
        );
      } else if (plans && grant[extra] !== 0) {
        list.push(
          `turn off usage past the seat for them in the ${place}, then set ${extra} to 0`
        );
      } else if (grant[extra] === null) {
        list.push(
          `set their ${place} limit for usage past the seat, in dollars a month, then set ${extra}`
        );
      }
    }
    if (grant.email && grant.training === "none") {
      list.push(
        `invite ${grant.email} to the training we host every two weeks, then set training to invited`
      );
    }
  }
  if (grant.status === "declined" || grant.status === "ended") {
    for (const [seat, place] of SEATS) {
      if (grant[seat] !== "none") {
        list.push(`remove them from the ${place}, then set ${seat} to none`);
      }
    }
    if (grant.training !== "none") {
      list.push("take them off the training, then set training to none");
    }
  }
  return list;
}

// The limit of a creator's API key, in dollars: their grant's, while it runs.
export function keyDollars(grant) {
  return grant && grant.status === "accepted"
    ? Number(grant.key_dollars) || 0
    : 0;
}

export async function grantOf(uid, env) {
  const db = await store(env);
  return db.prepare("SELECT * FROM grants WHERE uid = ?").bind(uid).first();
}

// Sets fields of a creator's grant, making the row if there is none, and
// keeps what changed in grant_events. A note is kept with the change, and a
// note alone is a line in the history too.
export async function setGrant(
  uid,
  values,
  env,
  { actor = "api", now = Date.now() } = {}
) {
  const db = await store(env);
  const before = await grantOf(uid, env);
  if (!before) {
    await db
      .prepare("INSERT OR IGNORE INTO grants (uid, updated_at) VALUES (?, ?)")
      .bind(uid, now)
      .run();
  }
  const was = before || (await grantOf(uid, env));
  const changed = {};
  for (const column of COLUMNS) {
    if (Object.hasOwn(values, column) && values[column] !== was[column]) {
      changed[column] = values[column];
    }
  }
  const sets = Object.keys(changed);
  if (before && sets.length === 0 && !values.note) return was;
  await db.batch([
    db
      .prepare(
        `UPDATE grants SET ${[...sets, "updated_at"].map((column) => `${column} = ?`).join(", ")} WHERE uid = ?`
      )
      .bind(...sets.map((column) => changed[column]), now, uid),
    db
      .prepare(
        "INSERT INTO grant_events (uid, at, actor, changed, note) VALUES (?, ?, ?, ?, ?)"
      )
      .bind(uid, now, actor, JSON.stringify(changed), values.note || ""),
  ]);
  return grantOf(uid, env);
}

// The two kinds differ in what the seats may spend, so a grant that goes from
// one to the other needs both limits set again.
function moved(values, was) {
  if (!was || !values.kind || values.kind === was.kind) return values;
  const extras = SEATS.map(([seat]) => [`${seat}_extra_dollars`, null]);
  return { ...Object.fromEntries(extras), ...values };
}

// The apply form's part: the row of someone who has just sent a pitch, for a
// grant of the kind that the form offers. A creator whose grant is running keeps it as
// it is, with the address their invites went to; anyone else is "applied"
// again.
export async function applied(
  session,
  { option, kind },
  issue,
  env,
  now = Date.now()
) {
  if (!(await store(env))) return null;
  const before = await grantOf(session.uid, env);
  const pitch = { option, issue, net_cents: session.net, applied_at: now };
  const values =
    before && before.status === "accepted"
      ? pitch
      : {
          ...pitch,
          kind,
          status: "applied",
          name: session.name || "",
          email: session.email || "",
          profile: session.url || "",
        };
  return setGrant(session.uid, moved(values, before), env, {
    actor: "apply",
    now,
  });
}

// What the API may set, checked: the values, or what is wrong with them.
export function checked(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Send a JSON object of the fields to set." };
  }
  const values = {};
  for (const [field, value] of Object.entries(body)) {
    if (Object.hasOwn(STATES, field)) {
      if (!STATES[field].includes(value)) {
        return { error: `${field} is one of: ${STATES[field].join(", ")}.` };
      }
      values[field] = value;
    } else if (DOLLARS.includes(field)) {
      const unset = value === null && field !== "key_dollars";
      if (
        !unset &&
        !(Number.isInteger(value) && value >= 0 && value <= MAX_DOLLARS)
      ) {
        return {
          error: `${field} is whole dollars${field === "key_dollars" ? "" : ", or null for not set"}.`,
        };
      }
      values[field] = value;
    } else if (field === "issue") {
      if (value !== null && !(Number.isInteger(value) && value > 0)) {
        return { error: "issue is the number of the pitch's issue, or null." };
      }
      values[field] = value;
    } else if (Object.hasOwn(TEXT, field)) {
      if (typeof value !== "string" || value.length > TEXT[field]) {
        return {
          error: `${field} is text of up to ${TEXT[field]} characters.`,
        };
      }
      values[field] = value.trim();
    } else {
      return {
        error: `There is no field "${field}". The fields are: ${API_FIELDS.join(", ")}.`,
      };
    }
  }
  if (values.email && !/^[^@\s]+@[^@\s]+$/.test(values.email)) {
    return { error: "email is an email address." };
  }
  return { values };
}

const MIN_TOKEN = 24;
const MAX_BODY = 10_000;
const MAX_UID = 200;

const iso = (at) => (at ? new Date(at).toISOString() : null);

function shown(grant, env) {
  return {
    ...grant,
    applied_at: iso(grant.applied_at),
    updated_at: iso(grant.updated_at),
    pitch: grant.issue
      ? `https://github.com/${env.GITHUB_REPO}/issues/${grant.issue}`
      : null,
    monthly_dollars: monthlyDollars(grant.kind, env),
    todo: todo(grant, env),
  };
}

function json(data, status = 200, headers = {}) {
  return new Response(`${JSON.stringify(data, null, 2)}\n`, {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

async function digest(text) {
  return new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  );
}

// Compares the digests, so that the time it takes says nothing of the token.
async function same(a, b) {
  const [left, right] = await Promise.all([digest(a), digest(b)]);
  let differ = 0;
  for (let i = 0; i < left.length; i += 1) differ |= left[i] ^ right[i];
  return differ === 0;
}

// GRANT_SPOTS is how many grants of kind "usage" there are for the year. The
// grants of kind "plans" have no such number and are not counted.
const TAKEN =
  "SELECT COUNT(*) AS n FROM grants WHERE status = 'accepted' AND kind = 'usage'";

// Whether every spot of the year is taken. The apply flow closes that grant on
// this (index.js). Without a database or a number of spots there is nothing to
// count against, and a count that fails does not close the form: a pitch too
// many is still only a pitch, which a person decides on.
export async function full(env) {
  const total = Number(env.GRANT_SPOTS);
  if (!Number.isInteger(total) || total < 1) return false;
  try {
    const db = await store(env);
    if (!db) return false;
    const row = await db.prepare(TAKEN).first();
    return Number(row.n) >= total;
  } catch (error) {
    console.error("spots count failed", error);
    return false;
  }
}

// The one public count, for the home page: how many spots are taken. No names,
// no token.
export async function spots(env) {
  const db = await store(env);
  if (!db) return json({ error: "No count." }, 503);
  const row = await db.prepare(TAKEN).first();
  return json({ taken: Number(row.n), total: Number(env.GRANT_SPOTS) });
}

// What a write through the API makes of a grant, checked against the row it is
// for (null when there is none yet).
function settled(values, was, env) {
  const kind = values.kind || (was && was.kind) || STATES.kind[0];
  const key = values.key_dollars ?? (was ? was.key_dollars : 0);
  const most = monthlyDollars("plans", env);
  if (kind === "plans" && key > most) {
    return {
      error: `A grant of kind "plans" is up to $${most} a month in all, so its key_dollars can't be more than ${most}.`,
    };
  }
  return { values: moved(values, was) };
}

// /api/grants, for whoever holds GRANTS_API_TOKEN:
//
//   GET  /api/grants          every grant; ?status=accepted, ?todo=1 (only those with something to do)
//   GET  /api/grants/<uid>    one grant and its history
//   POST /api/grants/<uid>    set fields (a JSON object). With an email it
//                             makes the row of someone who never used the form.
export async function grantsApi(request, env, pathname) {
  const token = String(env.GRANTS_API_TOKEN || "");
  const db = await store(env);
  if (token.length < MIN_TOKEN || !db) {
    return json({ error: "The grants API is not set up yet." }, 503);
  }
  const given = (request.headers.get("authorization") || "").replace(
    /^Bearer\s+/i,
    ""
  );
  if (!(await same(token, given))) {
    return json(
      { error: "Send the grants token as Authorization: Bearer <token>." },
      401,
      {
        "www-authenticate": "Bearer",
      }
    );
  }
  const url = new URL(request.url);
  const rest = pathname.slice("/api/grants".length);
  const read = request.method === "GET";
  const write = request.method === "POST" || request.method === "PATCH";

  if (rest === "") {
    if (!read)
      return json({ error: "GET lists the grants." }, 405, { allow: "GET" });
    const status = url.searchParams.get("status");
    if (status !== null && !STATES.status.includes(status)) {
      return json(
        { error: `status is one of: ${STATES.status.join(", ")}.` },
        400
      );
    }
    const rows = (
      await (
        status
          ? db
              .prepare(
                "SELECT * FROM grants WHERE status = ? ORDER BY updated_at DESC"
              )
              .bind(status)
          : db.prepare("SELECT * FROM grants ORDER BY updated_at DESC")
      ).all()
    ).results.map((grant) => shown(grant, env));
    const waiting = url.searchParams.get("todo") === "1";
    return json({
      grants: waiting ? rows.filter((grant) => grant.todo.length) : rows,
    });
  }

  let uid = "";
  try {
    uid = decodeURIComponent(rest.slice(1));
  } catch {
    // Not an address of a grant; answered below.
  }
  if (!uid || uid.includes("/") || uid.length > MAX_UID) {
    return json({ error: "There is nothing at this address." }, 404);
  }
  if (!read && !write) {
    return json({ error: "GET reads a grant and POST sets its fields." }, 405, {
      allow: "GET, POST, PATCH",
    });
  }
  if (write) {
    const text = await request.text();
    let body;
    try {
      body = text.length <= MAX_BODY ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    const asked = checked(body);
    if (asked.error) return json({ error: asked.error }, 400);
    const was = await grantOf(uid, env);
    const { values, error } = settled(asked.values, was, env);
    if (error) return json({ error }, 400);
    // A mistyped ID must not become a row: a new one needs its address.
    if (values.email || was) await setGrant(uid, values, env);
  }
  const grant = await grantOf(uid, env);
  if (!grant) {
    return json(
      {
        error:
          "There is no grant for this Gumroad user ID. To make one, set its email.",
      },
      404
    );
  }
  const history = (
    await db
      .prepare(
        "SELECT at, actor, changed, note FROM grant_events WHERE uid = ? ORDER BY id DESC LIMIT 100"
      )
      .bind(uid)
      .all()
  ).results.map((event) => {
    const changed = JSON.parse(event.changed);
    if (changed.applied_at) changed.applied_at = iso(changed.applied_at);
    return { at: iso(event.at), by: event.actor, changed, note: event.note };
  });
  return json({ grant: shown(grant, env), history });
}
