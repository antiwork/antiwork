// The key gateway: an accepted artist's key reaches the model providers through
// this Worker, on Antiwork's accounts. Each call is checked against the key's
// limit, priced from the tokens the provider reports, and stored whole (the
// request and the reply) so we can see what people build.
//
//   /anthropic/v1/messages                 x-api-key or Authorization: Bearer
//   /openai/v1/chat/completions, /v1/responses
//   /google/v1beta/models/<model>:generateContent   x-goog-api-key or ?key=
//   /deepseek/chat/completions
//
// Needs the bindings DB (D1, the tables of SCHEMA below) and LOGS (R2), and one secret for
// each provider. Without them the gateway answers 503 and the rest of the
// Worker is unchanged.
import PRICES from "./prices.js";

const MICRO = 1_000_000;
const MAX_LOGGED = 8 * 1024 * 1024;

export const PROVIDERS = {
  anthropic: {
    origin: "https://api.anthropic.com",
    secret: "ANTHROPIC_API_KEY",
    send: (headers, secret) => headers.set("x-api-key", secret),
    open: [/^\/v1\/messages(\/count_tokens)?$/],
    read: [/^\/v1\/models(\/[\w.:-]+)?$/],
  },
  openai: {
    origin: "https://api.openai.com",
    secret: "OPENAI_API_KEY",
    send: (headers, secret) => headers.set("authorization", `Bearer ${secret}`),
    open: [/^\/v1\/chat\/completions$/, /^\/v1\/responses$/],
    read: [/^\/v1\/models(\/[\w.:-]+)?$/],
  },
  google: {
    origin: "https://generativelanguage.googleapis.com",
    secret: "GOOGLE_API_KEY",
    send: (headers, secret) => headers.set("x-goog-api-key", secret),
    open: [
      /^\/v1(beta)?\/models\/[\w.-]+:(generateContent|streamGenerateContent|countTokens)$/,
    ],
    read: [/^\/v1(beta)?\/models(\/[\w.-]+)?$/],
  },
  deepseek: {
    origin: "https://api.deepseek.com",
    secret: "DEEPSEEK_API_KEY",
    send: (headers, secret) => headers.set("authorization", `Bearer ${secret}`),
    open: [/^(\/v1|\/beta)?\/chat\/completions$/],
    read: [/^(\/v1)?\/models$/],
  },
};

const encoder = new TextEncoder();

function base64url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

// A key is made from the artist's Gumroad user ID and a version, so the page
// that shows it needs no stored copy: the store keeps only its hash.
export async function keyFor(uid, version, secret) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(`key:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${uid}.${version}`)
  );
  return `aw_${base64url(mac)}`;
}

