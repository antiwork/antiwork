// The pages for after a yes: what a creator's grant is and where it stands
// (their accounts, their key, the training), and the overview for Antiwork
// (the grants, and who spends what through the keys).
import { PROVIDERS, issueKey, spentThisMonth, usedOf } from "./gateway.js";
import { grantOf, keyDollars, monthlyDollars, todo } from "./grants.js";
import { store } from "./store.js";

const MICRO = 1_000_000;

export function money(micro) {
  const value = micro / MICRO;
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: value < 100 ? 2 : 0,
    maximumFractionDigits: value < 100 ? 2 : 0,
  })}`;
}

const whole = (dollars) => `$${Number(dollars).toLocaleString("en-US")}`;

function bar(spent, limit) {
  const percent = limit > 0 ? Math.min(100, (spent / limit) * 100) : 0;
  return `<div class="bar"><div style="width:${percent.toFixed(1)}%"></div></div>`;
}

// What the grant page says about a seat, by where it stands in the grant's
// row (grants.js).
const SEAT = {
  claude: {
    none: (email) =>
      `We'll invite ${email} to our Claude team. Look for it in your inbox.`,
    invited: (email) =>
      `We've invited ${email} to our Claude team. Accept the invite, then sign in at <a href="https://claude.ai">claude.ai</a>.`,
    active: (email) =>
      `You're on our Claude team. Sign in at <a href="https://claude.ai">claude.ai</a> with ${email}.`,
  },
  codex: {
    none: (email) =>
      `We'll invite ${email} to our ChatGPT workspace, which Codex comes with. Look for it in your inbox.`,
    invited: (email) =>
      `We've invited ${email} to our ChatGPT workspace, which Codex comes with. Accept the invite, then sign in at <a href="https://chatgpt.com">chatgpt.com</a>.`,
    active: (email) =>
      `You're in our ChatGPT workspace, which Codex comes with. Sign in at <a href="https://chatgpt.com">chatgpt.com</a> with ${email}.`,
  },
};

// A row that was written by hand can hold a state this page has no words for;
// it reads as not invited yet.
function seat(name, grant, email) {
  return (SEAT[name][grant[name]] || SEAT[name].none)(email);
}

// What each kind of grant is, in a sentence, and what to do when a seat runs
// out.
const KIND = {
  usage: {
    intro: (monthly) =>
      `Your grant is up to ${monthly} of AI a month. It is all accounts, so there is nothing to set up.`,
    limit: (monthly) =>
      `<strong>More when you run out.</strong> When you hit a limit on either one, keep going. It's covered, up to ${monthly} a month in all.`,
  },
  plans: {
    intro: (monthly) =>
      `Your grant is up to ${monthly} of AI a month: a seat on Claude, a seat on ChatGPT, and a key for DeepSeek and Google models.`,
    limit: () =>
      `<strong>When you hit a limit.</strong> It resets by itself. Until then, use the other seat, or DeepSeek and Google models.`,
  },
};

// After the Gumroad sign-in from /grant: what this creator has been given,
// and where each part stands. Every grant is a seat on our Claude team, one on
// our ChatGPT workspace (for Codex) and the training. A "usage" grant has more
// usage on both seats when they run out, and a key for the few who build with
// the API; a "plans" grant has a key for DeepSeek and Google models.
export async function grantPage(request, profile, env, ui) {
  if (!(await store(env))) {
    return ui.problem(
      "We couldn't check just now",
      "Try again in a minute.",
      env,
      503
    );
  }
  const grant = await grantOf(profile.uid, env);
  const e = ui.escapeHtml;
  const home = `<p><a href="${e(env.SITE_URL)}">Back to antiwork.com</a></p>`;
  if (grant && grant.status === "ended") {
    return ui.page(
      "Your grant",
      `<h1>Your grant has ended.</h1>
${home}`
    );
  }
  if (!grant || grant.status !== "accepted") {
    return ui.page(
      "Nothing yet",
      `<h1>Nothing yet.</h1><p>Your grant starts when we say yes to your pitch. We'll write to you.</p>
${home}`
    );
  }
  const email = e(grant.email || profile.email || "your Gumroad email");
  const name = grant.name || profile.name;
  const kind = KIND[grant.kind] || KIND.usage;
  const monthly = whole(monthlyDollars(grant.kind, env));
  return ui.page(
    "Your grant",
    `<h1>You're in${name ? `, ${e(name)}` : ""}.</h1>
<p>${kind.intro(monthly)}</p>
<p><strong>Claude.</strong> ${seat("claude", grant, email)}</p>
<p><strong>Codex.</strong> ${seat("codex", grant, email)}</p>
<p>${kind.limit(monthly)}</p>
<p><strong>Training.</strong> Every two weeks we host a training on how to use these tools. ${grant.training === "invited" ? "The invite is in your inbox." : "We'll email you the dates."}</p>
${await keySection(request, grant, env, ui)}
${home}`
  );
}

