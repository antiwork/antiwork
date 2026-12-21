import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { DatabaseSync } from "node:sqlite";

import worker, { sign } from "../index.js";
import {
  costOf,
  firstWords,
  fresh,
  issueKey,
  keyFor,
  limitFor,
  longWrites,
  priceOf,
  tierOf,
  usageOf,
} from "../gateway.js";

const ORIGIN = "https://antiwork.com";
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

// D1 as the Worker uses it, over SQLite in memory.
function d1() {
  const db = new DatabaseSync(":memory:");
  const prepare = (sql, args = []) => ({
    bind: (...next) => prepare(sql, next),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  return {
    prepare: (sql) => prepare(sql),
    batch: async (statements) => {
      for (const statement of statements) await statement.run();
    },
  };
}

function r2() {
  const objects = new Map();
  return {
    objects,
    put: async (key, value) => void objects.set(key, value),
    get: async (key) =>
      objects.has(key) ? { text: async () => objects.get(key) } : null,
  };
}

function makeEnv() {
  return {
    SITE_URL: "https://antiwork.com",
    GITHUB_REPO: "antiwork/artist-applications",
    GITHUB_TOKEN: "gh",
    SESSION_SECRET: "s".repeat(40),
    MIN_CENTS: "1000000",
    ADMIN_GUMROAD_IDS: "boss",
    ANTHROPIC_API_KEY: "real-anthropic",
    OPENAI_API_KEY: "real-openai",
    GOOGLE_API_KEY: "real-google",
    DEEPSEEK_API_KEY: "real-deepseek",
    DB: d1(),
    LOGS: r2(),
  };
}

// Runs the Worker and waits for what it left to do after the reply.
async function call(env, path, init = {}) {
  const waits = [];
  const response = await worker.fetch(
    new Request(`${ORIGIN}${path}`, init),
    env,
    { waitUntil: (promise) => waits.push(promise) }
  );
  const text = await response.text();
  await Promise.all(waits);
  return { response, text };
}

const artist = { uid: "u_1", name: "Ada", email: "ada@example.com" };

async function withKey(env, limit = 10_000) {
  const { key } = await issueKey(artist, { number: 7, limit }, env);
  return key;
}

function upstream(reply, { status = 200, type = "application/json" } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return new Response(
      typeof reply === "string" ? reply : JSON.stringify(reply),
      {
        status,
        headers: { "content-type": type, "set-cookie": "x=1" },
      }
    );
  };
  return calls;
}

const row = (env, sql, ...args) =>
  env.DB.prepare(sql)
    .bind(...args)
    .first();

test("a key takes two labels, accepted and key, and they set its limit", () => {
  assert.equal(limitFor([{ name: "fund-own-idea" }]), 0);
  // Accepted alone is a grant of accounts, with no key.
  assert.equal(limitFor([{ name: "fund-own-idea" }, { name: "accepted" }]), 0);
  assert.equal(limitFor([{ name: "key" }]), 0);
  assert.equal(limitFor([{ name: "accepted" }, { name: "Key" }]), 10_000);
  assert.equal(
    limitFor([{ name: "Accepted" }, { name: "key" }, { name: "stage-1m" }]),
    1_000_000
  );
  assert.equal(limitFor([{ name: "stage-1m" }, { name: "key" }]), 0);
});

test("a key is the same each time it is made, and differs by artist and version", async () => {
  const a = await keyFor("u_1", 1, "secret");
  assert.match(a, /^aw_[\w-]{43}$/);
  assert.equal(a, await keyFor("u_1", 1, "secret"));
  assert.notEqual(a, await keyFor("u_2", 1, "secret"));
  assert.notEqual(a, await keyFor("u_1", 2, "secret"));
  assert.notEqual(a, await keyFor("u_1", 1, "other"));
});

test("the longest listed name prices a model, and an unknown model costs the dearest", () => {
  assert.equal(priceOf("anthropic", "claude-fable-5-2").input, 8);
  assert.equal(priceOf("anthropic", "claude-fable-5").input, 10);
  assert.equal(priceOf("anthropic", "claude-haiku-4-5-20251001").output, 5);
  assert.equal(priceOf("openai", "gpt-5.4-mini").input, 0.75);
  assert.equal(priceOf("openai", "gpt-5.4").input, 2.5);
  const unknown = priceOf("openai", "gpt-9");
  assert.equal(unknown.listed, false);
  assert.equal(unknown.output, 180);
});

test("a call costs its tokens at the listed price, with tiers, dates and faster modes", () => {
  const usage = (input, output, rest = {}) => ({
    input,
    output,
    cache_read: 0,
    cache_write: 0,
    cache_write_1h: 0,
    ...rest,
  });
  // 1,000 in at $2 and 500 out at $10, for a million: 2,000 + 5,000 millionths.
  assert.equal(
    costOf("anthropic", "claude-sonnet-5-5", usage(1000, 500)).micro,
    7000
  );
  // Cache: 1,000 read at $0.10, 1,000 written at $2.50, of which 400 for an hour at $4.
  assert.equal(
    costOf(
      "anthropic",
      "claude-sonnet-5-5",
      usage(0, 0, { cache_read: 1000, cache_write: 1000, cache_write_1h: 400 })
    ).micro,
    100 + 600 * 2.5 + 400 * 4
  );
  // A prompt over 100,000 tokens puts the whole call of Haiku 5.5 at 5 times the price.
  assert.equal(
    costOf("anthropic", "claude-haiku-5-5", usage(100_000, 0)).micro,
    10_000
  );
  assert.equal(
    costOf("anthropic", "claude-haiku-5-5", usage(100_001, 0)).micro,
    50_001
  );
  // Gemini 3.8 Flash doubles on 2027-01-01.
  const flash = (at) =>
    costOf("google", "gemini-3.8-flash", usage(1_000_000, 0), at).micro;
  assert.equal(flash(Date.parse("2026-12-31T23:59:00Z")), 750_000);
  assert.equal(flash(Date.parse("2027-01-01T00:00:00Z")), 1_500_000);
  // Fast mode is twice the price.
  assert.equal(
    costOf("anthropic", "claude-opus-5-5", usage(1000, 0), Date.now(), 2).micro,
    8000
  );
});

test("the price pages of 2026-12-15: OpenAI cache lifetimes and ultrafast, Gemini audio and Gemini 4 cache writes", () => {
  const usage = (input, rest = {}) => ({
    input,
    output: 0,
    cache_read: 0,
    cache_write: 0,
    cache_write_1h: 0,
    ...rest,
  });
  // OpenAI gives the cache writes in the details of the input.
  const written = usageOf(
    "openai",
    JSON.stringify({
      usage: {
        input_tokens: 15000,
        output_tokens: 1,
        input_tokens_details: {
          cached_tokens: 12000,
          cache_write_tokens: 3000,
        },
      },
    }),
    false
  );
  assert.deepEqual(
    [written.input, written.cache_read, written.cache_write],
    [0, 12000, 3000]
  );
  // GPT-6.3 Astra writes at $10 for 30 minutes and $20 for 12 hours.
  assert.equal(
    costOf("openai", "gpt-6.3-astra", usage(0, { cache_write: 1000 })).micro,
    10_000
  );
  assert.equal(
    costOf(
      "openai",
      "gpt-6.3-astra",
      usage(0, { cache_write: 1000, cache_write_1h: 1000 })
    ).micro,
    20_000
  );
  assert.equal(
    longWrites("openai", '{"prompt_cache_options":{"ttl": "12h"}}'),
    true
  );
  assert.equal(
    longWrites("openai", '{"prompt_cache_options":{"ttl":"30m"}}'),
    false
  );
  assert.equal(longWrites("anthropic", '{"ttl":"12h"}'), false);
  // Ultrafast: 3 times for GPT-6.2 Astra and Sol until March 2027, then 6.
  const dec = Date.parse("2026-12-15T00:00:00Z");
  const mar = Date.parse("2027-03-02T00:00:00Z");
  const fast = { model: "gpt-6.2-astra", service_tier: "ultrafast" };
  assert.equal(tierOf("openai", fast, dec), 3);
  assert.equal(tierOf("openai", fast, mar), 6);
  assert.equal(
    tierOf("openai", { model: "gpt-6-astra", service_tier: "ultrafast" }, dec),
    6
  );
  assert.equal(tierOf("openai", { service_tier: "fast" }, dec), 2);
  assert.equal(tierOf("openai", { service_tier: "flex" }, dec), 1);
  // Gemini counts audio on its own, and it costs more on some models.
  const heard = usageOf(
    "google",
    JSON.stringify({
      usageMetadata: {
        promptTokenCount: 1000,
        cachedContentTokenCount: 100,
        candidatesTokenCount: 0,
        promptTokensDetails: [
          { modality: "TEXT", tokenCount: 400 },
          { modality: "AUDIO", tokenCount: 600 },
        ],
        cacheTokensDetails: [{ modality: "AUDIO", tokenCount: 100 }],
      },
    }),
    false
  );
  assert.deepEqual(
    [heard.input, heard.audio, heard.cache_read],
    [400, 500, 100]
  );
  // Gemini 3 Flash Preview: text at $0.50, audio at $1.00.
  assert.equal(
    costOf("google", "gemini-3-flash-preview", usage(1000, { audio: 1000 }))
      .micro,
    1500
  );
  // A model with one price for all input charges audio at it.
  assert.equal(
    costOf("google", "gemini-3.8-flash", usage(0, { audio: 1000 }), dec).micro,
    750
  );
  // Gemini 4 writes every uncached prompt token to the cache at 1.25 times
  // the input price from 2027-01-12.
  const carbon = (at) =>
    costOf("google", "gemini-4-carbon", usage(1_000_000), at).micro;
  assert.equal(carbon(Date.parse("2027-01-11T23:59:00Z")), 4_000_000);
  assert.equal(carbon(Date.parse("2027-01-12T00:00:00Z")), 5_000_000);
});

test("the tokens of a reply are read in each provider's shape, streamed or not", () => {
  assert.deepEqual(
    usageOf(
      "anthropic",
      JSON.stringify({
        usage: {
          input_tokens: 10,
          output_tokens: 20,
          cache_read_input_tokens: 30,
          cache_creation_input_tokens: 40,
          cache_creation: { ephemeral_1h_input_tokens: 15 },
        },
      }),
      false
    ),
    {
      input: 10,
      output: 20,
      cache_read: 30,
      cache_write: 40,
      cache_write_1h: 15,
      audio: 0,
    }
  );
  const sse = [
    "event: message_start",
    'data: {"type":"message_start","message":{"usage":{"input_tokens":12,"output_tokens":1,"cache_read_input_tokens":5}}}',
    'data: {"type":"content_block_delta","delta":{"text":"hi"}}',
    'data: {"type":"message_delta","usage":{"output_tokens":77}}',
    "",
  ].join("\n");
  const streamed = usageOf("anthropic", sse, true);
  assert.equal(streamed.input, 12);
  assert.equal(streamed.output, 77);
  assert.equal(streamed.cache_read, 5);
  // OpenAI counts cache reads and writes inside the input.
  const chat = usageOf(
    "openai",
    'data: {"choices":[{"delta":{"content":"x"}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":100,"completion_tokens":9,"prompt_tokens_details":{"cached_tokens":60}}}\n\ndata: [DONE]\n',
    true
  );
  assert.equal(chat.input, 40);
  assert.equal(chat.cache_read, 60);
  assert.equal(chat.output, 9);
  const responses = usageOf(
    "openai",
    'data: {"type":"response.completed","response":{"usage":{"input_tokens":50,"output_tokens":5,"cache_write_tokens":20,"input_tokens_details":{"cached_tokens":10}}}}\n',
    true
  );
  assert.deepEqual(
    [
      responses.input,
      responses.cache_read,
      responses.cache_write,
      responses.output,
    ],
    [20, 10, 20, 5]
  );
  const gemini = usageOf(
    "google",
    JSON.stringify({
      usageMetadata: {
        promptTokenCount: 100,
        cachedContentTokenCount: 25,
        candidatesTokenCount: 7,
        thoughtsTokenCount: 3,
      },
    }),
    false
  );
  assert.deepEqual(
    [gemini.input, gemini.cache_read, gemini.output],
    [75, 25, 10]
  );
  const deepseek = usageOf(
    "deepseek",
    JSON.stringify({
      usage: {
        prompt_tokens: 10,
        completion_tokens: 2,
        prompt_cache_hit_tokens: 4,
      },
    }),
    false
  );
  assert.deepEqual(
    [deepseek.input, deepseek.cache_read, deepseek.output],
    [6, 4, 2]
  );
  assert.equal(usageOf("openai", "not json", false), null);
});

test("the first words are the person's last message", () => {
  assert.equal(
    firstWords({
      messages: [
        { role: "user", content: "first" },
        { role: "assistant", content: "ok" },
        { role: "user", content: [{ type: "text", text: "draw   a\ndragon" }] },
      ],
    }),
    "draw a dragon"
  );
  assert.equal(firstWords({ input: "make a level" }), "make a level");
  assert.equal(
    firstWords({ contents: [{ role: "user", parts: [{ text: "a rig" }] }] }),
    "a rig"
  );
  assert.equal(firstWords({}), "");
});

test("a call with a key goes to the provider on our key, is charged and is stored whole", async () => {
  const env = makeEnv();
  const key = await withKey(env);
  const calls = upstream({
    content: [{ type: "text", text: "A dragon." }],
    usage: { input_tokens: 1000, output_tokens: 500 },
  });
  const { response, text } = await call(env, "/anthropic/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": key,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
      cookie: "secret=1",
    },
    body: JSON.stringify({
      model: "claude-sonnet-5-5",
      messages: [{ role: "user", content: "Draw a dragon" }],
    }),
  });
  assert.equal(response.status, 200);
  assert.match(text, /A dragon\./);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.anthropic.com/v1/messages");
  const sent = calls[0].init.headers;
  assert.equal(sent.get("x-api-key"), "real-anthropic");
  assert.equal(sent.get("anthropic-version"), "2023-06-01");
  assert.equal(sent.get("cookie"), null);

  const kept = await row(env, "SELECT * FROM requests");
  assert.equal(kept.uid, "u_1");
  assert.equal(kept.model, "claude-sonnet-5-5");
  assert.equal(kept.cost_micro, 7000);
  assert.equal(kept.priced, 1);
  assert.equal(kept.first_words, "Draw a dragon");
  assert.equal(
    (await row(env, "SELECT spent_micro FROM keys")).spent_micro,
    7000
  );
  const log = JSON.parse(env.LOGS.objects.get(kept.log));
  assert.equal(log.request.messages[0].content, "Draw a dragon");
  assert.match(log.reply, /A dragon\./);
  assert.ok(!JSON.stringify(log).includes("real-anthropic"));
  assert.ok(!JSON.stringify(log).includes(key));
});

