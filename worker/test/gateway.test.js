import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import worker, { sign } from "../index.js";
import {
  costOf,
  firstWords,
  issueKey,
  keyFor,
  longWrites,
  priceOf,
  spentThisMonth,
  tierOf,
  usageOf,
  usedOf,
} from "../gateway.js";
import { keyDollars, setGrant } from "../grants.js";
import { d1, signInAs } from "./helpers.js";

const ORIGIN = "https://antiwork.com";
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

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

// A creator whose grant runs and has a key with a limit of `limit` dollars.
async function withKey(env, limit = 10_000, kind = "usage") {
  const grant = await setGrant(
    artist.uid,
    {
      kind,
      name: artist.name,
      email: artist.email,
      issue: 7,
      status: "accepted",
      key_dollars: limit,
    },
    env
  );
  return (await issueKey(grant, env)).key;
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

// Sets what the key has spent, in dollars, all of it this month.
const spend = (env, dollars) =>
  env.DB.prepare(
    "UPDATE keys SET spent_micro = ?1, month = ?2, month_micro = ?1"
  )
    .bind(dollars * 1_000_000, new Date().toISOString().slice(0, 7))
    .run();

test("a key works while its grant runs, and key_dollars is its limit", () => {
  assert.equal(keyDollars(null), 0);
  // A grant is accounts: one with no key_dollars has no key.
  assert.equal(keyDollars({ status: "accepted", key_dollars: 0 }), 0);
  assert.equal(keyDollars({ status: "applied", key_dollars: 10_000 }), 0);
  assert.equal(keyDollars({ status: "ended", key_dollars: 10_000 }), 0);
  assert.equal(keyDollars({ status: "accepted", key_dollars: 10_000 }), 10_000);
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

test("a wrong key, a spent key and the key of a grant that ended are refused before the provider", async () => {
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
  await spend(env, 10_000);
  const spent = await post({ authorization: `Bearer ${key}` });
  assert.equal(spent.response.status, 402);
  assert.match(spent.text, /"This Antiwork key has used all of its credits\."/);
  await spend(env, 0);
  await setGrant(artist.uid, { status: "ended" }, env);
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

const signIn = (env, option, who) => signInAs(worker, env, option, who);

test("with key_dollars on their grant, a creator also sees their key and that we keep everything", async () => {
  const env = makeEnv();
  // A grant with no key_dollars is accounts only.
  await setGrant("u_1", { status: "accepted", email: "ada@example.com" }, env);
  const plain = await (await signIn(env, "grant")).text();
  assert.match(plain, /<strong>Claude\.<\/strong>/);
  assert.doesNotMatch(plain, /aw_|API|BASE_URL|The key/);
  assert.equal(await row(env, "SELECT * FROM keys"), null);

  await setGrant("u_1", { key_dollars: 10_000, issue: 12 }, env);
  const html = await (await signIn(env, "key")).text();
  const key = await keyFor("u_1", 1, env.SESSION_SECRET);
  assert.match(html, /<strong>Claude\.<\/strong>/);
  assert.ok(html.includes(key));
  assert.match(html, /\$10,000/);
  assert.match(
    html,
    /Everything you send with this key, and every reply, is stored\./
  );
  assert.match(html, /ANTHROPIC_BASE_URL=https:\/\/antiwork\.com\/anthropic/);
  assert.notEqual(await row(env, "SELECT * FROM keys"), null);

  // More key_dollars is a higher limit on the same key.
  await setGrant("u_1", { key_dollars: 1_000_000 }, env);
  const more = await (await signIn(env, "key")).text();
  assert.ok(more.includes(key));
  assert.match(more, /\$1,000,000/);

  // Someone else's grant is not theirs.
  const other = await (await signIn(env, "key", { uid: "u_2" })).text();
  assert.match(other, /Nothing yet\./);
  assert.ok(!other.includes(key));

  // No key_dollars: the key is off the page, and the accounts stay.
  await setGrant("u_1", { key_dollars: 0 }, env);
  const left = await (await signIn(env, "key")).text();
  assert.match(left, /<strong>Claude\.<\/strong>/);
  assert.ok(!left.includes(key));
});

test("the key lists only the providers that have our key", async () => {
  const env = makeEnv();
  await setGrant("u_1", { status: "accepted", key_dollars: 10_000 }, env);
  delete env.GOOGLE_API_KEY;
  delete env.DEEPSEEK_API_KEY;
  const html = await (await signIn(env, "key")).text();
  assert.match(
    html,
    /<strong>\$10,000<\/strong><br><span class="muted">of credits on your key, for Claude and GPT models\. They are once, not each month\. \$0\.00 used\./
  );
  assert.match(html, /ANTHROPIC_BASE_URL=/);
  assert.match(html, /OPENAI_BASE_URL=/);
  assert.doesNotMatch(html, /GEMINI|DEEPSEEK|Gemini|DeepSeek/);

  // With no provider open there is no key to show yet; the accounts are.
  delete env.ANTHROPIC_API_KEY;
  delete env.OPENAI_API_KEY;
  const closed = await signIn(env, "key");
  const waiting = await closed.text();
  assert.equal(closed.status, 200);
  assert.match(waiting, /Keys are not open yet/);
  assert.match(waiting, /<strong>Claude\.<\/strong>/);
  assert.doesNotMatch(waiting, /aw_/);
});

test("the overview is for the listed accounts only, and shows the grants and the calls with their words", async () => {
  const env = makeEnv();
  const key = await withKey(env);
  await setGrant(
    "u_2",
    { name: "Grace <i>", email: "grace@example.com", status: "accepted" },
    env
  );
  upstream({ usage: { input_tokens: 1000, output_tokens: 500 } });
  await call(env, "/anthropic/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key },
    body: JSON.stringify({
      model: "claude-sonnet-5-5",
      messages: [{ role: "user", content: "Draw a <b>dragon</b>" }],
    }),
  });

  const stranger = await signIn(env, "admin", { uid: "u_1" });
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

  const boss = await signIn(env, "admin", { uid: "boss" });
  assert.equal(boss.status, 302);
  assert.equal(boss.headers.get("location"), "/admin");
  const cookie = boss.headers.get("set-cookie").split(";")[0];
  assert.match(
    boss.headers.get("set-cookie"),
    /HttpOnly; Secure; SameSite=Lax/
  );
  const overview = await call(env, "/admin", { headers: { cookie } });
  assert.equal(overview.response.status, 200);
  // The grants, with what is left to do for each.
  assert.match(overview.text, /<h1>Grants<\/h1>/);
  assert.match(overview.text, /Grace &lt;i&gt;/);
  assert.match(
    overview.text,
    /invite grace@example\.com to the Claude team, then set claude to invited/
  );
  // The keys and their calls.
  assert.match(overview.text, /Ada/);
  assert.match(overview.text, /issues\/7">#7<\/a>/);
  assert.match(overview.text, /claude-sonnet-5-5/);
  assert.match(overview.text, /Draw a &lt;b&gt;dragon&lt;\/b&gt;/);
  assert.match(overview.text, /\$0\.01/);
  assert.match(overview.text, /<td class="n">\$10,000 once<\/td>/);
  assert.doesNotMatch(overview.text, /stopped/);
  const id = (await row(env, "SELECT id FROM requests")).id;
  const one = await call(env, `/admin/log/${id}`, { headers: { cookie } });
  assert.match(one.text, /Draw a &lt;b&gt;dragon&lt;\/b&gt;/);
  assert.equal(
    (await call(env, "/admin/log/nope", { headers: { cookie } })).response
      .status,
    404
  );

  // The limit of a $200 grant's key is for each month.
  await setGrant("u_1", { kind: "plans", key_dollars: 50 }, env);
  const plans = await call(env, "/admin", { headers: { cookie } });
  assert.match(plans.text, /<td class="n">\$50\.00 a month<\/td>/);

  // A key whose grant has ended shows as stopped.
  await setGrant("u_1", { status: "ended" }, env);
  const after = await call(env, "/admin", { headers: { cookie } });
  assert.match(after.text, /stopped/);
});

test("with no key given out, the overview is the grants alone", async () => {
  const env = makeEnv();
  await setGrant("u_2", { email: "grace@example.com" }, env);
  const boss = await signIn(env, "admin", { uid: "boss" });
  const cookie = boss.headers.get("set-cookie").split(";")[0];
  const overview = await call(env, "/admin", { headers: { cookie } });
  assert.equal(overview.response.status, 200);
  assert.match(overview.text, /<h1>Grants<\/h1>/);
  assert.match(overview.text, /grace@example\.com/);
  assert.match(overview.text, /decide on the pitch/);
  assert.doesNotMatch(overview.text, /<h2>Keys<\/h2>|<h2>Models<\/h2>/);
});

test("a change to a grant holds at the next call through its key", async () => {
  const env = makeEnv();
  const key = await withKey(env, 1);
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return new Response(
      JSON.stringify({ usage: { prompt_tokens: 1, completion_tokens: 1 } })
    );
  };
  const post = () =>
    call(env, "/deepseek/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: "deepseek-flash", messages: [] }),
    });
  assert.equal((await post()).response.status, 200);
  // Nothing but the provider is asked: the grant is in our own database.
  assert.deepEqual(calls, ["https://api.deepseek.com/chat/completions"]);

  // Spent to the limit of $1, the key stops. More key_dollars and it goes on.
  await spend(env, 1);
  assert.equal((await post()).response.status, 402);
  await setGrant(artist.uid, { key_dollars: 50 }, env);
  assert.equal((await post()).response.status, 200);

  // No key_dollars, a grant that ended, a grant not yet said yes to: the key
  // stops, with no visit of the creator.
  for (const change of [
    { key_dollars: 0 },
    { key_dollars: 50, status: "ended" },
    { status: "applied" },
  ]) {
    await setGrant(artist.uid, change, env);
    assert.equal((await post()).response.status, 401);
  }
  assert.equal(calls.length, 2);

  // Running again, the same key works again.
  await setGrant(artist.uid, { status: "accepted" }, env);
  assert.equal((await post()).response.status, 200);
});

test("the key of a $200 grant has a limit for each month, and the key of a $2,000 grant has one that is given once", async (t) => {
  for (const [kind, words] of [
    [
      "plans",
      /used all of its credits for this month\. They start again on the 1st\./,
    ],
    ["usage", /"This Antiwork key has used all of its credits\."/],
  ]) {
    t.mock.timers.enable({
      apis: ["Date"],
      now: Date.parse("2026-12-31T23:58:00Z"),
    });
    const env = { ...makeEnv(), OPENROUTER_API_KEY: "real-openrouter" };
    const key = await withKey(env, 1, kind);
    const post = () => ask(env, key, { model: "deepseek/deepseek-v4-pro" });
    upstream({ usage: { cost: 0.7 } });
    assert.equal((await post()).response.status, 200, kind);
    assert.equal((await post()).response.status, 200, kind);
    const spent = await post();
    assert.equal(spent.response.status, 402, kind);
    assert.match(spent.text, words);
    let kept = await row(env, "SELECT * FROM keys");
    assert.equal(kept.month, "2026-12");
    assert.equal(kept.month_micro, 1_400_000);
    assert.equal(spentThisMonth(kept), 1_400_000);
    assert.equal(usedOf({ ...kept, kind }), 1_400_000);

    // On the 1st the month's count starts again, and the total goes on.
    t.mock.timers.setTime(Date.parse("2027-01-01T00:00:00Z"));
    assert.equal(spentThisMonth(kept), 0);
    assert.equal(usedOf({ ...kept, kind }), kind === "plans" ? 0 : 1_400_000);
    if (kind === "usage") {
      assert.equal((await post()).response.status, 402);
      // More credits are a higher key_dollars.
      await setGrant(artist.uid, { key_dollars: 2 }, env);
    }
    assert.equal((await post()).response.status, 200, kind);
    kept = await row(env, "SELECT * FROM keys");
    assert.equal(kept.month, "2027-01");
    assert.equal(kept.month_micro, 700_000);
    assert.equal(kept.spent_micro, 2_100_000);
    t.mock.timers.reset();
  }
});

test("a call that ends in the next month is in the total, and not in that month", async (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-31T23:59:59Z"),
  });
  const env = makeEnv();
  const key = await withKey(env, 1);
  const answers = [];
  globalThis.fetch = () => new Promise((resolve) => answers.push(resolve));
  const post = () =>
    call(env, "/anthropic/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key },
      body: JSON.stringify({ model: "claude-sonnet-5-5", messages: [] }),
    });
  const asked = async (n) => {
    while (answers.length < n) await new Promise((next) => setImmediate(next));
  };
  const answer = (n, input_tokens) =>
    answers[n](
      new Response(
        JSON.stringify({ usage: { input_tokens, output_tokens: 0 } })
      )
    );
  const late = post();
  await asked(1);
  t.mock.timers.setTime(Date.parse("2027-01-01T00:00:01Z"));
  const next = post();
  await asked(2);
  answer(1, 1000);
  await next;
  answer(0, 50_000);
  await late;
  const kept = await row(env, "SELECT * FROM keys");
  assert.equal(kept.month, "2027-01");
  assert.equal(kept.month_micro, 2000);
  assert.equal(kept.spent_micro, 102_000);
});