const PRE =
  "white-space:pre-wrap;word-break:break-all;font-size:14px;line-height:1.6;border:1px solid var(--line);border-radius:10px;padding:12px;background:var(--card);margin:8px 0 0";

// The part of the grant page about the key: what is used of it, the key, the
// addresses to use it at, and what to ask it for. A "plans" grant always has
// one, so its page says so while it is not there yet.
async function keySection(request, grant, env, ui) {
  const plans = grant.kind === "plans";
  if (!keyDollars(grant)) {
    return plans
      ? `<p><strong>DeepSeek and Google models.</strong> They come with a key. We're setting yours up, and it will be on this page.</p>`
      : "";
  }
  const open = openProviders(env, grant.kind);
  if (open.length === 0) {
    return `<p><strong>Your key.</strong> Keys are not open yet. Come back soon.</p>`;
  }
  const { row, key } = await issueKey(grant, env);
  const origin = new URL(request.url).origin;
  const e = ui.escapeHtml;
  const makers = listOf([
    ...new Set(open.flatMap((name) => SETUP[name].makers)),
  ]);
  const lines = open.flatMap((name) => [
    `${SETUP[name].base}=${origin}/${SETUP[name].path}`,
    `${SETUP[name].key}=${key}`,
  ]);
  const limit = whole(keyDollars(grant));
  const used = usedOf(row);
  return `<p><strong>${plans ? "DeepSeek and Google models." : "Your key."}</strong> Give the lines under your key to Claude Code or Codex, then ask for what you want, like a picture or a song.</p>
<div class="card"><strong>${plans ? `${limit} a month` : limit}</strong><br><span class="muted">${
    plans
      ? `on your key, for ${e(makers)} models. ${money(used)} used this month. It starts again on the 1st.`
      : `of credits on your key, for ${e(makers)} models. They are once, not each month. ${money(used)} used.`
  }</span>${bar(used, row.limit_micro)}</div>
<label for="key">Your key</label>
<textarea id="key" readonly style="min-height:0" rows="2">${e(key)}</textarea>
<p class="muted">Keep it to yourself. It works like a provider's own key, at ${open.length > 1 ? "these addresses" : "this address"}:</p>
<pre style="${PRE}">${e(lines.join("\n"))}</pre>
${open.includes("openrouter") ? modelList(origin, key, e) : ""}
<div class="card"><strong style="font-size:16px">We keep everything.</strong><br><span class="muted">Everything you send with this key, and every reply, is stored. We read it to learn what people build. Don't send what you want kept from us.</span></div>`;
}

// Models to start with, by the names OpenRouter gives them. Every one is open
// through the key (gateway.js); GET /openrouter/v1/models has them all.
const FLASH = "deepseek/deepseek-v4.1-flash";
const PRO = "deepseek/deepseek-v4-pro";
const GEMINI = "google/gemini-3.8-flash";
const MODELS = [
  [FLASH, "Writes text and code, and costs the least"],
  [PRO, "For harder text and code, but can't look at pictures"],
  [GEMINI, "Reads pictures, sound and video"],
  ["google/gemini-nano-banana-3", "Makes pictures"],
  ["google/lyria-4", "Makes songs"],
];

// Claude Code asks for its models as Opus, Sonnet and Haiku, also for the
// helpers it starts by itself, so each of the three names needs one of ours.
// The one it starts on is FLASH: PRO refuses a conversation with a picture in
// it.
function modelList(origin, key, e) {
  const claude = [
    `export ANTHROPIC_BASE_URL=${origin}/openrouter`,
    `export ANTHROPIC_AUTH_TOKEN=${key}`,
    `export ANTHROPIC_MODEL=${FLASH}`,
    `export ANTHROPIC_DEFAULT_OPUS_MODEL=${GEMINI}`,
    `export ANTHROPIC_DEFAULT_SONNET_MODEL=${PRO}`,
    `export ANTHROPIC_DEFAULT_HAIKU_MODEL=${FLASH}`,
    "claude",
  ];
  return `<p class="muted">Models to ask for by name:</p>
<table class="models">${MODELS.map(([name, what]) => `<tr><td>${e(name)}</td><td>${e(what)}</td></tr>`).join("")}</table>
<p class="muted">To run Claude Code on DeepSeek, start it like this:</p>
<pre style="${PRE}">${e(claude.join("\n"))}</pre>
<p class="muted">To switch to a Google model, type /model.</p>`;
}