test("a stream of chat completions is asked for its token count, and charged", async () => {
  const env = makeEnv();
  const key = await withKey(env);
  const calls = upstream(
    'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: {"choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":1000}}\n\ndata: [DONE]\n\n',
    { type: "text/event-stream" }
  );
  const { text } = await call(env, "/openai/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: "gpt-6.1-terra",
      stream: true,
      messages: [{ role: "user", content: "hello" }],
    }),
  });
  assert.match(text, /\[DONE\]/);
  assert.equal(
    calls[0].init.headers.get("authorization"),
    "Bearer real-openai"
  );
  assert.deepEqual(JSON.parse(calls[0].init.body).stream_options, {
    include_usage: true,
  });
  // 1,000 in at $1 and 1,000 out at $5.
  assert.equal(
    (await row(env, "SELECT cost_micro FROM requests")).cost_micro,
    6000
  );
});

test("Gemini takes the key in the address, and the model from the path", async () => {
  const env = makeEnv();
  const key = await withKey(env);
  const calls = upstream({
    usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 1000 },
  });
  await call(
    env,
    `/google/v1beta/models/gemini-4-neon:generateContent?key=${key}&alt=json`,
    {
      method: "POST",
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "a rig" }] }],
      }),
    }
  );
  assert.equal(
    calls[0].url,
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-4-neon:generateContent?alt=json"
  );
  assert.equal(calls[0].init.headers.get("x-goog-api-key"), "real-google");
  const kept = await row(env, "SELECT * FROM requests");
  assert.equal(kept.model, "gemini-4-neon");
  assert.equal(kept.cost_micro, 3000 + 15000);
});