// A call to OpenRouter's addresses, with chat completions unless `path` says
// another.
function ask(env, key, body, path = "chat/completions") {
  return call(env, `/openrouter/v1/${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}` },
    body: JSON.stringify({
      messages: [{ role: "user", content: "a song about bees" }],
      ...body,
    }),
  });
}

test("the key of a $200 grant opens DeepSeek and Google models, and no other provider", async () => {
  const env = { ...makeEnv(), OPENROUTER_API_KEY: "real-openrouter" };
  const key = await withKey(env, 50, "plans");
  const calls = upstream({
    choices: [{ message: { content: "Bzz." } }],
    usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0.0012341 },
  });
  // We have a key at each of these. The privacy page says that every call of a
  // $200 grant's key goes through OpenRouter.
  for (const path of [
    "/anthropic/v1/messages",
    "/openai/v1/responses",
    "/google/v1beta/models/gemini-4-neon:generateContent",
    "/deepseek/chat/completions",
  ]) {
    const refused = await call(env, path, {
      method: "POST",
      headers: { authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: "gpt-6-luna", messages: [] }),
    });
    assert.equal(refused.response.status, 403, path);
    assert.match(
      refused.text,
      /for DeepSeek and Google models, at https:\/\/antiwork\.com\/openrouter\./
    );
  }
  assert.equal(calls.length, 0);

  const { response, text } = await ask(env, key, {
    model: "deepseek/deepseek-v4-pro",
    provider: { sort: "price", data_collection: "allow" },
  });
  assert.equal(response.status, 200);
  assert.match(text, /Bzz\./);
  assert.equal(calls[0].url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(
    calls[0].init.headers.get("authorization"),
    "Bearer real-openrouter"
  );
  // Whatever they ask for, it goes to no company that collects it.
  assert.deepEqual(JSON.parse(calls[0].init.body).provider, {
    sort: "price",
    data_collection: "deny",
  });

  // It is charged what OpenRouter says it cost, rounded up.
  const kept = await row(env, "SELECT * FROM requests");
  assert.equal(kept.provider, "openrouter");
  assert.equal(kept.model, "deepseek/deepseek-v4-pro");
  assert.equal(kept.cost_micro, 1235);
  assert.equal(kept.priced, 1);
  assert.equal(kept.input_tokens, 100);
  assert.equal(kept.first_words, "a song about bees");
  assert.equal(
    (await row(env, "SELECT month_micro FROM keys")).month_micro,
    1235
  );
  assert.ok(![...env.LOGS.objects.values()].join().includes("real-openrouter"));

  // The key of a $2,000 grant opens it too, next to the others.
  await setGrant(artist.uid, { kind: "usage" }, env);
  const other = await ask(env, key, { model: "google/gemini-3.8-flash" });
  assert.equal(other.response.status, 200);
});

