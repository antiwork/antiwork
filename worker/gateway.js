// The key gateway: an accepted creator's key reaches the model providers
// through this Worker, on Antiwork's accounts. Each call is checked against the
// key's limit, priced from the tokens the provider reports, and stored whole
// (the request and the reply) so we can see what people build.
//
//   /openrouter/v1/chat/completions, /v1/responses, /v1/messages
//                                          DeepSeek and Google models, the key
//                                          of every "plans" grant
//   /anthropic/v1/messages                 x-api-key or Authorization: Bearer
//   /openai/v1/chat/completions, /v1/responses
//   /google/v1beta/models/<model>:generateContent   x-goog-api-key or ?key=
//   /deepseek/chat/completions
//
// Needs the bindings DB (D1, the tables of store.js) and LOGS (R2), and one
// secret for each provider. Without them the gateway answers 503 and the rest
// of the Worker is unchanged.
//
// Whether a key works, what it opens and its limit are its creator's grant
// (grants.js): the grant is running, its kind, and its key_dollars. Change the
// grant and the next call through the key follows.
import { keyDollars } from "./grants.js";
import PRICES from "./prices.js";
import { store } from "./store.js";

const MICRO = 1_000_000;
const MAX_LOGGED = 8 * 1024 * 1024;

// `plans` marks what the key of a "plans" grant opens: DeepSeek and Google
// models, all of them through OpenRouter, as the privacy page says. The key of
// a "usage" grant opens every provider we have a key for.
export const PROVIDERS = {
  openrouter: {
    origin: "https://openrouter.ai/api",
    secret: "OPENROUTER_API_KEY",
    send: (headers, secret) => headers.set("authorization", `Bearer ${secret}`),
    open: [/^\/v1\/(chat\/completions|responses|messages)$/],
    read: [/^\/v1\/models$/],
    plans: true,
  },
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

// OpenRouter has the models of every maker, named "<maker>/<model>" (a "~" in
// front is the newest of a line). A key of ours opens two makers, without the
// models that make video: asked through these addresses, those charge for a
// video and send none back.
function opens(model) {
  return (
    typeof model === "string" &&
    /^~?(deepseek|google)\/[\w.:-]+$/i.test(model) &&
    !/\/(veo|gemini-omni)/i.test(model)
  );
}

// Every model that a request to OpenRouter names: it goes on to the ones in
// `models` and `fallbacks` when the first one fails.
function modelsIn(body) {
  const next = [].concat(body.fallbacks ?? []).map((entry) => entry?.model);
  return [].concat(body.model ?? [], body.models ?? [], next);
}

// OpenRouter has tools and plugins that it runs itself. An advisor, a subagent,
// a panel (fusion) or a picture runs on a model of any maker, and a shell or a
// file is kept on our account, for every key. So a key opens the ones below,
// and the tools that the creator's own app runs. Tools are also declared in the
// turns of a conversation, and grouped in a namespace.
const CLOSED_TOOL =
  /^(advisor|subagent|fusion|image_generation|shell$|openrouter:(?!(web_search|web_fetch|datetime|apply_patch|tool_search)$))/i;
const OPEN_PLUGIN =
  /^(web|web-fetch|file-parser|response-healing|context-compression)$/;

// The first thing in a request to OpenRouter that a key does not open, or
// undefined. A preset is a request that somebody saved on our account.
function closedIn(body) {
  const turns = Array.isArray(body.input) ? body.input : [];
  const tools = [body, ...turns].flatMap((turn) => turn?.tools ?? []);
  const grouped = tools.flatMap((tool) => tool?.tools ?? []);
  return [
    ...[...tools, ...grouped]
      .map((tool) => String(tool?.type ?? "function"))
      .filter((type) => CLOSED_TOOL.test(type)),
    ...[]
      .concat(body.plugins ?? [])
      .map((plugin) => String(plugin?.id ?? "plugins"))
      .filter((id) => !OPEN_PLUGIN.test(id)),
    ...(body.preset ? ["preset"] : []),
  ][0];
}

// A month of the calendar, in UTC: "2026-12".
const monthOf = (at) => new Date(at).toISOString().slice(0, 7);

// What a key has spent this month, from its row.
export function spentThisMonth(row, now = Date.now()) {
  return row.month === monthOf(now) ? row.month_micro : 0;
}

// What a key has used of its limit. The limit of a "plans" grant's key is for
// each month. The limit of a "usage" grant's key is given once.
export function usedOf(row, now = Date.now()) {
  return row.kind === "plans" ? spentThisMonth(row, now) : row.spent_micro;
}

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

// Makes the key of a creator whose grant has one. Returns the row, with the
// kind and the limit of the grant, and the key itself.
export async function issueKey(grant, env, now = Date.now()) {
  const db = await store(env);
  const version = 1;
  await db
    .prepare(
      "INSERT OR IGNORE INTO keys (uid, key_hash, version, limit_micro, created_at) VALUES (?, ?, ?, 0, ?)"
    )
    .bind(
      grant.uid,
      await sha256(await keyFor(grant.uid, version, env.SESSION_SECRET)),
      version,
      now
    )
    .run();
  const row = await db
    .prepare("SELECT * FROM keys WHERE uid = ?")
    .bind(grant.uid)
    .first();
  return {
    row: {
      ...row,
      kind: grant.kind,
      limit_micro: keyDollars(grant) * MICRO,
    },
    key: await keyFor(grant.uid, row.version, env.SESSION_SECRET),
  };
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

// The tokens of one reply, in one shape for every provider: `input` is the
// input that was not read from a cache. `cost` is there only when the reply
// says what the call cost, in dollars.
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
// `provider` is whose format the reply is in; OpenRouter's replies are in
// Anthropic's at /messages and in OpenAI's elsewhere (formatOf).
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
  // OpenRouter says what a call cost. For a call that ran on a provider key of
  // our own it gives its fee there and the provider's price on its own.
  const costs = (u) => {
    if (typeof u.cost !== "number") return;
    const own = u.is_byok && u.cost_details;
    usage.cost = u.cost + ((own && own.upstream_inference_cost) || 0);
  };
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
      costs(u);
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
      costs(u);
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

function formatOf(provider, path) {
  return provider === "openrouter" && path.endsWith("/messages")
    ? "anthropic"
    : provider;
}

// The price of a model: the longest listed name that its name starts with. A
// model that is not listed costs what the dearest listed one of its provider
// costs, so an unknown model is never free. A model at OpenRouter
// ("google/gemini-3.8-flash") has the price at its maker; that is only for a
// reply that does not say what it cost.
export function priceOf(provider, model) {
  let maker = provider;
  let name = String(model || "").toLowerCase();
  if (provider === "openrouter") {
    [maker, name = ""] = name.replace(/^~/, "").split("/");
  }
  const list = PRICES[maker] || [];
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
async function readReply(body, format, stream) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const tokens = usageReader(format);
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
  const reply = await readReply(
    replyStream,
    formatOf(entry.provider, entry.path),
    entry.stream
  );
  const { text, cut } = reply;
  const ok = entry.status >= 200 && entry.status < 300;
  const usage = ok ? reply.usage : null;
  if (usage && entry.long) usage.cache_write_1h = usage.cache_write;
  let cost = { micro: 0, listed: true };
  if (ok && !entry.free) {
    if (!usage) cost = guessed(entry, requestText.length, reply.bytes);
    else if (usage.cost !== undefined)
      cost = { micro: Math.ceil(usage.cost * MICRO), listed: true };
    else
      cost = costOf(entry.provider, entry.model, usage, entry.at, entry.times);
  }
  // A call that was priced neither from what its reply says it cost nor from
  // the list and its own token count (a model that is not listed, or a reply
  // with no count) shows so in the overview.
  const priced = cost.listed ? 1 : 0;
  const month = monthOf(entry.at);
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
    // A call that began last month and ends after the first one of this month
    // counts in the total only.
    db
      .prepare(
        "UPDATE keys SET spent_micro = spent_micro + ?, month_micro = CASE WHEN month = ? THEN month_micro + ? WHEN month < ? THEN ? ELSE month_micro END, month = MAX(month, ?) WHERE uid = ?"
      )
      .bind(cost.micro, month, cost.micro, month, cost.micro, month, entry.uid),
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
  const row = key.startsWith("aw_")
    ? await db
        .prepare(
          "SELECT k.uid, k.spent_micro, k.month, k.month_micro, g.status, g.kind, g.key_dollars FROM keys k LEFT JOIN grants g ON g.uid = k.uid WHERE k.key_hash = ?"
        )
        .bind(await sha256(key))
        .first()
    : null;
  const limit = keyDollars(row) * MICRO;
  if (!limit) {
    return refuse(
      401,
      "This is not a working Antiwork key.",
      "authentication_error"
    );
  }
  if (row.kind === "plans" && !provider.plans) {
    return refuse(
      403,
      `This Antiwork key is for DeepSeek and Google models, at ${url.origin}/openrouter.`,
      "permission_error"
    );
  }
  if (usedOf(row) >= limit) {
    return refuse(
      402,
      row.kind === "plans"
        ? "This Antiwork key has used all of its credits for this month. They start again on the 1st."
        : "This Antiwork key has used all of its credits.",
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
  const asked = modelsIn(body);
  if (post && name === "openrouter") {
    // With no name at all, OpenRouter picks a model itself.
    if (asked.length === 0 || !asked.every(opens)) {
      return refuse(
        404,
        "An Antiwork key opens DeepSeek and Google models here, by their OpenRouter names, for example deepseek/deepseek-v4-pro or google/gemini-3.8-flash. Models that make video are not open."
      );
    }
    const closed = closedIn(body);
    if (closed) {
      return refuse(
        400,
        `An Antiwork key does not open "${closed}" here. Tools that your own app runs are open, and so are web search and web fetch.`
      );
    }
  }
  const stream =
    body.stream === true || path.includes(":streamGenerateContent");
  let sent = requestText;
  if (stream && path.endsWith("/chat/completions")) {
    // OpenAI and DeepSeek count the tokens of a stream only when asked to.
    body.stream_options = {
      ...(body.stream_options || {}),
      include_usage: true,
    };
    sent = JSON.stringify(body);
  }
  if (post && name === "openrouter") {
    // OpenRouter passes a call on to a company that runs the model. This keeps
    // it to the ones that don't collect what they are sent.
    body.provider = { ...(body.provider || {}), data_collection: "deny" };
    sent = JSON.stringify(body);
  }
  const model =
    name === "google"
      ? (path.match(/\/models\/([\w.-]+):/) || [])[1] || ""
      : String(asked[0] || "");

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
  if (!post && name === "openrouter" && upstream.ok) {
    const { data } = await upstream.json();
    return Response.json({ data: data.filter((model) => opens(model.id)) });
  }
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