test("a wrong key, a revoked key and a spent key are refused before the provider", async () => {
  const env = makeEnv();
  const key = await withKey(env);
  const calls = upstream({});
  const post = (headers) =>
    call(env, "/deepseek/chat/completions", {
      method: "POST",
      headers,
      body: JSON.stringify({ model: "deepseek-flash", messages: [] }),
    });
  assert.equal((await post({})).response.status, 401);
  assert.equal(
    (await post({ authorization: "Bearer aw_nope" })).response.status,
    401
  );
  assert.equal(
    (await post({ authorization: "Bearer real-deepseek" })).response.status,
    401
  );
  await env.DB.prepare("UPDATE keys SET spent_micro = limit_micro").run();
  const spent = await post({ authorization: `Bearer ${key}` });
  assert.equal(spent.response.status, 402);
  assert.match(spent.text, /used all of its credits/);
  await env.DB.prepare("UPDATE keys SET spent_micro = 0, revoked_at = 1").run();
  assert.equal(
    (await post({ authorization: `Bearer ${key}` })).response.status,
    401
  );
  assert.equal(calls.length, 0);
});

test("only the addresses that are counted are open, and nothing is open without the store", async () => {
  const env = makeEnv();
  const key = await withKey(env);
  const calls = upstream({});
  const post = (path, with_ = env) =>
    call(with_, path, {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: "{}",
    });
  assert.equal(
    (await post("/openai/v1/images/generations")).response.status,
    404
  );
  assert.equal(
    (await post("/anthropic/v1/messages/batches")).response.status,
    404
  );
  assert.equal((await post("/openai/v1/../v1/files")).response.status, 404);
  assert.equal((await post("/constructor/v1/messages")).response.status, 404);
  assert.equal(
    (
      await call(env, "/openai/v1/responses", {
        method: "POST",
        headers: { authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: "gpt-6-luna", background: true }),
      })
    ).response.status,
    400
  );
  assert.equal(calls.length, 0);
  assert.equal(
    (await post("/openai/v1/responses", { ...env, LOGS: undefined })).response
      .status,
    503
  );
  assert.equal(
    (await post("/openai/v1/responses", { ...env, OPENAI_API_KEY: "" }))
      .response.status,
    503
  );
  assert.equal(
    (await post("/openai/v1/responses", { ...env, DB: undefined })).response
      .status,
    503
  );
  assert.equal(calls.length, 0);
});