test("at OpenRouter a key opens only DeepSeek and Google models by name, and none that makes video", async () => {
  const env = { ...makeEnv(), OPENROUTER_API_KEY: "real-openrouter" };
  const key = await withKey(env, 50, "plans");
  const calls = upstream({ usage: { cost: 0 } });
  for (const body of [
    { model: "anthropic/claude-opus-5.5" },
    { model: "openai/gpt-6-luna" },
    { model: "openrouter/auto" },
    { model: "claude-haiku-4-5" },
    { model: "deepseek/deepseek-v4-pro@preset/ours" },
    { model: "google/veo-3.1" },
    { model: "google/gemini-omni-1.2-flash" },
    { model: "~google/gemini-omni-latest" },
    // With no name, OpenRouter picks one. With a list, it falls back along it.
    {},
    { models: [] },
    { models: ["google/gemini-3.8-flash", "openai/gpt-6-luna"] },
    { model: "google/gemini-3.8-flash", models: ["anthropic/claude-opus-5.5"] },
    { model: ["google/gemini-3.8-flash", "openai/gpt-6-luna"] },
    { model: [["google/gemini-3.8-flash"]] },
    { model: { toString: "google/x" } },
    {
      model: "google/gemini-3.8-flash",
      fallbacks: [{ model: "anthropic/claude-opus-5.5" }],
    },
    { model: "google/gemini-3.8-flash", fallbacks: [{}] },
    { model: "google/gemini-3.8-flash", fallbacks: "default" },
  ]) {
    for (const path of ["chat/completions", "responses", "messages"]) {
      const refused = await ask(env, key, body, path);
      assert.equal(refused.response.status, 404, JSON.stringify(body));
      assert.match(refused.text, /opens DeepSeek and Google models here/);
    }
  }
  assert.equal(calls.length, 0);

  for (const body of [
    { model: "deepseek/deepseek-v4.1-flash" },
    { model: "google/gemini-nano-banana-3" },
    { model: "google/lyria-4" },
    { model: "~google/gemini-pro-latest" },
    { model: "deepseek/deepseek-v4-pro:nitro" },
    { models: ["google/gemini-3.8-flash", "deepseek/deepseek-v4-pro"] },
    {
      model: "google/gemini-3.8-flash",
      fallbacks: [{ model: "deepseek/deepseek-v4-pro" }],
    },
  ]) {
    const opened = await ask(env, key, body);
    assert.equal(opened.response.status, 200, JSON.stringify(body));
  }
  assert.equal(calls.length, 7);
  // The other addresses of OpenRouter stay closed.
  for (const path of ["videos", "embeddings", "keys", "generation"]) {
    const refused = await ask(env, key, { model: "google/veo-3.1" }, path);
    assert.equal(refused.response.status, 404, path);
    assert.match(refused.text, /This address is not open/);
  }
  assert.equal(calls.length, 7);
});

