// Apply flow for the antiwork.com memo.
//
//   GET  /start?option=idea|job|hourly|fulltime   send the applicant to Gumroad to sign in
//   GET  /callback                Gumroad sends them back; check lifetime sales
//   POST /submit                  file the submission as a GitHub issue
//
// Nothing is stored here. The Gumroad access token is used once in /callback
// and dropped; what the form needs afterwards travels in a signed hidden field.

const GUMROAD = "https://gumroad.com";
const GUMROAD_API = "https://api.gumroad.com";
// Earlier than Gumroad's first sale, so the summary covers every sale.
const FIRST_DAY = "2011-01-01";
import { gateway } from "./gateway.js";
import { adminLog, adminPage, isAdmin, keyPage } from "./keys.js";

const SESSION_SECONDS = 2 * 60 * 60;
const MAX_PITCH = 5000;
const MAX_LINK = 500;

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
    title: "I have my own idea",
    detail: "$10K in tokens to build it",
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

function page(title, body, status = 200) {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} — Antiwork</title>
<style>
:root { --bg:#fff; --fg:#111; --muted:#888; --line:#e5e5e5; --card:#fff; }
@media (prefers-color-scheme: dark) { :root { --bg:#0e0e10; --fg:#f3f3f5; --muted:#9a9aa3; --line:#33333a; --card:#18181b; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.7 ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace; }
main { max-width:640px; margin:0 auto; padding:32px 24px 64px; }
h1 { font-size:32px; line-height:1.15; letter-spacing:-0.03em; margin:32px 0 0; }
p { margin:24px 0 0; }
.muted { color:var(--muted); font-size:13px; }
a { color:var(--fg); }
label { display:block; margin-top:28px; font-size:13px; text-transform:uppercase; letter-spacing:0.12em; color:var(--muted); }
textarea, input[type=url] { width:100%; margin-top:8px; padding:12px; font:inherit; color:var(--fg); background:var(--card); border:1px solid var(--line); border-radius:10px; }
textarea { min-height:220px; resize:vertical; }
textarea:focus, input:focus { outline:2px solid var(--fg); outline-offset:1px; }
.choice { display:flex; gap:8px; margin-top:8px; flex-wrap:wrap; }
.choice label { margin:0; text-transform:none; letter-spacing:0; font-size:14px; color:var(--fg); border:1px solid var(--line); border-radius:999px; padding:6px 14px; cursor:pointer; }
.choice input { accent-color:var(--fg); margin-right:6px; }
button, .button { display:inline-block; margin-top:28px; padding:10px 22px; font:inherit; font-size:15px; font-weight:700; color:var(--bg); background:var(--fg); border:1px solid var(--fg); border-radius:999px; cursor:pointer; text-decoration:none; }
.card { margin-top:28px; padding:14px 18px; border:1px solid var(--line); border-radius:12px; background:var(--card); }
.card strong { font-size:22px; }
.bar { margin-top:14px; height:12px; border-radius:999px; background:var(--line); overflow:hidden; }
.bar div { height:100%; min-width:4px; border-radius:999px; background:var(--fg); }
</style>
</head>
<body><main>
<a href="https://antiwork.com" style="font:700 28px/1 Helvetica,Arial,sans-serif;text-decoration:none">Antiwork</a>
${body}
</main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
      "content-security-policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}

function problem(title, message, env, status = 400) {
  return page(
    title,
    `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>
<a class="button" href="${escapeHtml(env.SITE_URL)}">Back to antiwork.com</a>`,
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
// keys of OPTIONS, and all of them are open without it. The memo shows only the
// open ones.
export function openOptions(env) {
  const named = String(env.OPEN_OPTIONS || "")
    .split(",")
    .map((key) => key.trim())
    .filter((key) => Object.hasOwn(OPTIONS, key));
  return named.length ? named : Object.keys(OPTIONS);
}

function redirectUri(request) {
  return `${new URL(request.url).origin}/callback`;
}

async function start(request, env) {
  const option = new URL(request.url).searchParams.get("option");
  // The memo's job button sends "job": the form then asks which of the two job
  // paths they want, with neither picked for them.
  const open = openOptions(env);
  const jobs = open.includes("fulltime") && open.includes("hourly");
  // "key" and "admin" are not applications: after the sign-in they show an
  // accepted artist their key, and Antiwork the overview of the keys.
  const chosen =
    option === "key" ||
    option === "admin" ||
    open.includes(option) ||
    (option === "job" && jobs)
      ? option
      : open.includes("idea")
        ? "idea"
        : jobs
          ? "job"
          : open[0];
  const nonce = base64url(crypto.getRandomValues(new Uint8Array(16)));
  const state = await sign(
    { nonce, option: chosen, exp: Math.floor(Date.now() / 1000) + 600 },
    env.SESSION_SECRET
  );
  const authorize = new URL(`${GUMROAD}/oauth/authorize`);
  authorize.searchParams.set("client_id", env.GUMROAD_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", redirectUri(request));
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", "view_sales");
  authorize.searchParams.set("state", state);
  return new Response(null, {
    status: 302,
    headers: {
      location: authorize.toString(),
      // The same state must come back in the cookie and in the URL, so a link
      // made by someone else can't finish in this browser.
      "set-cookie": `apply_state=${state}; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
      "cache-control": "no-store",
    },
  });
}

async function gumroadJson(url, init) {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`Gumroad answered ${response.status}`);
  return response.json();
}

async function callback(request, env) {
  const params = new URL(request.url).searchParams;
  if (params.get("error")) {
    return problem(
      "You didn't sign in",
      "We need you to sign in with Gumroad so we can see your lifetime sales. Nothing was sent.",
      env
    );
  }
  const state = params.get("state");
  const code = params.get("code");
  const payload = await verify(state, env.SESSION_SECRET);
  if (!code || !payload || cookie(request, "apply_state") !== state) {
    return problem(
      "That link has expired",
      "Start again from antiwork.com.",
      env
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
        redirect_uri: redirectUri(request),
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
      502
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
      502
    );
  }

  const person = {
    uid: String(profile.user_id),
    name: profile.name || "",
    email: profile.email || "",
  };
  if (payload.option === "key") {
    return keyPage(request, person, env, ui);
  }
  if (payload.option === "admin") {
    if (!isAdmin(person.uid, env)) {
      return problem(
        "Not found",
        "There is nothing at this address.",
        env,
        404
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
    return new Response(null, {
      status: 302,
      headers: {
        location: "/admin",
        "set-cookie": `apply_admin=${admin}; Path=/admin; Max-Age=${SESSION_SECONDS}; HttpOnly; Secure; SameSite=Lax`,
        "cache-control": "no-store",
      },
    });
  }

  const minimum = Number(env.MIN_CENTS);
  if (net <= minimum) {
    const { percent, headline } = progress(net, minimum);
    return page(
      "Not yet",
      `<h1>${escapeHtml(headline)}</h1>
<div class="card"><strong>${dollars(net)}</strong> <span class="muted">of ${dollars(minimum)} in lifetime Gumroad sales, after refunds</span>
<div class="bar" role="img" aria-label="${percent}% of the way to ${dollars(minimum)}"><div style="width:${percent}%"></div></div></div>
<p>${escapeHtml(dollars(Math.max(1, Math.ceil((minimum - net) / 100)) * 100))} to go. Come back when you're past ${dollars(minimum)}.</p>
<a class="button" href="${escapeHtml(env.SITE_URL)}">Back to antiwork.com</a>`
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

  const open = openOptions(env);
  const only = open.length === 1;
  const choices = open
    .map((key) => {
      const option = OPTIONS[key];
      return `<label><input type="radio" name="option" value="${key}"${only || key === payload.option ? " checked" : ""} required>${escapeHtml(option.title)} <span class="muted">· ${escapeHtml(option.detail)}</span></label>`;
    })
    .join("");

  const response = page(
    "Apply",
    `<h1>You're in${profile.name ? `, ${escapeHtml(profile.name)}` : ""}.</h1>
<div class="card"><strong>${dollars(net)}</strong><br><span class="muted">your lifetime Gumroad sales, after refunds. We attach this and your Gumroad profile to what you send.</span></div>
<form method="post" action="/submit">
<input type="hidden" name="session" value="${escapeHtml(session)}">
${only ? `<input type="hidden" name="option" value="${open[0]}">` : `<label>Which option?</label>\n<div class="choice">${choices}</div>`}
<label for="pitch">${open.includes("idea") ? "What do you want to make?" : "Tell us about your work"}</label>
<textarea id="pitch" name="pitch" maxlength="${MAX_PITCH}" required></textarea>
<label for="link">A link to your work (optional)</label>
<input id="link" name="link" type="url" maxlength="${MAX_LINK}" placeholder="https://">
<button type="submit">Send it</button>
</form>`
  );
  response.headers.append(
    "set-cookie",
    "apply_state=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax"
  );
  return response;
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
  let form;
  try {
    form = await request.formData();
  } catch {
    return problem("That didn't send", "Start again from antiwork.com.", env);
  }
  const session = await verify(form.get("session"), env.SESSION_SECRET);
  if (!session || !session.uid) {
    return problem(
      "That page has expired",
      "Sign in again from antiwork.com. Copy your pitch first if you can go back to it.",
      env
    );
  }
  const option = String(form.get("option") || "");
  const pitch = String(form.get("pitch") || "").trim();
  let link = String(form.get("link") || "").trim();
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
  return page(
    "Sent",
    `<h1>Sent.</h1><p>We have it, with your Gumroad profile attached.</p>
<a class="button" href="${escapeHtml(env.SITE_URL)}">Back to antiwork.com</a>`
  );
}

const ui = { page, problem, escapeHtml };

// The overview of the keys, for the Gumroad accounts of ADMIN_GUMROAD_IDS.
async function admin(request, env, pathname) {
  const session = await verify(
    cookie(request, "apply_admin"),
    env.SESSION_SECRET
  );
  if (!session || !session.admin || !isAdmin(session.uid, env)) {
    return Response.redirect(
      `${new URL(request.url).origin}/start?option=admin`,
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
    const { pathname } = new URL(request.url);
    // A call through an artist's key (src/gateway.js).
    const proxied = await gateway(request, env, ctx);
    if (proxied) return proxied;
    if (request.method === "GET" && pathname.startsWith("/admin")) {
      return admin(request, env, pathname);
    }
    // HEAD (link checkers, `curl -I`) gets what GET gets on the two pages
    // that only redirect; the runtime drops the body.
    const read = request.method === "GET" || request.method === "HEAD";
    if (read && pathname === "/start") {
      return start(request, env);
    }
    if (request.method === "GET" && pathname === "/callback") {
      return callback(request, env);
    }
    if (request.method === "POST" && pathname === "/submit") {
      return submit(request, env);
    }
    if (read && pathname === "/") {
      return Response.redirect(env.SITE_URL, 302);
    }
    return problem("Not found", "There is nothing at this address.", env, 404);
  },
};