test("a reply that failed is stored and costs nothing, and counting tokens is free", async () => {
  const env = makeEnv();
  const key = await withKey(env);
  upstream({ error: { message: "overloaded" } }, { status: 529 });
  const failed = await call(env, "/anthropic/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key },
    body: JSON.stringify({ model: "claude-fable-5-2", messages: [] }),
  });
  assert.equal(failed.response.status, 529);
  upstream({ input_tokens: 9 });
  await call(env, "/anthropic/v1/messages/count_tokens", {
    method: "POST",
    headers: { "x-api-key": key },
    body: JSON.stringify({ model: "claude-fable-5-2", messages: [] }),
  });
  const rows = (
    await env.DB.prepare("SELECT * FROM requests ORDER BY status").all()
  ).results;
  assert.equal(rows.length, 2);
  assert.deepEqual(
    rows.map((r) => r.cost_micro),
    [0, 0]
  );
  assert.equal((await row(env, "SELECT spent_micro FROM keys")).spent_micro, 0);
});

test("a reply that went well with no token count is charged by its size, and shows as not priced", async () => {
  const env = makeEnv();
  const key = await withKey(env);
  upstream({ choices: [] });
  const body = JSON.stringify({ model: "gpt-6-luna", messages: [] });
  await call(env, "/openai/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body,
  });
  const kept = await row(env, "SELECT * FROM requests");
  assert.equal(kept.priced, 0);
  // Two bytes for a token, at the output price of $0.50 for a million.
  const tokens = Math.ceil((body.length + '{"choices":[]}'.length) / 2);
  assert.equal(kept.cost_micro, Math.ceil(tokens * 0.5));
  assert.equal(
    (await row(env, "SELECT spent_micro FROM keys")).spent_micro,
    kept.cost_micro
  );
});