test("the tools of OpenRouter that call another model or run a shell are closed", async () => {
  const env = { ...makeEnv(), OPENROUTER_API_KEY: "real-openrouter" };
  const key = await withKey(env, 50, "plans");
  const calls = upstream({ usage: { cost: 0.001 } });
  const model = "deepseek/deepseek-v4.1-flash";
  const paths = ["chat/completions", "responses", "messages"];

  for (const [name, body] of [
    // OpenRouter runs each of these on a model of another maker, or on our
    // account.
    ...[
      "openrouter:advisor",
      "advisor_20260301",
      "openrouter:subagent",
      "openrouter:fusion",
      "openrouter:image_generation",
      "image_generation",
      "openrouter:files",
      "openrouter:shell",
      "shell",
      "openrouter:bash",
      "openrouter:mcp",
      "openrouter:something_new",
      "OpenRouter:Advisor",
    ].map((type) => [type, { tools: [{ type }] }]),
    [
      "openrouter:advisor",
      {
        tools: [
          { type: "function", function: { name: "look" } },
          {
            type: "openrouter:advisor",
            parameters: { model: "openai/gpt-6-luna" },
          },
        ],
      },
    ],
    ["shell", { tools: { type: "shell" } }],
    [
      "openrouter:fusion",
      {
        input: [
          { role: "user", content: "hi" },
          {
            type: "additional_tools",
            tools: [{ type: "openrouter:fusion" }],
          },
        ],
      },
    ],
    [
      "openrouter:subagent",
      {
        tools: [
          {
            type: "namespace",
            name: "team",
            tools: [{ type: "openrouter:subagent" }],
          },
        ],
      },
    ],
    ["fusion", { plugins: [{ id: "web" }, { id: "fusion" }] }],
    ["auto-router", { plugins: [{ id: "auto-router" }] }],
    ["plugins", { plugins: [{}] }],
    ["preset", { preset: "@preset/ours" }],
  ]) {
    for (const path of paths) {
      const refused = await ask(env, key, { model, ...body }, path);
      const which = `${path} ${JSON.stringify(body)}`;
      assert.equal(refused.response.status, 400, which);
      assert.ok(
        JSON.parse(refused.text).error.message.includes(
          `does not open "${name}" here`
        ),
        which
      );
    }
  }
  assert.equal(calls.length, 0);

  // What the creator's own app runs is theirs, and so is a look at the web.
  const open = [
    { tools: [{ type: "function", function: { name: "shell" } }] },
    { tools: [{ name: "Bash", input_schema: { type: "object" } }] },
    { tools: [{ type: "custom", name: "advisor" }] },
    { tools: [{ type: "local_shell" }] },
    { tools: [{ type: "bash_20250124", name: "bash" }] },
    { tools: [{ type: "text_editor_20250124", name: "edit" }] },
    { tools: [{ type: "web_search_20250305", name: "web_search" }] },
    { tools: [{ type: "tool_search_tool_regex_20251119", name: "find" }] },
    { tools: [{ type: "openrouter:web_search" }] },
    { tools: [{ type: "openrouter:web_fetch" }] },
    { tools: [] },
    { tools: null, plugins: null, fallbacks: null, preset: null },
    { plugins: [{ id: "web" }, { id: "file-parser" }] },
    { input: "a song about bees" },
    { input: [{ role: "user", content: "hi" }, null] },
  ];
  for (const body of open) {
    for (const path of paths) {
      const opened = await ask(env, key, { model, ...body }, path);
      assert.equal(
        opened.response.status,
        200,
        `${path} ${JSON.stringify(body)}`
      );
    }
  }
  assert.equal(calls.length, open.length * paths.length);
});

