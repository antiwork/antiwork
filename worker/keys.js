// The pages for after a yes: what a creator's grant is and where it stands
// (their accounts, and for a few a key), and the overview for Antiwork (the
// grants, and who spends what through the keys).
import { PROVIDERS, issueKey } from "./gateway.js";
import { grantOf, keyDollars, todo } from "./grants.js";
import { store } from "./store.js";

const MICRO = 1_000_000;

export function money(micro) {
  const value = micro / MICRO;
  return `$${value.toLocaleString("en-US", {
    minimumFractionDigits: value < 100 ? 2 : 0,
    maximumFractionDigits: value < 100 ? 2 : 0,
  })}`;
}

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

// After the Gumroad sign-in from /grant: what this creator has been given,
// and where each part stands. A grant is accounts, so that there is nothing
// for them to set up: a seat on our Claude team and one on our ChatGPT
// workspace (for Codex), more usage on both when a seat runs out, and the
// weekly training. The few who build with the API also get their key.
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
  const monthly = `$${Number(env.GRANT_MONTHLY_DOLLARS || 2000).toLocaleString("en-US")}`;
  return ui.page(
    "Your grant",
    `<h1>You're in${name ? `, ${e(name)}` : ""}.</h1>
<p>Your grant is up to ${monthly} of AI a month. It is all accounts, so there is nothing to set up.</p>
<p><strong>Claude.</strong> ${seat("claude", grant, email)}</p>
<p><strong>Codex.</strong> ${seat("codex", grant, email)}</p>
<p><strong>More when you run out.</strong> When you hit a limit on either one, keep going. It's covered, up to ${monthly} a month in all.</p>
<p><strong>Training.</strong> A session every week on working with AI, from people who do it for a living. ${grant.training === "invited" ? "The times are in your inbox." : "We'll email you the times."}</p>
${keyDollars(grant) ? await keySection(request, grant, env, ui) : ""}
${home}`
  );
}

// The part of the grant page for a creator who builds with the API: their
// key, what is used, and the addresses to use it at.
async function keySection(request, grant, env, ui) {
  const open = openProviders(env);
  if (open.length === 0) {
    return `<p><strong>Your key.</strong> Keys are not open yet. Come back soon.</p>`;
  }
  const { row, key } = await issueKey(grant, env);
  const origin = new URL(request.url).origin;
  const e = ui.escapeHtml;
  const lines = open.flatMap((name) => [
    `${SETUP[name].base}=${origin}/${SETUP[name].path}`,
    `${SETUP[name].key}=${key}`,
  ]);
  return `<div class="card"><strong>${money(row.limit_micro)}</strong><br><span class="muted">of credits on your key, for ${e(listOf(open.map((name) => SETUP[name].label)))}. They are once, not each month. ${money(row.spent_micro)} used.</span>${bar(row.spent_micro, row.limit_micro)}</div>
<label for="key">The key</label>
<textarea id="key" readonly style="min-height:0" rows="2">${e(key)}</textarea>
<p class="muted">Keep it to yourself. It works like a provider's own key, at these addresses:</p>
<pre style="white-space:pre-wrap;word-break:break-all;font-size:14px;line-height:1.6;border:1px solid var(--line);border-radius:10px;padding:12px;background:var(--card);margin:8px 0 0">${e(lines.join("\n"))}</pre>
<div class="card"><strong style="font-size:16px">We keep everything.</strong><br><span class="muted">Everything you send with this key, and every reply, is stored. We read it to learn what people build. Don't send what you want kept from us.</span></div>`;
}

// What the key page shows for each provider: the model family, and the
// variables a tool reads to reach it through the gateway.
const SETUP = {
  anthropic: {
    label: "Claude",
    base: "ANTHROPIC_BASE_URL",
    path: "anthropic",
    key: "ANTHROPIC_API_KEY",
  },
  openai: {
    label: "GPT",
    base: "OPENAI_BASE_URL",
    path: "openai/v1",
    key: "OPENAI_API_KEY",
  },
  google: {
    label: "Gemini",
    base: "GOOGLE_GEMINI_BASE_URL",
    path: "google",
    key: "GEMINI_API_KEY",
  },
  deepseek: {
    label: "DeepSeek",
    base: "DEEPSEEK_BASE_URL",
    path: "deepseek",
    key: "DEEPSEEK_API_KEY",
  },
};

// The providers that have our key. The others answer 503, so the key page
// does not show them.
export function openProviders(env) {
  return Object.keys(PROVIDERS).filter((name) => env[PROVIDERS[name].secret]);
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
        "SELECT k.uid, k.spent_micro, g.name, g.email, g.issue, g.status, g.key_dollars, (SELECT COUNT(*) FROM requests r WHERE r.uid = k.uid) AS calls, (SELECT MAX(at) FROM requests r WHERE r.uid = k.uid) AS last FROM keys k LEFT JOIN grants g ON g.uid = k.uid ORDER BY k.spent_micro DESC"
      )
      .all()
  ).results.map((key) => ({ ...key, limit_micro: keyDollars(key) * MICRO }));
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
  const total = keys.reduce((sum, key) => sum + key.spent_micro, 0);
  const granted = keys.reduce((sum, key) => sum + key.limit_micro, 0);
  const keysHtml = `<h2>Keys</h2>
<div class="card"><strong>${money(total)}</strong><br><span class="muted">spent of ${money(granted)} granted, by ${keys.length} ${keys.length === 1 ? "creator" : "creators"}.</span>${bar(total, granted)}</div>
<table><tr><th>Creator</th><th>Pitch</th><th>Spent</th><th>Limit</th><th>Calls</th><th>Last call</th></tr>
${keys
  .map(
    (key) =>
      `<tr><td><a href="/admin?uid=${encodeURIComponent(key.uid)}">${e(who(key))}</a>${key.limit_micro ? "" : ' <span class="muted">· stopped</span>'}</td><td>${pitch(key)}</td><td class="n">${money(key.spent_micro)}</td><td class="n">${money(key.limit_micro)}</td><td class="n">${key.calls}</td><td>${when(key.last)}</td></tr>`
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
<table><tr><th>Creator</th><th>Pitch</th><th>Status</th><th>Claude</th><th>Codex</th><th>Training</th><th>To do</th><th>Changed (UTC)</th></tr>
${grants
  .map(
    (grant) =>
      `<tr><td>${e(who(grant))}${grant.name && grant.email ? `<br><span class="muted">${e(grant.email)}</span>` : ""}</td><td>${pitch(grant)}</td><td>${e(grant.status)}</td><td>${e(grant.claude)}</td><td>${e(grant.codex)}</td><td>${e(grant.training)}</td><td>${todo(grant).map(e).join("<br>")}</td><td style="white-space:nowrap">${when(grant.updated_at)}</td></tr>`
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