const SCHEMA = [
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

// The limit of an application's key in dollars, from the labels of its issue.
// A grant is accounts (see keys.js); a key is for the few who build with the
// API, so it takes two labels: "accepted" and "key".
export function limitFor(labels) {
  const names = labels.map((label) => (label.name || label).toLowerCase());
  if (!names.includes("accepted") || !names.includes("key")) return 0;
  if (names.includes("stage-1m")) return 1_000_000;
  return 10_000;
}

// The accepted application of this Gumroad user, or null: the issue that the
// apply form filed for them, once it has the label "accepted".
export async function acceptedIssue(uid, env) {
  for (let page = 1; page <= 5; page += 1) {
    const response = await fetch(
      `https://api.github.com/repos/${env.GITHUB_REPO}/issues?labels=accepted&state=all&per_page=100&page=${page}`,
      {
        headers: {
          authorization: `Bearer ${env.GITHUB_TOKEN}`,
          accept: "application/vnd.github+json",
          "user-agent": "antiwork-apply",
        },
      }
    );
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const issues = await response.json();
    // The line that the apply form wrote, at the start of a line: the pitch is
    // quoted under it, so words in a pitch cannot stand in for it.
    const line = `**Gumroad user ID:** \`${uid}\``;
    const mine = issues.find(
      (issue) =>
        !issue.pull_request &&
        String(issue.body || "")
          .split("\n")
          .some((row) => row.trim() === line)
    );
    if (mine) {
      // The address the apply form wrote down, which is where we invite them.
      const email = String(mine.body).match(/^\*\*Email:\*\* `([^`\n]+)`\s*$/m);
      return {
        number: mine.number,
        limit: limitFor(mine.labels || []),
        email: email ? email[1] : "",
      };
    }
    if (issues.length < 100) return null;
  }
  return null;
}

// Makes the key of an accepted artist, or brings its limit up to date. Returns
// the row and the key itself.
export async function issueKey(profile, accepted, env, now = Date.now()) {
  const db = await store(env);
  const limit = accepted.limit * MICRO;
  let row = await db
    .prepare("SELECT * FROM keys WHERE uid = ?")
    .bind(profile.uid)
    .first();
  if (!row) {
    const key = await keyFor(profile.uid, 1, env.SESSION_SECRET);
    await db
      .prepare(
        "INSERT INTO keys (uid, name, email, issue, key_hash, version, limit_micro, created_at, checked_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)"
      )
      .bind(
        profile.uid,
        profile.name || "",
        profile.email || "",
        accepted.number,
        await sha256(key),
        limit,
        now,
        now
      )
      .run();
  } else {
    await db
      .prepare(
        "UPDATE keys SET limit_micro = ?, issue = ?, revoked_at = NULL, checked_at = ? WHERE uid = ?"
      )
      .bind(limit, accepted.number, now, profile.uid)
      .run();
  }
  row = await db
    .prepare("SELECT * FROM keys WHERE uid = ?")
    .bind(profile.uid)
    .first();
  return {
    row,
    key: await keyFor(profile.uid, row.version, env.SESSION_SECRET),
  };
}

// An application that lost its "accepted" label: the key stops working.
export async function revokeKey(uid, env, now = Date.now()) {
  const db = await store(env);
  await db
    .prepare(
      "UPDATE keys SET revoked_at = ? WHERE uid = ? AND revoked_at IS NULL"
    )
    .bind(now, uid)
    .run();
}

// The gateway looks at the labels of a key's application again when its last
// look is older than this, so a label that is taken off stops the key (and a
// new stage raises its limit) within minutes, with no visit of the artist.
const CHECK_EVERY = 5 * 60 * 1000;
const CHECK_MUST = 60 * 60 * 1000;

// The row of a key, brought up to date from its issue when the last look is
// old. When GitHub does not answer, the last look holds for an hour; after
// that the key waits (null) until GitHub answers again.
export async function fresh(row, env, db, now = Date.now()) {
  if (now - row.checked_at < CHECK_EVERY) return row;
  let labels;
  try {
    const response = await fetch(
      `https://api.github.com/repos/${env.GITHUB_REPO}/issues/${Number(row.issue)}`,
      {
        headers: {
          authorization: `Bearer ${env.GITHUB_TOKEN}`,
          accept: "application/vnd.github+json",
          "user-agent": "antiwork-apply",
        },
      }
    );
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    labels = (await response.json()).labels || [];
  } catch (error) {
    console.error("key check failed", row.uid, error);
    return now - row.checked_at < CHECK_MUST ? row : null;
  }
  const limit = limitFor(labels) * MICRO;
  const revoked = limit ? null : (row.revoked_at ?? now);
  const next = {
    ...row,
    limit_micro: limit || row.limit_micro,
    revoked_at: revoked,
    checked_at: now,
  };
  await db
    .prepare(
      "UPDATE keys SET limit_micro = ?, revoked_at = ?, checked_at = ? WHERE uid = ?"
    )
    .bind(next.limit_micro, next.revoked_at, now, row.uid)
    .run();
  return next;
}