test("a reply longer than the log keeps is still charged by its token count", async () => {
  const env = makeEnv();
  const key = await withKey(env);
  // A stream of 9 MB of chunks, with the count in its last line.
  const chunk = `data: {"choices":[{"delta":{"content":"${"x".repeat(1000)}"}}]}\n\n`;
  upstream(
    chunk.repeat(9000) +
      'data: {"choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":1000}}\n\ndata: [DONE]\n\n',
    { type: "text/event-stream" }
  );
  await call(env, "/openai/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: "gpt-6.1-terra",
      stream: true,
      messages: [],
    }),
  });
  let kept = await row(env, "SELECT * FROM requests");
  assert.equal(kept.cost_micro, 6000);
  assert.equal(kept.priced, 1);
  assert.equal(JSON.parse(env.LOGS.objects.get(kept.log)).reply_cut, true);

  // One JSON reply of 9 MB, with the count at its end.
  await env.DB.prepare("DELETE FROM requests").run();
  upstream(
    `{"content":[{"type":"text","text":"${"y".repeat(9_000_000)}"}],"usage":{"input_tokens":1000,"output_tokens":500}}`
  );
  await call(env, "/anthropic/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key },
    body: JSON.stringify({ model: "claude-sonnet-5-5", messages: [] }),
  });
  kept = await row(env, "SELECT * FROM requests");
  assert.equal(kept.cost_micro, 7000);
  assert.equal(kept.priced, 1);
});