// What the key section shows for each provider: whose models it has, and the
// variables a tool reads to reach it through the gateway.
const SETUP = {
  openrouter: {
    makers: ["DeepSeek", "Google"],
    base: "OPENROUTER_BASE_URL",
    path: "openrouter/v1",
    key: "OPENROUTER_API_KEY",
  },
  anthropic: {
    makers: ["Claude"],
    base: "ANTHROPIC_BASE_URL",
    path: "anthropic",
    key: "ANTHROPIC_API_KEY",
  },
  openai: {
    makers: ["GPT"],
    base: "OPENAI_BASE_URL",
    path: "openai/v1",
    key: "OPENAI_API_KEY",
  },
  google: {
    makers: ["Google"],
    base: "GOOGLE_GEMINI_BASE_URL",
    path: "google",
    key: "GEMINI_API_KEY",
  },
  deepseek: {
    makers: ["DeepSeek"],
    base: "DEEPSEEK_BASE_URL",
    path: "deepseek",
    key: "DEEPSEEK_API_KEY",
  },
};

// The providers that have our key and that the key of a grant of this kind
// opens. The others refuse, so the grant page does not show them.
export function openProviders(env, kind) {
  return Object.keys(PROVIDERS).filter(
    (name) =>
      env[PROVIDERS[name].secret] && (kind !== "plans" || PROVIDERS[name].plans)
  );
}