function refuse(status, message, type = "invalid_request_error") {
  return new Response(JSON.stringify({ error: { type, message } }), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

function presented(request, url) {
  const bearer = (request.headers.get("authorization") || "").replace(
    /^Bearer\s+/i,
    ""
  );
  return (
    request.headers.get("x-api-key") ||
    request.headers.get("x-goog-api-key") ||
    bearer ||
    url.searchParams.get("key") ||
    ""
  ).trim();
}

// The tokens of one reply, in one shape for the four providers: `input` is the
// input that was not read from a cache.
export function usageOf(provider, text, stream) {
  const reader = usageReader(provider);
  if (stream) {
    for (const line of text.split("\n")) reader.line(line);
  }
  if (!reader.usage()) reader.parse(text);
  if (!reader.usage()) reader.tail(text);
  return reader.usage();
}

// Reads the tokens out of a reply piece by piece, so a reply of any length is
// counted: `line` takes one line of a stream, `parse` a whole JSON reply, and
// `tail` finds the count in the end of a reply that could not be read whole.
export function usageReader(provider) {
  const usage = {
    input: 0,
    output: 0,
    cache_read: 0,
    cache_write: 0,
    cache_write_1h: 0,
    audio: 0,
  };
  let found = false;
  const take = (data) => {
    if (!data || typeof data !== "object") return;
    if (provider === "anthropic") {
      const u = data.usage || (data.message && data.message.usage);
      if (!u) return;
      found = true;
      if (u.input_tokens != null) usage.input = u.input_tokens;
      if (u.output_tokens != null) usage.output = u.output_tokens;
      if (u.cache_read_input_tokens != null)
        usage.cache_read = u.cache_read_input_tokens;
      if (u.cache_creation_input_tokens != null)
        usage.cache_write = u.cache_creation_input_tokens;
      // The part of the cache writes that is kept for an hour costs more.
      if (
        u.cache_creation &&
        u.cache_creation.ephemeral_1h_input_tokens != null
      )
        usage.cache_write_1h = u.cache_creation.ephemeral_1h_input_tokens;
    } else if (provider === "google") {
      const u = data.usageMetadata;
      if (!u) return;
      found = true;
      const cached = u.cachedContentTokenCount || 0;
      // Audio in the prompt costs more than text on some models; the part of
      // it that was not read from the cache is counted on its own.
      const audio = (details) =>
        (Array.isArray(details) ? details : [])
          .filter((d) => d && d.modality === "AUDIO")
          .reduce((sum, d) => sum + (d.tokenCount || 0), 0);
      const prompt = u.promptTokenCount || 0;
      usage.cache_read = cached;
      usage.audio = Math.min(
        Math.max(0, audio(u.promptTokensDetails) - audio(u.cacheTokensDetails)),
        Math.max(0, prompt - cached)
      );
      usage.input = Math.max(0, prompt - cached - usage.audio);
      usage.output =
        (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0);
    } else {
      const u = data.usage || (data.response && data.response.usage);
      if (!u) return;
      found = true;
      const prompt = u.prompt_tokens ?? u.input_tokens ?? 0;
      const cached =
        u.prompt_cache_hit_tokens ??
        (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) ??
        (u.input_tokens_details && u.input_tokens_details.cached_tokens) ??
        0;
      // OpenAI counts the cache reads and the cache writes inside the input,
      // and gives the writes in the details of the input.
      const written =
        u.cache_write_tokens ??
        (u.input_tokens_details && u.input_tokens_details.cache_write_tokens) ??
        (u.prompt_tokens_details &&
          u.prompt_tokens_details.cache_write_tokens) ??
        0;
      usage.cache_read = cached;
      usage.cache_write = written;
      usage.input = Math.max(0, prompt - cached - written);
      usage.output = u.completion_tokens ?? u.output_tokens ?? 0;
    }
  };
  const parse = (raw) => {
    try {
      const data = JSON.parse(raw);
      if (Array.isArray(data)) data.forEach(take);
      else take(data);
    } catch {
      // Not JSON: a keep-alive line or "[DONE]".
    }
  };
  // The last `"usage": {...}` or `"usageMetadata": {...}` of the text.
  const tail = (text) => {
    const name = provider === "google" ? "usageMetadata" : "usage";
    const at = text.lastIndexOf(`"${name}"`);
    const open = at < 0 ? -1 : text.indexOf("{", at);
    if (open < 0) return;
    let depth = 0;
    for (let i = open; i < text.length; i += 1) {
      if (text[i] === "{") depth += 1;
      else if (text[i] === "}" && --depth === 0) {
        parse(`{"${name}":${text.slice(open, i + 1)}}`);
        return;
      }
    }
  };
  return {
    line: (line) => {
      if (line.startsWith("data:")) parse(line.slice(5).trim());
    },
    parse,
    tail,
    usage: () => (found ? usage : null),
  };
}

// The price of a model: the longest listed name that its name starts with. A
// model that is not listed costs what the dearest listed one of its provider
// costs, so an unknown model is never free.
export function priceOf(provider, model) {
  const list = PRICES[provider] || [];
  const name = String(model || "").toLowerCase();
  let best = null;
  for (const price of list) {
    if (
      name.startsWith(price.model) &&
      (!best || price.model.length > best.model.length)
    ) {
      best = price;
    }
  }
  if (best) return { ...best, listed: true };
  const top = (field) => Math.max(0, ...list.map((price) => price[field] || 0));
  return {
    model: name,
    input: top("input"),
    output: top("output"),
    cache_read: top("input"),
    cache_write: top("cache_write") || top("input"),
    listed: false,
  };
}

// Dollars per million tokens times tokens is millionths of a dollar.
// `times` is what a faster tier multiplies the price by (tierOf).
export function costOf(provider, model, usage, at = Date.now(), times = 1) {
  let price = priceOf(provider, model);
  if (price.then && at >= Date.parse(price.then.from)) {
    price = { ...price, ...price.then };
  }
  const prompt = usage.input + usage.cache_read + usage.cache_write;
  if (price.over && prompt > price.over.tokens) {
    price = { ...price, ...price.over };
  }
  const write = price.cache_write ?? price.input;
  // `cache_write_1h` is the part of the writes that is kept longer: an hour
  // at Anthropic, twelve hours at OpenAI (longWrites).
  const hour = Math.min(usage.cache_write_1h || 0, usage.cache_write);
  const long = price.cache_write_1h ?? price.cache_write_12h ?? write;
  const audio = usage.audio || 0;
  const micro =
    usage.input * price.input +
    audio * (price.audio ?? price.input) +
    usage.output * price.output +
    usage.cache_read * (price.cache_read ?? price.input) +
    (usage.cache_write - hour) * write +
    hour * long;
  return { micro: Math.ceil(micro * times), listed: price.listed };
}

// A faster tier costs more: Anthropic's fast mode and OpenAI's priority tier
// are twice the price, and Anthropic's US-only inference is 1.1 times it.
// OpenAI's ultrafast tier is three times the price for GPT-6.2 Astra and Sol
// until 2027-03-01 and six times it after, and six times for any other model.
// A cheaper tier (batch, flex) is charged at the standard price.
export function tierOf(provider, body, at = Date.now()) {
  let times = 1;
  if (provider === "anthropic") {
    if (body.speed === "fast") times *= 2;
    if (body.inference_geo === "us") times *= 1.1;
  }
  if (
    provider === "openai" &&
    ["priority", "fast"].includes(body.service_tier)
  ) {
    times *= 2;
  }
  if (provider === "openai" && body.service_tier === "ultrafast") {
    const promo =
      /^gpt-6\.2-(astra|sol)/i.test(String(body.model || "")) &&
      at < Date.parse("2027-03-01T08:00:00Z");
    times *= promo ? 3 : 6;
  }
  return times;
}

// OpenAI does not say which cache writes were kept for twelve hours, so when
// a request asks for "12h" anywhere, all of its writes are charged at that
// price: more than they may have cost, never less.
export function longWrites(provider, requestText) {
  return provider === "openai" && /"ttl"\s*:\s*"12h"/.test(requestText);
}

// The first words that the person wrote in a request, for the overview.
export function firstWords(body) {
  const texts = [];
  const walk = (value) => {
    if (typeof value === "string") texts.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") {
      if (typeof value.text === "string") texts.push(value.text);
      else if (value.content !== undefined) walk(value.content);
      else if (value.parts !== undefined) walk(value.parts);
    }
  };
  const turns = body.messages || body.contents || body.input;
  if (typeof turns === "string") return turns.slice(0, 240);
  if (Array.isArray(turns)) {
    const mine = turns.filter((turn) => !turn.role || turn.role === "user");
    walk(mine.length ? mine[mine.length - 1] : turns[turns.length - 1]);
  }
  return texts.join(" ").replace(/\s+/g, " ").trim().slice(0, 240);
}

// Reads a reply to its end. The copy for the log stops at MAX_LOGGED, and the
// tokens are counted from all of it: line by line for a stream, and from the
// kept end of a reply that was too long to keep whole.
const TAIL = 256 * 1024;
async function readReply(body, provider, stream) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const tokens = usageReader(provider);
  let text = "";
  let end = "";
  let rest = "";
  let bytes = 0;
  let cut = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    const piece = decoder.decode(value, { stream: true });
    const room = MAX_LOGGED - text.length;
    if (piece.length > room) cut = true;
    if (room > 0) text += piece.slice(0, room);
    end = (end + piece).slice(-TAIL);
    if (stream) {
      const lines = (rest + piece).split("\n");
      rest = lines.pop();
      // A line that never ends is not a line of a stream.
      if (rest.length > TAIL) rest = "";
      lines.forEach(tokens.line);
    }
  }
  if (stream && rest) tokens.line(rest);
  if (!tokens.usage() && !cut) tokens.parse(text);
  if (!tokens.usage()) tokens.tail(end);
  return { text, cut, bytes, usage: tokens.usage() };
}