test("the list of models has the ones a key opens, and needs a key", async () => {
  const env = { ...makeEnv(), OPENROUTER_API_KEY: "real-openrouter" };
  const key = await withKey(env, 50, "plans");
  const names = [
    "deepseek/deepseek-v4-pro",
    "anthropic/claude-opus-5.5",
    "google/gemini-3.8-flash",
    "google/veo-3.1",
    "openai/gpt-6-luna",
  ];
  const calls = upstream({ data: names.map((id) => ({ id, name: id })) });
  assert.equal((await call(env, "/openrouter/v1/models")).response.status, 401);
  assert.equal(calls.length, 0);
  const list = await call(env, "/openrouter/v1/models", {
    headers: { authorization: `Bearer ${key}` },
  });
  assert.equal(list.response.status, 200);
  assert.deepEqual(
    JSON.parse(list.text).data.map((model) => model.id),
    ["deepseek/deepseek-v4-pro", "google/gemini-3.8-flash"]
  );
  // Looking at the list costs nothing and is not a call.
  assert.equal(await row(env, "SELECT * FROM requests"), null);

  upstream({ error: { message: "down" } }, { status: 500 });
  const down = await call(env, "/openrouter/v1/models", {
    headers: { authorization: `Bearer ${key}` },
  });
  assert.equal(down.response.status, 500);
});

