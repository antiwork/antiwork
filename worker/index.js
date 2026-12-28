// The server side of antiwork.com. The pages of the site are static files (the
// Next export in out/, served as this Worker's assets); the Worker answers
// what needs a server:
//
//   GET  /apply            sign in with Gumroad, then the application form;
//                          once no grant is open, a page that says so; for a
//                          link reader, the card (card.js)
//   GET  /apply/callback   Gumroad sends them back; check lifetime sales
//   POST /apply/submit     file the application as a GitHub issue
//   GET  /apply/sent       what they see once it is filed
//   GET  /grant            what an accepted creator gets, after the same sign-in
//   GET  /admin            Antiwork's overview of the grants and the keys
//   /api/grants            the grants, for whoever runs them (grants.js)
//   /openrouter, /anthropic, /openai, /google, /deepseek
//                          the key gateway (gateway.js)
//
// Everything else is the static site.
//
// The Gumroad access token is used once in the callback and dropped; what the
// form needs afterwards is a signed value that stays in the applicant's
// browser: a cookie that brings the form back at /apply, and the same value in
// a hidden field that /apply/submit reads. What is kept of an application is
// its issue (the pitch) and its row in the grants table (who they are, their
// sales, and where their grant stands).

import { gateway } from "./gateway.js";
import { CARD, cardMeta, linkReader } from "./card.js";
import { applied, full, grantsApi, spots } from "./grants.js";
import { adminLog, adminPage, grantPage, isAdmin } from "./keys.js";
import { GUMROAD_WORDMARK_PATH } from "./marks.js";

const GUMROAD = "https://gumroad.com";
const GUMROAD_API = "https://api.gumroad.com";
// Earlier than Gumroad's first sale, so the summary covers every sale.
const FIRST_DAY = "2011-01-01";

const STATE_SECONDS = 10 * 60;
const SESSION_SECONDS = 2 * 60 * 60;
const MAX_PITCH = 5000;
const MAX_LINK = 500;

// The addresses from when the apply flow was its own app on
// apply.antiwork.com. They answer as the new ones do, so an old link, or a
// sign-in that began before the move, still ends well.
const OLD_PATHS = {
  "/start": "/apply",
  "/callback": "/apply/callback",
  "/submit": "/apply/submit",
};

const COOKIE = "HttpOnly; Secure; SameSite=Lax";
const CLEAR_STATE = `apply_state=; Path=/; Max-Age=0; ${COOKIE}`;
const CLEAR_SESSION = `apply_session=; Path=/apply; Max-Age=0; ${COOKIE}`;

// What an application can be for. `label` is the label its issue gets. `kind`
// is which grant it is for (grants.js); a job has none. The numbers in the
// words are the ones in wrangler.jsonc.
export const OPTIONS = {
  fulltime: {
    label: "studio-full-time",
    title: "I want a full-time job at Antiwork Studios",
    detail: "$88K a year, remote, 35 hours a week, 20% time on your own game",
  },
  hourly: {
    label: "studio-hourly",
    title: "I want hourly work at Antiwork Studios",
    detail: "$50 an hour, up to 35 hours a week",
  },
  idea: {
    label: "fund-own-idea",
    kind: "usage",
    title: "Up to $2,000 a month",
    detail:
      "A seat on Claude and one on ChatGPT, for Codex. When you hit a limit on either, keep going. It's covered. 10 spots for 2027.",
  },
  plans: {
    label: "fund-own-idea",
    kind: "plans",
    title: "Up to $200 a month",
    detail:
      "A seat on Claude and one on ChatGPT, for Codex. When you hit a limit on either, use DeepSeek and Google models. We may have room for more than 10 of these.",
  },
};
const grantsIn = (options) => options.filter((key) => OPTIONS[key].kind);

const encoder = new TextEncoder();