function listOf(names) {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

export function isAdmin(uid, env) {
  return String(env.ADMIN_GUMROAD_IDS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean)
    .includes(String(uid));
}

function when(at) {
  return at
    ? new Date(at).toISOString().slice(0, 16).replace("T", " ")
    : "never";
}

const TABLE =
  "<style>main{max-width:1100px}table{width:100%;border-collapse:collapse;margin-top:12px;font-size:13px}th,td{text-align:left;padding:6px 10px 6px 0;border-bottom:1px solid var(--line);vertical-align:top}th{font-size:11px;text-transform:uppercase;letter-spacing:.1em;color:var(--muted)}td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}h2{margin-top:44px;font-size:13px;text-transform:uppercase;letter-spacing:.18em;color:var(--muted)}pre{white-space:pre-wrap;word-break:break-word;font-size:13px;border:1px solid var(--line);border-radius:10px;padding:12px;background:var(--card)}</style>";

// The overview: each grant with where it stands and what is left to do. When
// keys have been given out, they follow: what each spent, the models by cost,
// and the last calls with the first words of each. `uid` narrows the calls to
// one creator.
export async function adminPage(request, env, ui) {
  const db = await store(env);
  if (!db) return ui.problem("Not open yet", "No database is bound.", env, 503);
  const e = ui.escapeHtml;
  const uid = new URL(request.url).searchParams.get("uid") || "";
  const grants = (
    await db.prepare("SELECT * FROM grants ORDER BY updated_at DESC").all()
  ).results;
  const keys = (
    await db
      .prepare(
        "SELECT k.uid, k.spent_micro, k.month, k.month_micro, g.name, g.email, g.issue, g.status, g.kind, g.key_dollars, (SELECT COUNT(*) FROM requests r WHERE r.uid = k.uid) AS calls, (SELECT MAX(at) FROM requests r WHERE r.uid = k.uid) AS last FROM keys k LEFT JOIN grants g ON g.uid = k.uid ORDER BY k.spent_micro DESC"
      )
      .all()
  ).results
    .map((key) => ({
      ...key,
      limit_micro: keyDollars(key) * MICRO,
      this_month: spentThisMonth(key),
    }))
    .sort((a, b) => b.this_month - a.this_month);
  const models = (
    await db
      .prepare(
        "SELECT provider, model, COUNT(*) AS calls, SUM(cost_micro) AS cost, SUM(input_tokens + cache_read_tokens + cache_write_tokens) AS input, SUM(output_tokens) AS output, SUM(1 - priced) AS unpriced FROM requests GROUP BY provider, model ORDER BY cost DESC LIMIT 30"
      )
      .all()
  ).results;
  const recent = (
    await (
      uid
        ? db
            .prepare(
              "SELECT * FROM requests WHERE uid = ? ORDER BY at DESC LIMIT 100"
            )
            .bind(uid)
        : db.prepare("SELECT * FROM requests ORDER BY at DESC LIMIT 100")
    ).all()
  ).results;
  const who = (row) => row.name || row.email || row.uid;
  const pitch = (row) =>
    row.issue
      ? `<a href="https://github.com/${e(env.GITHUB_REPO)}/issues/${Number(row.issue)}">#${Number(row.issue)}</a>`
      : "";
  const names = new Map(keys.map((key) => [key.uid, who(key)]));
  const sum = (field) => keys.reduce((total, key) => total + key[field], 0);
  const limit = (key) =>
    key.limit_micro
      ? `${money(key.limit_micro)} ${key.kind === "plans" ? "a month" : "once"}`
      : money(0);
  const keysHtml = `<h2>Keys</h2>
<div class="card"><strong>${money(sum("this_month"))}</strong><br><span class="muted">spent this month, by ${keys.length} ${keys.length === 1 ? "creator" : "creators"}. ${money(sum("spent_micro"))} in all.</span></div>
<table><tr><th>Creator</th><th>Pitch</th><th>This month</th><th>In all</th><th>Limit</th><th>Calls</th><th>Last call</th></tr>
${keys
  .map(
    (key) =>
      `<tr><td><a href="/admin?uid=${encodeURIComponent(key.uid)}">${e(who(key))}</a>${key.limit_micro ? "" : ' <span class="muted">· stopped</span>'}</td><td>${pitch(key)}</td><td class="n">${money(key.this_month)}</td><td class="n">${money(key.spent_micro)}</td><td class="n">${limit(key)}</td><td class="n">${key.calls}</td><td>${when(key.last)}</td></tr>`
  )
  .join("")}</table>
<h2>Models</h2>
<table><tr><th>Provider</th><th>Model</th><th>Calls</th><th>Tokens in</th><th>Tokens out</th><th>Cost</th></tr>
${models
  .map(
    (model) =>
      `<tr><td>${e(model.provider)}</td><td>${e(model.model || "none")}${model.unpriced ? ` <span class="muted">· ${model.unpriced} not priced from the list</span>` : ""}</td><td class="n">${model.calls}</td><td class="n">${Number(model.input).toLocaleString("en-US")}</td><td class="n">${Number(model.output).toLocaleString("en-US")}</td><td class="n">${money(model.cost)}</td></tr>`
  )
  .join("")}</table>
<h2>${uid ? `Calls of ${e(names.get(uid) || uid)} · <a href="/admin">all</a>` : "Last calls"}</h2>
<table><tr><th>When (UTC)</th><th>Creator</th><th>Model</th><th>Cost</th><th>They asked</th></tr>
${recent
  .map(
    (call) =>
      `<tr><td style="white-space:nowrap"><a href="/admin/log/${e(call.id)}">${when(call.at)}</a></td><td>${e(names.get(call.uid) || call.uid)}</td><td>${e(call.model || call.path)}${call.status >= 400 ? ` <span class="muted">· ${call.status}</span>` : ""}</td><td class="n">${money(call.cost_micro)}</td><td>${e(call.first_words || "")}</td></tr>`
  )
  .join("")}</table>`;
  return ui.page(
    "Grants",
    `${TABLE}<h1>Grants</h1>
<table><tr><th>Creator</th><th>Pitch</th><th>Grant</th><th>Status</th><th>Claude</th><th>Codex</th><th>Training</th><th>To do</th><th>Changed (UTC)</th></tr>
${grants
  .map(
    (grant) =>
      `<tr><td>${e(who(grant))}${grant.name && grant.email ? `<br><span class="muted">${e(grant.email)}</span>` : ""}</td><td>${pitch(grant)}</td><td>${whole(monthlyDollars(grant.kind, env))}</td><td>${e(grant.status)}</td><td>${e(grant.claude)}</td><td>${e(grant.codex)}</td><td>${e(grant.training)}</td><td>${todo(grant, env).map(e).join("<br>")}</td><td style="white-space:nowrap">${when(grant.updated_at)}</td></tr>`
  )
  .join("")}</table>
${keys.length || recent.length ? keysHtml : ""}`
  );
}

// One call in full: the request and the reply as they were stored.
export async function adminLog(id, env, ui) {
  const db = await store(env);
  const call =
    db &&
    (await db.prepare("SELECT * FROM requests WHERE id = ?").bind(id).first());
  const object = call && env.LOGS ? await env.LOGS.get(call.log) : null;
  if (!object)
    return ui.problem("Not found", "There is no such call.", env, 404);
  const log = JSON.parse(await object.text());
  const e = ui.escapeHtml;
  const show = (value) =>
    e(typeof value === "string" ? value : JSON.stringify(value, null, 2));
  return ui.page(
    "Call",
    `${TABLE}<h1>${e(call.model || call.path)}</h1>
<p class="muted">${when(call.at)} UTC · ${e(call.provider)} · status ${call.status} · ${money(call.cost_micro)} · ${call.input_tokens + call.cache_read_tokens + call.cache_write_tokens} tokens in, ${call.output_tokens} out · <a href="/admin?uid=${encodeURIComponent(call.uid)}">this creator</a></p>
<h2>Request</h2><pre>${show(log.request)}</pre>
<h2>Reply${log.reply_cut ? " (cut)" : ""}</h2><pre>${show(log.reply)}</pre>`
  );
}

export const PROVIDER_NAMES = Object.keys(PROVIDERS);