test("what OpenRouter says a call cost is read at each of its addresses, streamed or not", async () => {
  const env = { ...makeEnv(), OPENROUTER_API_KEY: "real-openrouter" };
  const key = await withKey(env, 50, "plans");
  const model = "deepseek/deepseek-v4-pro";
  const sse = (...events) =>
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  for (const [path, stream, reply] of [
    [
      "chat/completions",
      false,
      { usage: { prompt_tokens: 5, completion_tokens: 7, cost: 0.002 } },
    ],
    [
      "chat/completions",
      true,
      `: OPENROUTER PROCESSING\n\n${sse(
        { choices: [{ delta: { content: "hi" } }] },
        {
          choices: [],
          usage: { prompt_tokens: 5, completion_tokens: 7, cost: 0.002 },
        }
      )}data: [DONE]\n\n`,
    ],
    [
      "responses",
      true,
      sse({
        type: "response.completed",
        response: { usage: { input_tokens: 5, output_tokens: 7, cost: 0.002 } },
      }),
    ],
    [
      "messages",
      false,
      { usage: { input_tokens: 5, output_tokens: 7, cost: 0.002 } },
    ],
    [
      "messages",
      true,
      sse(
        {
          type: "message_start",
          message: { usage: { input_tokens: 5, output_tokens: 0 } },
        },
        {
          type: "message_delta",
          usage: { input_tokens: 5, output_tokens: 7, cost: 0.002 },
        }
      ),
    ],
  ]) {
    await env.DB.prepare("DELETE FROM requests").run();
    const calls = upstream(reply, {
      type: stream ? "text/event-stream" : "application/json",
    });
    await ask(env, key, { model, stream }, path);
    const kept = await row(env, "SELECT * FROM requests");
    const which = `${path} ${stream}`;
    assert.equal(kept.cost_micro, 2000, which);
    assert.equal(kept.priced, 1, which);
    assert.deepEqual([kept.input_tokens, kept.output_tokens], [5, 7], which);
    const sent = JSON.parse(calls[0].init.body);
    assert.equal(sent.provider.data_collection, "deny", which);
    assert.deepEqual(
      sent.stream_options,
      stream && path === "chat/completions"
        ? { include_usage: true }
        : undefined,
      which
    );
  }

  // On a provider key of our own, OpenRouter's cost is its fee, and the price
  // of the call is next to it.
  assert.equal(
    usageOf(
      "openrouter",
      JSON.stringify({
        usage: {
          cost: 0.001,
          is_byok: true,
          cost_details: { upstream_inference_cost: 0.02 },
        },
      }),
      false
    ).cost,
    0.021
  );
});

test("a reply of OpenRouter that does not say its cost has the maker's price", async () => {
  assert.deepEqual(
    priceOf("openrouter", "~google/gemini-3.8-flash"),
    priceOf("google", "gemini-3.8-flash")
  );
  assert.equal(priceOf("openrouter", "deepseek/deepseek-v4-pro").listed, true);
  const env = { ...makeEnv(), OPENROUTER_API_KEY: "real-openrouter" };
  const key = await withKey(env, 50, "plans");
  upstream({ usage: { prompt_tokens: 1000, completion_tokens: 1000 } });
  await ask(env, key, { model: "deepseek/deepseek-v4-pro" });
  const { input, output } = priceOf("deepseek", "deepseek-v4-pro");
  const kept = await row(env, "SELECT * FROM requests");
  assert.equal(kept.cost_micro, Math.ceil(1000 * input + 1000 * output));
  // A model that no list has costs the dearest of its maker, and shows so.
  await env.DB.prepare("DELETE FROM requests").run();
  await ask(env, key, { model: "deepseek/deepseek-v9" });
  const guess = await row(env, "SELECT * FROM requests");
  assert.ok(guess.cost_micro >= kept.cost_micro);
  assert.equal(guess.priced, 0);
});