function base64url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64url(text) {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function sign(payload, secret) {
  const body = base64url(encoder.encode(JSON.stringify(payload)));
  const mac = await crypto.subtle.sign(
    "HMAC",
    await hmacKey(secret),
    encoder.encode(body)
  );
  return `${body}.${base64url(mac)}`;
}

// Returns the payload, or null if the signature is wrong or it has expired.
export async function verify(token, secret, now = Date.now()) {
  if (typeof token !== "string") return null;
  const [body, mac, extra] = token.split(".");
  if (!body || !mac || extra !== undefined) return null;
  try {
    const ok = await crypto.subtle.verify(
      "HMAC",
      await hmacKey(secret),
      fromBase64url(mac),
      encoder.encode(body)
    );
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromBase64url(body)));
    if (typeof payload.exp !== "number" || payload.exp * 1000 < now)
      return null;
    return payload;
  } catch {
    return null;
  }
}

export function escapeHtml(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ]
  );
}

export function dollars(cents) {
  return `$${Math.floor(cents / 100).toLocaleString("en-US")}`;
}

// How far a seller under the bar has come, and a line to send them back with.
export function progress(net, minimum) {
  const percent = Math.max(0, Math.min(100, Math.floor((net / minimum) * 100)));
  let headline = "Almost there.";
  if (net <= 0) headline = "Everyone starts at $0. Make your first sale.";
  else if (percent < 25) headline = "You've started. Keep selling.";
  else if (percent < 50) headline = `${percent}% of the way. Keep going.`;
  else if (percent < 90) headline = `${percent}% of the way. Past halfway.`;
  return { percent, headline };
}