// The Gumroad sign-in of the Worker, then GitHub's list of accepted issues.
async function signInAs(env, option, { uid = "u_1", issues = [] } = {}) {
  const started = await worker.fetch(
    new Request(`${ORIGIN}/apply?option=${option}`),
    { ...env, GUMROAD_CLIENT_ID: "id", GUMROAD_CLIENT_SECRET: "secret" }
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
    if (href.startsWith("https://api.github.com/")) return json(issues);
    throw new Error(`unexpected fetch ${href}`);
  };
  return worker.fetch(
    new Request(
      `${ORIGIN}/apply/callback?code=c&state=${encodeURIComponent(state)}`,
      {
        headers: { cookie: `apply_state=${state}` },
      }
    ),
    { ...env, GUMROAD_CLIENT_ID: "id", GUMROAD_CLIENT_SECRET: "secret" }
  );
}

const application = (uid, labels, email = "ada@example.com") => ({
  number: 12,
  body: `**Gumroad user ID:** \`${uid}\`\n**Email:** \`${email}\`\n\n## Pitch`,
  labels: labels.map((name) => ({ name })),
});

test("a grant is accounts: an accepted creator sees Claude, Codex, the extra and the training, and no key", async () => {
  const env = makeEnv();
  const nothing = await signInAs(env, "grant", { issues: [] });
  assert.equal(nothing.status, 200);
  assert.match(await nothing.text(), /Nothing yet\./);

  const page = await signInAs(env, "grant", {
    issues: [application("u_1", ["accepted"], "invited@example.com")],
  });
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /You're in, Ada\./);
  assert.match(html, /up to \$2,000 of AI a month/);
  // The invites go to the address on their application, not a newer one.
  assert.match(html, /We invite invited@example\.com to our Claude team/);
  assert.match(html, /<strong>Codex\.<\/strong>/);
  assert.match(html, /<strong>More when you run out\.<\/strong>/);
  assert.match(html, /<strong>Training\.<\/strong> A session every week/);
  assert.doesNotMatch(html, /aw_|API|BASE_URL|The key/);
  assert.equal(await row(env, "SELECT * FROM keys"), null);

  // The amount is the app's setting.
  const more = await signInAs(
    { ...env, GRANT_MONTHLY_DOLLARS: "3500" },
    "grant",
    { issues: [application("u_1", ["accepted"])] }
  );
  assert.match(await more.text(), /up to \$3,500 a month in all/);
});

test("the grant page needs no key store, and the old /key link shows it too", async () => {
  const env = makeEnv();
  delete env.DB;
  delete env.LOGS;
  for (const option of ["grant", "key"]) {
    const page = await signInAs(env, option, {
      issues: [application("u_1", ["accepted"])],
    });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<strong>Claude\.<\/strong>/);
  }
});

