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
  `CREATE TABLE IF NOT EXISTS keys (uid TEXT PRIMARY KEY, name TEXT, email TEXT, issue INTEGER, key_hash TEXT NOT NULL UNIQUE, version INTEGER NOT NULL DEFAULT 1, limit_micro INTEGER NOT NULL, spent_micro INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, revoked_at INTEGER)`,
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

// What an accepted application gives: the limit of the key in dollars, from
// the labels of its issue. No "accepted" label, no key.
export function limitFor(labels) {
  const names = labels.map((label) => (label.name || label).toLowerCase());
  if (!names.includes("accepted")) return 0;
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
      return { number: mine.number, limit: limitFor(mine.labels || []) };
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
        "INSERT INTO keys (uid, name, email, issue, key_hash, version, limit_micro, created_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)"
      )
      .bind(
        profile.uid,
        profile.name || "",
        profile.email || "",
        accepted.number,
        await sha256(key),
        limit,
        now
      )
      .run();
  } else {
    await db
      .prepare(
        "UPDATE keys SET limit_micro = ?, issue = ?, revoked_at = NULL WHERE uid = ?"
      )
      .bind(limit, accepted.number, profile.uid)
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
  const usage = {
    input: 0,
    output: 0,
    cache_read: 0,
    cache_write: 0,
    cache_write_1h: 0,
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
      usage.cache_read = cached;
      usage.input = Math.max(0, (u.promptTokenCount || 0) - cached);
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
      // OpenAI counts the cache reads and the cache writes inside the input.
      const written = u.cache_write_tokens ?? 0;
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
  if (stream) {
    for (const line of text.split("\n")) {
      if (line.startsWith("data:")) parse(line.slice(5).trim());
    }
    if (!found) parse(text);
  } else {
    parse(text);
  }
  return found ? usage : null;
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
  const hour = Math.min(usage.cache_write_1h || 0, usage.cache_write);
  const micro =
    usage.input * price.input +
    usage.output * price.output +
    usage.cache_read * (price.cache_read ?? price.input) +
    (usage.cache_write - hour) * write +
    hour * (price.cache_write_1h ?? write);
  return { micro: Math.ceil(micro * times), listed: price.listed };
}

// A faster tier costs more: Anthropic's fast mode and OpenAI's priority tier
// are twice the price, and Anthropic's US-only inference is 1.1 times it. A
// cheaper tier (batch, flex) is charged at the standard price.
export function tierOf(provider, body) {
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
  return times;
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

async function readCapped(stream) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let cut = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (text.length < MAX_LOGGED)
      text += decoder.decode(value, { stream: true });
    else cut = true;
  }
  return { text, cut };
}

async function record(env, db, entry, requestText, replyStream) {
  const { text, cut } = replyStream
    ? await readCapped(replyStream)
    : { text: "", cut: false };
  const ok = entry.status >= 200 && entry.status < 300;
  const usage = ok ? usageOf(entry.provider, text, entry.stream) : null;
  const cost =
    usage && !entry.free
      ? costOf(entry.provider, entry.model, usage, entry.at, entry.times)
      : { micro: 0, listed: true };
  // A reply that went well with no token count is kept as not priced, so it
  // shows in the overview.
  const priced = cost.listed && (usage || !ok || entry.free) ? 1 : 0;
  const day = new Date(entry.at).toISOString().slice(0, 10);
  const log = `${entry.uid}/${day}/${entry.id}.json`;
  let requestBody = requestText;
  try {
    requestBody = JSON.parse(requestText);
  } catch {
    // Kept as text.
  }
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
}

// One call through a key. Returns null when the address is not the gateway's.
export async function gateway(request, env, ctx) {
  const url = new URL(request.url);
  const [, name, ...rest] = url.pathname.split("/");
  const provider = PROVIDERS[name];
  if (!provider) return null;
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
  const row = key.startsWith("aw_")
    ? await db
        .prepare("SELECT * FROM keys WHERE key_hash = ?")
        .bind(await sha256(key))
        .first()
    : null;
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
      /^(host|authorization|x-api-key|x-goog-api-key|cookie|content-length|accept-encoding|connection|x-forwarded-.*|x-real-ip|cf-.*|cdn-loop)$/i.test(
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