// Applicant text goes into a GitHub issue. Quote it, and break "@" and "#" so
// it can't mention people or link issues.
export function quote(text) {
  return String(text)
    .replace(/\r\n?/g, "\n")
    .replace(/@/g, "@​")
    .replace(/#/g, "#​")
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}

// The pages this Worker writes look like the pages of the site: the same
// type, width and colors as app/page.tsx and app/globals.css, the logo first
// and Gumroad at the foot. The "W" is the two triangles of the W in
// app/components/Font.tsx.
const FONT =
  '-apple-system,BlinkMacSystemFont,"SF Pro Text","Helvetica Neue",Helvetica,Arial,sans-serif';
const W_MARK =
  '<svg viewBox="0 0 250 176" width="18.5" height="13" fill="currentColor" aria-hidden="true"><polygon points="0,0 62,176 125,0"/><polygon points="125,0 188,176 250,0"/></svg>';
const GUMROAD_WORDMARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 157 22" width="157" height="22" fill="none" role="img" aria-label="Gumroad"><path fill="currentColor" d="${GUMROAD_WORDMARK_PATH}"/></svg>`;

// Where questions go, and where the emails about an application come from.
const CONTACT = "gumclaw@gumroad.com";

// `card` is the address of a page that a shared link unfurls from: it gets
// the card's tags (card.js) and is not kept from being read.
function page(title, body, status = 200, { card = "", site = "" } = {}) {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${card ? cardMeta(site, card) : '<meta name="robots" content="noindex">'}
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)} — Antiwork</title>
<link rel="icon" href="/icon" type="image/png" sizes="32x32">
<style>
:root { --bg:#ffffff; --fg:#111111; --muted:#888888; --small:#444444; --line:#e5e5e5; --card:#ffffff; }
@media (prefers-color-scheme: dark) { :root { --bg:#0e0e10; --fg:#f3f3f5; --muted:#9a9aa3; --small:#c6c6ce; --line:#2a2a30; --card:#18181b; } }
* { box-sizing:border-box; }
html { -webkit-text-size-adjust:100%; }
body { margin:0; background:var(--bg); color:var(--fg); font:18px/1.5 ${FONT}; }
main { display:flex; flex-direction:column; min-height:100vh; min-height:100dvh; max-width:640px; margin:0 auto; padding:32px 24px; }
a { color:var(--fg); }
h1 { margin:16px 0 0; font-size:inherit; line-height:inherit; }
p { margin:16px 0 0; }
.brand { margin:0; }
.brand a { font-weight:700; text-decoration:none; }
.brand svg { margin-right:6px; }
.muted { color:var(--muted); font-size:14px; }
label { display:block; margin-top:24px; font-weight:700; }
textarea, input[type=url] { display:block; width:100%; margin-top:8px; padding:12px; font:inherit; color:var(--fg); background:var(--card); border:1px solid var(--line); border-radius:8px; }
textarea { min-height:220px; resize:vertical; }
textarea:focus, input:focus { outline:2px solid var(--fg); outline-offset:1px; }
pre, code { font-family:inherit; }
fieldset { min-width:0; margin:24px 0 0; padding:0; border:0; }
legend { padding:0; font-weight:700; }
.hint { margin:4px 0 0; font-size:14px; color:var(--small); }
fieldset > .hint { margin-top:8px; }
.choice { display:grid; gap:8px; margin-top:8px; }
.choice label { display:flex; gap:12px; margin:0; padding:14px 16px; font-weight:400; border:1px solid var(--line); border-radius:12px; background:var(--card); cursor:pointer; }
.choice label:has(input:checked) { border-color:var(--fg); box-shadow:inset 0 0 0 1px var(--fg); }
.choice label:has(input:focus-visible) { outline:2px solid var(--fg); outline-offset:2px; }
.choice input { flex:none; width:18px; height:18px; margin:5px 0 0; accent-color:var(--fg); }
.choice input:focus { outline:none; }
.choice strong, .choice .hint { display:block; }
.models { width:100%; margin-top:8px; border-collapse:collapse; font-size:14px; }
.models td { padding:6px 12px 6px 0; border-bottom:1px solid var(--line); vertical-align:top; }
.models td + td { padding-right:0; color:var(--small); }
button, .button { display:inline-block; align-self:flex-start; margin-top:24px; padding:10px 22px; font:inherit; font-weight:700; color:var(--bg); background:var(--fg); border:1px solid var(--fg); border-radius:999px; cursor:pointer; text-decoration:none; }
.actions { display:flex; flex-wrap:wrap; align-items:center; gap:20px; margin-top:24px; }
.actions .button { margin-top:0; }
.card { margin-top:24px; padding:14px 18px; border:1px solid var(--line); border-radius:12px; background:var(--card); }
.card strong { font-size:22px; }
.bar { margin-top:14px; height:12px; border-radius:999px; background:var(--line); overflow:hidden; }
.bar div { height:100%; min-width:4px; border-radius:999px; background:var(--fg); }
footer { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:16px; margin-top:auto; padding-top:64px; }
.gumroad { display:flex; color:var(--fg); }
.small { margin:0; font-size:13px; line-height:1; color:var(--muted); }
.small a, .terms a { color:var(--small); }
.small a { text-decoration:none; }
.terms { margin-top:24px; font-size:14px; color:var(--small); }
.terms + button { margin-top:16px; }
</style>
</head>
<body><main>
<p class="brand"><a href="/">${W_MARK}Antiwork</a></p>
${body}
<footer><a class="gumroad" href="https://gumroad.com" aria-label="Gumroad">${GUMROAD_WORDMARK}</a><p class="small"><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></p></footer>
</main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}

// A page for when something went wrong. `again` is where a sign-in can be
// started over, for the problems that starting over fixes.
function problem(title, message, env, status = 400, again = "") {
  const home = escapeHtml(env.SITE_URL);
  return page(
    title,
    `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>
${
  again
    ? `<p class="actions"><a class="button" href="${escapeHtml(again)}">Try again</a><a href="${home}">Back to antiwork.com</a></p>`
    : `<p><a href="${home}">Back to antiwork.com</a></p>`
}`,
    status
  );
}

function cookie(request, name) {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

// The options that take applications now: OPEN_OPTIONS is a comma list of the
// keys of OPTIONS, and all of them are open without it. The form shows only
// the open ones.
export function openOptions(env) {
  const named = String(env.OPEN_OPTIONS || "")
    .split(",")
    .map((key) => key.trim())
    .filter((key) => Object.hasOwn(OPTIONS, key));
  return named.length ? named : Object.keys(OPTIONS);
}

// Where Gumroad sends people back to. It has to be the address that the
// Gumroad application has on file, so it is set by hand (OAUTH_REDIRECT_URI
// in wrangler.jsonc); without it, it is this app's own callback.
function redirectUri(origin, env) {
  return env.OAUTH_REDIRECT_URI || `${origin}/apply/callback`;
}

// The hosts this app answers on: the site, and the host of the address that
// Gumroad sends people back to.
function ours(origin, env) {
  return [env.SITE_URL, env.OAUTH_REDIRECT_URI]
    .filter(Boolean)
    .map((address) => new URL(address).origin)
    .includes(origin);
}

// Sends them to Gumroad to sign in. `asked` is what they came for: one of
// OPTIONS, or "grant" and "admin", which are not applications (after the
// sign-in they show an accepted creator their grant, and Antiwork the overview
// of the grants and the keys). "key" is the old name of "grant".
async function start(request, env, asked, open = openOptions(env)) {
  const option = asked === "key" ? "grant" : asked;
  const { origin } = new URL(request.url);
  // Anything else, a "job" link too, leaves the form to ask, with nothing
  // picked for them.
  const chosen =
    option === "grant" || option === "admin" || open.includes(option)
      ? option
      : "";
  const nonce = base64url(crypto.getRandomValues(new Uint8Array(16)));
  const state = await sign(
    {
      nonce,
      option: chosen,
      origin,
      exp: Math.floor(Date.now() / 1000) + STATE_SECONDS,
    },
    env.SESSION_SECRET
  );
  const authorize = new URL(`${GUMROAD}/oauth/authorize`);
  authorize.searchParams.set("client_id", env.GUMROAD_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", redirectUri(origin, env));
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", "view_sales");
  authorize.searchParams.set("state", state);
  return new Response(null, {
    status: 302,
    headers: {
      location: authorize.toString(),
      // The same state must come back in the cookie and in the URL, so a link
      // made by someone else can't finish in this browser.
      "set-cookie": `apply_state=${state}; Path=/; Max-Age=${STATE_SECONDS}; ${COOKIE}`,
      "cache-control": "no-store",
    },
  });
}

// The options that take applications at this moment: the open ones, less the
// $2,000 grant once its spots for the year are all taken (GRANT_SPOTS). `full`
// says that this is why it is not among them. The $200 grant has no number of
// spots, so it stays open.
async function openNow(env) {
  const open = openOptions(env);
  if (!open.includes("idea") || !(await full(env))) {
    return { open, full: false };
  }
  return { open: open.filter((key) => key !== "idea"), full: true };
}

// What someone who came for a grant gets once none is open. Nothing is asked
// of them and nothing is sent.
function spotsFull(env, status = 200) {
  const total = Number(env.GRANT_SPOTS);
  return page(
    "Full for 2027",
    `<h1>Spots for 2027 are full.</h1>
<p>All ${total} grants for 2027 are taken, so we are not taking applications. Nothing was sent.</p>
<p>If you have a grant, it is at <a href="/grant">Your grant</a>.</p>
<p><a href="${escapeHtml(env.SITE_URL)}">Back to antiwork.com</a></p>`,
    status,
    { card: "/apply", site: env.SITE_URL }
  );
}

// What a link reader gets at /apply and /grant in place of the way to
// Gumroad: a page that carries the card, so a shared link shows the grant and
// not Gumroad's sign-in. A person who is taken for one still gets through:
// the button's address skips this page.
function unfurl(env, path) {
  return page(
    "Grants for Gumroad creators",
    `<h1>Grants for Gumroad creators.</h1>
<p>${escapeHtml(CARD.description)}</p>
<p class="actions"><a class="button" href="${path}?go=1">Sign in with Gumroad</a><a href="${escapeHtml(env.SITE_URL)}">Back to antiwork.com</a></p>`,
    200,
    { card: path, site: env.SITE_URL }
  );
}

// Whether to answer with the card: a link reader that did not come by the
// card page's own button.
function reads(request) {
  return linkReader(request) && !new URL(request.url).searchParams.has("go");
}

// /apply: the form for someone who has signed in, and the way to Gumroad for
// someone who hasn't. Once no grant is open, whoever came for one is told so
// instead, signed in or not; a job that is open stays open.
async function apply(request, env) {
  const option = new URL(request.url).searchParams.get("option");
  if (["grant", "key", "admin"].includes(option)) {
    return start(request, env, option);
  }
  const now = await openNow(env);
  const jobs = now.open.includes("fulltime") && now.open.includes("hourly");
  if (
    now.full &&
    !grantsIn(now.open).length &&
    !(now.open.includes(option) || (option === "job" && jobs))
  ) {
    return spotsFull(env);
  }
  const token = cookie(request, "apply_session");
  const session = await verify(token, env.SESSION_SECRET);
  if (applicant(session)) {
    return form(token, session, now, env, { picked: option });
  }
  if (reads(request)) return unfurl(env, "/apply");
  return start(request, env, option, now.open);
}

// A signed value is an applicant's session only if it carries what the
// callback puts in one. The sign-in state and the admin cookie are signed
// with the same secret and are not sessions.
function applicant(session) {
  return Boolean(session && session.uid && Number.isFinite(session.net));
}

// The application form, for what is open now (openNow). With more than one
// thing open it asks which, with `picked` chosen when they came for one. `late`
// is what someone had written when the last $2,000 spot went before they sent
// it: they get it back, with the grant that is still open.
function form(token, session, now, env, { picked = "", late = null } = {}) {
  const { open } = now;
  const offered = grantsIn(open);
  // The $2,000 spots are gone and the $200 grant is open: the form says which
  // one it is for.
  const taken =
    now.full && offered.length
      ? `All ${Number(env.GRANT_SPOTS)} spots at up to $2,000 a month are taken for 2027.`
      : "";
  const choices = open
    .map((key) => {
      const { title, detail } = OPTIONS[key];
      const checked = open.length === 1 || key === picked ? " checked" : "";
      return `<label><input type="radio" name="option" value="${key}"${checked} required><span><strong>${escapeHtml(title)}</strong><span class="hint">${escapeHtml(detail)}</span></span></label>`;
    })
    .join("\n");
  const which =
    open.length > 1 || taken
      ? `<fieldset>
<legend>${offered.length === open.length ? "Which grant?" : "Which option?"}</legend>
<div class="choice">
${choices}
</div>
${offered.length > 1 ? '<p class="hint">Which one you pick is part of how we decide.</p>' : ""}
</fieldset>`
      : `<input type="hidden" name="option" value="${open[0]}">`;
  const question = offered.length
    ? {
        ask: "What do you want to make?",
        hint: "It can be art, a film, a video game, music, a book, software, or something else.",
      }
    : { ask: "Tell us about your work", hint: "" };
  const heading = late
    ? `<h1>Not sent yet.</h1>
<p>${taken} The last one went while you were writing. What you wrote is below, and you can send it for the grant that is still open.</p>`
    : `<h1>You're in${session.name ? `, ${escapeHtml(session.name)}` : ""}.</h1>`;
  return page(
    "Apply",
    `${heading}
<p><strong>${dollars(session.net)}</strong> in lifetime Gumroad sales, after refunds. We attach this and your Gumroad profile to what you send.</p>
${taken && !late ? `<p>${taken} The other grant is still open.</p>` : ""}
<form method="post" action="/apply/submit">
<input type="hidden" name="session" value="${escapeHtml(token)}">
${which}
<label for="pitch">${question.ask}</label>
${question.hint ? `<p class="hint" id="hint">${question.hint}</p>` : ""}
<textarea id="pitch" name="pitch" maxlength="${MAX_PITCH}"${question.hint ? ' aria-describedby="hint"' : ""} required>${escapeHtml(late ? late.pitch : "")}</textarea>
<label for="link">A link to your work (optional)</label>
<input id="link" name="link" type="url" maxlength="${MAX_LINK}" placeholder="https://" value="${escapeHtml(late ? late.link : "")}">
<p class="terms">By sending this you agree to the <a href="/terms">terms</a>. What we keep is on the <a href="/privacy">privacy</a> page.</p>
<button type="submit">Send it</button>
</form>`,
    late ? 409 : 200
  );
}

async function gumroadJson(url, init) {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`Gumroad answered ${response.status}`);
  return response.json();
}

async function callback(request, env) {
  const url = new URL(request.url);
  const params = url.searchParams;
  const state = params.get("state");
  const payload = await verify(state, env.SESSION_SECRET);
  // Gumroad sends everyone back to the one address it has for us, which can
  // be on another of our hosts than the one this sign-in began on. The cookie
  // is where it began, so that is where it ends.
  if (payload && payload.origin !== url.origin && ours(payload.origin, env)) {
    return new Response(null, {
      status: 302,
      headers: {
        location: `${payload.origin}/apply/callback${url.search}`,
        "cache-control": "no-store",
      },
    });
  }
  const again =
    payload && ["grant", "key", "admin"].includes(payload.option)
      ? `/apply?option=${payload.option}`
      : "/apply";
  if (params.get("error")) {
    return problem(
      "You didn't sign in",
      "We need you to sign in with Gumroad so we can see your lifetime sales. Nothing was sent.",
      env,
      400,
      again
    );
  }
  const code = params.get("code");
  if (!code || !payload || cookie(request, "apply_state") !== state) {
    return problem(
      "That link has expired",
      "Sign in with Gumroad again to carry on.",
      env,
      400,
      again
    );
  }

  let user, summary;
  try {
    const token = await gumroadJson(`${GUMROAD_API}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: env.GUMROAD_CLIENT_ID,
        client_secret: env.GUMROAD_CLIENT_SECRET,
        code,
        redirect_uri: redirectUri(url.origin, env),
        grant_type: "authorization_code",
      }),
    });
    const auth = { headers: { authorization: `Bearer ${token.access_token}` } };
    [user, summary] = await Promise.all([
      gumroadJson(`${GUMROAD_API}/v2/user`, auth),
      gumroadJson(`${GUMROAD_API}/v2/sales/summary?from=${FIRST_DAY}`, auth),
    ]);
  } catch (error) {
    console.error("gumroad sign-in failed", error);
    return problem(
      "Gumroad didn't answer",
      "We couldn't read your account just now. Try again in a minute.",
      env,
      502,
      again
    );
  }

  const profile = user.user || {};
  const net = Number(summary.net_cents);
  const gross = Number(summary.gross_cents);
  if (!profile.user_id || !Number.isFinite(net)) {
    return problem(
      "Gumroad didn't answer",
      "We couldn't read your account just now. Try again in a minute.",
      env,
      502,
      again
    );
  }

  // The sign-in is over, however it ends: the code Gumroad gave is spent, so
  // the state goes too, and a reload of this address asks them to start over
  // instead of asking Gumroad about a spent code.
  const done = (response) => {
    response.headers.append("set-cookie", CLEAR_STATE);
    return response;
  };

  const person = {
    uid: String(profile.user_id),
    name: profile.name || "",
    email: profile.email || "",
  };
  if (payload.option === "grant" || payload.option === "key") {
    return done(await grantPage(request, person, env, ui));
  }
  if (payload.option === "admin") {
    if (!isAdmin(person.uid, env)) {
      return done(
        problem("Not found", "There is nothing at this address.", env, 404)
      );
    }
    const admin = await sign(
      {
        uid: person.uid,
        admin: true,
        exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
      },
      env.SESSION_SECRET
    );
    return done(
      new Response(null, {
        status: 302,
        headers: {
          location: "/admin",
          "set-cookie": `apply_admin=${admin}; Path=/admin; Max-Age=${SESSION_SECONDS}; ${COOKIE}`,
          "cache-control": "no-store",
        },
      })
    );
  }

  const minimum = Number(env.MIN_CENTS);
  if (net <= minimum) {
    const { percent, headline } = progress(net, minimum);
    return done(
      page(
        "Not yet",
        `<h1>${escapeHtml(headline)}</h1>
<p><strong>${dollars(net)}</strong> of ${dollars(minimum)} in lifetime Gumroad sales, after refunds.</p>
<div class="bar" role="img" aria-label="${percent}% of the way to ${dollars(minimum)}"><div style="width:${percent}%"></div></div>
<p>${escapeHtml(dollars(Math.max(1, Math.ceil((minimum - net) / 100)) * 100))} to go. Come back when you're past ${dollars(minimum)}.</p>
<p><a href="${escapeHtml(env.SITE_URL)}">Back to antiwork.com</a></p>`
      )
    );
  }

  const session = await sign(
    {
      uid: String(profile.user_id),
      name: String(profile.name || ""),
      email: String(profile.email || ""),
      url: String(profile.url || profile.profile_url || ""),
      net,
      gross: Number.isFinite(gross) ? gross : net,
      exp: Math.floor(Date.now() / 1000) + SESSION_SECONDS,
    },
    env.SESSION_SECRET
  );
  // On to the form at /apply, an address that can be reloaded and come back
  // to. With more than one option open, the one they came for stays picked.
  const picked =
    openOptions(env).length > 1 && Object.hasOwn(OPTIONS, payload.option)
      ? `?option=${payload.option}`
      : "";
  return done(
    new Response(null, {
      status: 302,
      headers: {
        location: `/apply${picked}`,
        "set-cookie": `apply_session=${session}; Path=/apply; Max-Age=${SESSION_SECONDS}; ${COOKIE}`,
        "cache-control": "no-store",
      },
    })
  );
}

export function issueFor(session, option, pitch, link) {
  const who = session.name || session.email || session.uid;
  const lines = [
    `**Option:** ${OPTIONS[option].title}`,
    `**Lifetime Gumroad sales (after refunds):** ${dollars(session.net)}`,
    `**Gross:** ${dollars(session.gross)}`,
    `**Gumroad profile:** ${session.url || "not set"}`,
    `**Gumroad user ID:** \`${session.uid}\``,
    `**Email:** ${session.email ? `\`${session.email}\`` : "not shared"}`,
  ];
  if (link) lines.push(`**Link:** ${link}`);
  lines.push("", "## Pitch", "", quote(pitch));
  return {
    title: `${who.replace(/[@#]/g, "").slice(0, 80)} · ${dollars(session.net)} · ${OPTIONS[option].title}`,
    body: lines.join("\n"),
    labels: [OPTIONS[option].label],
  };
}

async function submit(request, env) {
  let fields;
  try {
    fields = await request.formData();
  } catch {
    return problem("That didn't send", "Start again.", env, 400, "/apply");
  }
  const token = fields.get("session");
  const session = await verify(token, env.SESSION_SECRET);
  if (!applicant(session)) {
    return problem(
      "That page has expired",
      "Sign in again. Copy your pitch first if you can go back to it.",
      env,
      400,
      "/apply"
    );
  }
  const option = String(fields.get("option") || "");
  const pitch = String(fields.get("pitch") || "").trim();
  let link = String(fields.get("link") || "").trim();
  // The last $2,000 spot can go while a form is open. A pitch for one is then
  // not filed: it goes back to them with the grant that is still open.
  if (option === "idea") {
    const now = await openNow(env);
    if (now.full) {
      return grantsIn(now.open).length
        ? form(token, session, now, env, { late: { pitch, link } })
        : spotsFull(env, 409);
    }
  }
  if (!openOptions(env).includes(option) || !pitch) {
    return problem(
      "Something is missing",
      "Pick an option and tell us what you want to make, then send it again.",
      env
    );
  }
  if (pitch.length > MAX_PITCH || link.length > MAX_LINK) {
    return problem("That's too long", "Shorten it and send it again.", env);
  }
  if (link) {
    try {
      const parsed = new URL(link);
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error();
      link = parsed.toString();
    } catch {
      return problem(
        "That link doesn't look right",
        "Use a full address that starts with https://, then send it again.",
        env
      );
    }
  }

  const issue = issueFor(session, option, pitch, link);
  const response = await fetch(
    `https://api.github.com/repos/${env.GITHUB_REPO}/issues`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.GITHUB_TOKEN}`,
        accept: "application/vnd.github+json",
        "content-type": "application/json",
        "user-agent": "antiwork-apply",
      },
      body: JSON.stringify(issue),
    }
  );
  if (!response.ok) {
    console.error(
      "github issue failed",
      response.status,
      await response.text()
    );
    return problem(
      "That didn't send",
      "Your pitch was not saved. Go back, copy it, and try again in a minute.",
      env,
      502
    );
  }
  // It is filed. A pitch for a grant also gets its row in the grants table,
  // where the yes, the invites and the rest are kept from here on. The issue
  // is the pitch either way, so a row that could not be written does not undo
  // the application.
  const { kind } = OPTIONS[option];
  if (kind) {
    try {
      const { number } = await response.json();
      await applied(session, { option, kind }, Number(number) || null, env);
    } catch (error) {
      console.error("grant row failed", session.uid, error);
    }
  }
  // On to a page that a reload can't send a second time, and the form is gone
  // from /apply.
  return new Response(null, {
    status: 303,
    headers: {
      location: "/apply/sent",
      "set-cookie": CLEAR_SESSION,
      "cache-control": "no-store",
    },
  });
}

function sent(env) {
  return page(
    "Sent",
    `<h1>Sent.</h1><p>We have it, with your Gumroad profile attached.</p>
<p>You will hear from us by email, at the address of your Gumroad account: first that we have your pitch, then a yes or a no. The emails come from ${CONTACT}.</p>
<p><a href="${escapeHtml(env.SITE_URL)}">Back to antiwork.com</a></p>`
  );
}

const ui = { page, problem, escapeHtml };

// The overview of the grants and the keys, for the Gumroad accounts of
// ADMIN_GUMROAD_IDS.
async function admin(request, env, pathname) {
  const session = await verify(
    cookie(request, "apply_admin"),
    env.SESSION_SECRET
  );
  if (!session || !session.admin || !isAdmin(session.uid, env)) {
    return Response.redirect(
      `${new URL(request.url).origin}/apply?option=admin`,
      302
    );
  }
  const log = pathname.match(/^\/admin\/log\/([\w-]+)$/);
  if (log) return adminLog(log[1], env, ui);
  if (pathname === "/admin") return adminPage(request, env, ui);
  return problem("Not found", "There is nothing at this address.", env, 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // "/apply/" is "/apply".
    const asked = url.pathname.replace(/(.)\/+$/, "$1");
    const pathname = OLD_PATHS[asked] || asked;
    // A call through an artist's key (gateway.js).
    const proxied = await gateway(request, env, ctx);
    if (proxied) return proxied;
    const get = request.method === "GET";
    // HEAD (link checkers, `curl -I`) gets what GET gets on the pages that
    // only redirect; the runtime drops the body.
    const read = get || request.method === "HEAD";
    if (read && pathname === "/apply") return apply(request, env);
    // "/key" is what "/grant" was called when a grant was a key.
    if (read && (pathname === "/grant" || pathname === "/key")) {
      if (reads(request)) return unfurl(env, "/grant");
      return start(request, env, "grant");
    }
    if (get && pathname === "/apply/callback") return callback(request, env);
    if (request.method === "POST" && pathname === "/apply/submit") {
      return submit(request, env);
    }
    if (get && pathname === "/apply/sent") return sent(env);
    if (get && (pathname === "/admin" || pathname.startsWith("/admin/"))) {
      return admin(request, env, pathname);
    }
    if (get && pathname === "/api/spots") return spots(env);
    if (pathname === "/api/grants" || pathname.startsWith("/api/grants/")) {
      return grantsApi(request, env, pathname);
    }
    // Everything else is the static site, with its own page for what isn't
    // there.
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return problem("Not found", "There is nothing at this address.", env, 404);
  },
};