test("with the key label too, a creator also sees their key and that we keep everything", async () => {
  const env = makeEnv();
  // Another artist's accepted pitch that quotes this one's ID gives nothing.
  const quoting = application("someone_else", ["accepted", "key"]);
  quoting.body += "\n\n> **Gumroad user ID:** `u_1`";
  const none = await signInAs(env, "key", { issues: [quoting] });
  assert.match(await none.text(), /Nothing yet\./);
  assert.equal(await row(env, "SELECT * FROM keys"), null);

  const yes = await signInAs(env, "key", {
    issues: [application("u_1", ["accepted", "key"])],
  });
  const html = await yes.text();
  const key = await keyFor("u_1", 1, env.SESSION_SECRET);
  assert.match(html, /<strong>Claude\.<\/strong>/);
  assert.ok(html.includes(key));
  assert.match(html, /\$10,000/);
  assert.match(
    html,
    /Everything you send with this key, and every reply, is stored\./
  );
  assert.match(html, /ANTHROPIC_BASE_URL=https:\/\/antiwork\.com\/anthropic/);
  const kept = await row(env, "SELECT * FROM keys");
  assert.equal(kept.limit_micro, 10_000 * 1_000_000);
  assert.equal(kept.issue, 12);

  // The next stage raises the limit of the same key.
  const more = await signInAs(env, "key", {
    issues: [application("u_1", ["accepted", "key", "stage-1m"])],
  });
  assert.ok((await more.text()).includes(key));
  assert.equal(
    (await row(env, "SELECT limit_micro FROM keys")).limit_micro,
    1_000_000 * 1_000_000
  );

  // Without the key label the key stops, and the accounts stay.
  const accounts = await signInAs(env, "key", {
    issues: [application("u_1", ["accepted"])],
  });
  const left = await accounts.text();
  assert.match(left, /<strong>Claude\.<\/strong>/);
  assert.ok(!left.includes(key));
  assert.notEqual(
    (await row(env, "SELECT revoked_at FROM keys")).revoked_at,
    null
  );

  // The label back brings the same key back; no longer accepted stops it.
  await signInAs(env, "key", {
    issues: [application("u_1", ["accepted", "key"])],
  });
  assert.equal(
    (await row(env, "SELECT revoked_at FROM keys")).revoked_at,
    null
  );
  await signInAs(env, "key", { issues: [] });
  assert.notEqual(
    (await row(env, "SELECT revoked_at FROM keys")).revoked_at,
    null
  );
});

test("the key lists only the providers that have our key", async () => {
  const env = makeEnv();
  delete env.GOOGLE_API_KEY;
  delete env.DEEPSEEK_API_KEY;
  const page = await signInAs(env, "key", {
    issues: [application("u_1", ["accepted", "key"])],
  });
  const html = await page.text();
  assert.match(html, /of credits on your key, for Claude and GPT\./);
  assert.match(html, /ANTHROPIC_BASE_URL=/);
  assert.match(html, /OPENAI_BASE_URL=/);
  assert.doesNotMatch(html, /GEMINI|DEEPSEEK|Gemini|DeepSeek/);

  // With no provider open there is no key to show yet; the accounts are.
  delete env.ANTHROPIC_API_KEY;
  delete env.OPENAI_API_KEY;
  const closed = await signInAs(env, "key", {
    issues: [application("u_1", ["accepted", "key"])],
  });
  const waiting = await closed.text();
  assert.equal(closed.status, 200);
  assert.match(waiting, /Keys are not open yet/);
  assert.match(waiting, /<strong>Claude\.<\/strong>/);
  assert.doesNotMatch(waiting, /aw_/);
});