// What a reply with no token count is charged: its bytes and the request's,
// two bytes for a token, at the output price. That is more than it cost, so a
// call is never free because its count could not be read.
function guessed(entry, requestBytes, replyBytes) {
  const tokens = Math.ceil((requestBytes + replyBytes) / 2);
  const cost = costOf(
    entry.provider,
    entry.model,
    { input: 0, output: tokens, cache_read: 0, cache_write: 0 },
    entry.at,
    entry.times
  );
  return { micro: cost.micro, listed: false };
}

async function record(env, db, entry, requestText, replyStream) {
  const reply = await readReply(replyStream, entry.provider, entry.stream);
  const { text, cut } = reply;
  const ok = entry.status >= 200 && entry.status < 300;
  const usage = ok ? reply.usage : null;
  if (usage && entry.long) usage.cache_write_1h = usage.cache_write;
  let cost = { micro: 0, listed: true };
  if (ok && !entry.free) {
    cost = usage
      ? costOf(entry.provider, entry.model, usage, entry.at, entry.times)
      : guessed(entry, requestText.length, reply.bytes);
  }
  // A call that was not priced from the list and its own token count (a model
  // that is not listed, or a reply with no count) shows so in the overview.
  const priced = cost.listed ? 1 : 0;
  const day = new Date(entry.at).toISOString().slice(0, 10);
  const log = `${entry.uid}/${day}/${entry.id}.json`;
  let requestBody = requestText;
  try {
    requestBody = JSON.parse(requestText);
  } catch {
    // Kept as text.
  }
  const u = usage || { input: 0, output: 0, cache_read: 0, cache_write: 0 };
  await db.batch([
    db
      .prepare(
        "INSERT INTO requests (id, uid, at, provider, model, path, status, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_micro, priced, ms, log, first_words) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .bind(
        entry.id,
        entry.uid,
        entry.at,
        entry.provider,
        entry.model,
        entry.path,
        entry.status,
        u.input,
        u.output,
        u.cache_read,
        u.cache_write,
        cost.micro,
        priced,
        Date.now() - entry.at,
        log,
        entry.words
      ),
    db
      .prepare("UPDATE keys SET spent_micro = spent_micro + ? WHERE uid = ?")
      .bind(cost.micro, entry.uid),
  ]);
  // The charge is written first, so a log that fails to store loses no charge.
  await env.LOGS.put(
    log,
    JSON.stringify({
      id: entry.id,
      uid: entry.uid,
      at: entry.at,
      provider: entry.provider,
      path: entry.path,
      model: entry.model,
      status: entry.status,
      usage,
      cost_micro: cost.micro,
      request: requestBody,
      reply: text,
      reply_cut: cut,
    }),
    { httpMetadata: { contentType: "application/json" } }
  );
}