test("the overview is for the listed accounts only, and shows the calls with their words", async () => {
  const env = makeEnv();
  const key = await withKey(env);
  upstream({ usage: { input_tokens: 1000, output_tokens: 500 } });
  await call(env, "/anthropic/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key },
    body: JSON.stringify({
      model: "claude-sonnet-5-5",
      messages: [{ role: "user", content: "Draw a <b>dragon</b>" }],
    }),
  });

  const stranger = await signInAs(env, "admin", { uid: "u_1" });
  assert.equal(stranger.status, 404);
  const anonymous = await call(env, "/admin");
  assert.equal(anonymous.response.status, 302);
  assert.match(
    anonymous.response.headers.get("location"),
    /\/apply\?option=admin$/
  );
  const forged = await sign(
    { uid: "u_1", admin: true, exp: Math.floor(Date.now() / 1000) + 60 },
    env.SESSION_SECRET
  );
  assert.equal(
    (
      await call(env, "/admin", {
        headers: { cookie: `apply_admin=${forged}` },
      })
    ).response.status,
    302
  );

  const boss = await signInAs(env, "admin", { uid: "boss" });
  assert.equal(boss.status, 302);
  assert.equal(boss.headers.get("location"), "/admin");
  const cookie = boss.headers.get("set-cookie").split(";")[0];
  assert.match(
    boss.headers.get("set-cookie"),
    /HttpOnly; Secure; SameSite=Lax/
  );
  const overview = await call(env, "/admin", { headers: { cookie } });
  assert.equal(overview.response.status, 200);
  assert.match(overview.text, /Ada/);
  assert.match(overview.text, /claude-sonnet-5-5/);
  assert.match(overview.text, /Draw a &lt;b&gt;dragon&lt;\/b&gt;/);
  assert.match(overview.text, /\$0\.01/);
  const id = (await row(env, "SELECT id FROM requests")).id;
  const one = await call(env, `/admin/log/${id}`, { headers: { cookie } });
  assert.match(one.text, /Draw a &lt;b&gt;dragon&lt;\/b&gt;/);
  assert.equal(
    (await call(env, "/admin/log/nope", { headers: { cookie } })).response
      .status,
    404
  );
});

test("a label taken off stops the key at the next look, and a new stage raises its limit", async () => {
  const env = makeEnv();
  const key = await withKey(env);
  const github = (labels, status = 200) => {
    const calls = [];
    globalThis.fetch = async (url) => {
      calls.push(String(url));
      if (String(url).startsWith("https://api.github.com/")) {
        return new Response(
          JSON.stringify({ labels: labels.map((name) => ({ name })) }),
          { status }
        );
      }
      return new Response(
        JSON.stringify({ usage: { prompt_tokens: 1, completion_tokens: 1 } })
      );
    };
    return calls;
  };
  const post = () =>
    call(env, "/deepseek/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: "deepseek-flash", messages: [] }),
    });
  const old = (minutes) =>
    env.DB.prepare("UPDATE keys SET checked_at = ?")
      .bind(Date.now() - minutes * 60 * 1000)
      .run();

  // A fresh look asks GitHub nothing.
  let calls = github(["accepted", "key"]);
  assert.equal((await post()).response.status, 200);
  assert.ok(!calls.some((url) => url.includes("api.github.com")));

  // After five minutes it looks at the issue of the key, and takes the new stage.
  await old(6);
  calls = github(["accepted", "key", "stage-1m"]);
  assert.equal((await post()).response.status, 200);
  assert.ok(
    calls.includes(
      "https://api.github.com/repos/antiwork/artist-applications/issues/7"
    )
  );
  assert.equal(
    (await row(env, "SELECT limit_micro FROM keys")).limit_micro,
    1_000_000 * 1_000_000
  );

  // GitHub down: the last look holds for an hour, then the key waits.
  await old(6);
  github([], 500);
  assert.equal((await post()).response.status, 200);
  await old(61);
  calls = github([], 500);
  assert.equal((await post()).response.status, 503);
  assert.ok(!calls.includes("https://api.deepseek.com/chat/completions"));

  // The key label is gone: the key stops, with no visit of the artist.
  calls = github(["accepted"]);
  assert.equal((await post()).response.status, 401);
  assert.ok(!calls.includes("https://api.deepseek.com/chat/completions"));
  assert.notEqual(
    (await row(env, "SELECT revoked_at FROM keys")).revoked_at,
    null
  );

  // Put back, it works again.
  await old(6);
  github(["accepted", "key"]);
  assert.equal((await post()).response.status, 200);
  assert.equal(typeof fresh, "function");
});