// One call through a key. Returns null when the address is not the gateway's.
export async function gateway(request, env, ctx) {
  const url = new URL(request.url);
  const [, name, ...rest] = url.pathname.split("/");
  if (!Object.hasOwn(PROVIDERS, name)) return null;
  const provider = PROVIDERS[name];
  const path = `/${rest.join("/")}`;
  const post = request.method === "POST";
  const allowed = post
    ? provider.open.some((pattern) => pattern.test(path))
    : request.method === "GET" &&
      provider.read.some((pattern) => pattern.test(path));
  if (!allowed) {
    return refuse(404, "This address is not open through an Antiwork key.");
  }
  const db = await store(env);
  if (!db || !env.LOGS || !env[provider.secret]) {
    return refuse(503, "Antiwork keys are not open yet.", "api_error");
  }
  const key = presented(request, url);
  const found = key.startsWith("aw_")
    ? await db
        .prepare("SELECT * FROM keys WHERE key_hash = ?")
        .bind(await sha256(key))
        .first()
    : null;
  const row = found && (await fresh(found, env, db));
  if (found && !row) {
    return refuse(503, "We could not check this key just now.", "api_error");
  }
  if (!row || row.revoked_at) {
    return refuse(
      401,
      "This is not a working Antiwork key.",
      "authentication_error"
    );
  }
  if (row.spent_micro >= row.limit_micro) {
    return refuse(
      402,
      "This Antiwork key has used all of its credits.",
      "insufficient_quota"
    );
  }

  let requestText = "";
  let body = {};
  if (post) {
    requestText = await request.text();
    try {
      body = JSON.parse(requestText);
    } catch {
      return refuse(400, "The body must be JSON.");
    }
  }
  // A reply that comes later has no token count in the reply we see.
  if (body.background === true) {
    return refuse(
      400,
      "Background replies are not open through an Antiwork key."
    );
  }
  const stream =
    body.stream === true || path.includes(":streamGenerateContent");
  // OpenAI and DeepSeek count the tokens of a stream only when asked to.
  let sent = requestText;
  if (stream && path.endsWith("/chat/completions")) {
    sent = JSON.stringify({
      ...body,
      stream_options: { ...(body.stream_options || {}), include_usage: true },
    });
  }
  const model =
    name === "google"
      ? (path.match(/\/models\/([\w.-]+):/) || [])[1] || ""
      : String(body.model || "");

  const headers = new Headers();
  for (const [header, value] of request.headers) {
    if (
      /^(host|authorization|x-api-key|x-goog-api-key|openai-organization|openai-project|cookie|content-length|accept-encoding|connection|x-forwarded-.*|x-real-ip|cf-.*|cdn-loop)$/i.test(
        header
      )
    ) {
      continue;
    }
    headers.set(header, value);
  }
  headers.set("accept-encoding", "identity");
  provider.send(headers, env[provider.secret]);
  const target = new URL(provider.origin + path);
  for (const [param, value] of url.searchParams) {
    if (param !== "key") target.searchParams.append(param, value);
  }

  const entry = {
    id: crypto.randomUUID(),
    uid: row.uid,
    at: Date.now(),
    provider: name,
    path,
    model,
    stream,
    free: /count_?tokens$/i.test(path),
    times: tierOf(name, body),
    long: longWrites(name, requestText),
    words: post ? firstWords(body) : "",
    status: 0,
  };
  let upstream;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: post ? sent : undefined,
    });
  } catch (error) {
    console.error("gateway upstream failed", name, error);
    return refuse(502, "The provider did not answer.", "api_error");
  }
  entry.status = upstream.status;
  const replyHeaders = new Headers(upstream.headers);
  replyHeaders.delete("content-length");
  replyHeaders.delete("content-encoding");
  replyHeaders.delete("set-cookie");
  if (!post || !upstream.body) {
    return new Response(upstream.body, {
      status: upstream.status,
      headers: replyHeaders,
    });
  }
  const [toClient, toLog] = upstream.body.tee();
  const work = record(env, db, entry, requestText, toLog).catch((error) =>
    console.error("gateway record failed", entry.id, error)
  );
  if (ctx && ctx.waitUntil) ctx.waitUntil(work);
  return new Response(toClient, {
    status: upstream.status,
    headers: replyHeaders,
  });
}
