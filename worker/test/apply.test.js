import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, test } from "node:test";
import worker, { issueFor, progress, quote, sign, verify } from "../index.js";
import { CARD, SITE } from "../card.js";

const env = {
  SITE_URL: "https://antiwork.com",
  GITHUB_REPO: "antiwork/artist-applications",
  MIN_CENTS: "1000000",
  GUMROAD_CLIENT_ID: "client-id",
  GUMROAD_CLIENT_SECRET: "client-secret",
  SESSION_SECRET: "test-secret",
  GITHUB_TOKEN: "github-token",
};
const ORIGIN = "https://antiwork.com";
// Where the apply flow lived when it was its own app.
const OLD_ORIGIN = "https://apply.antiwork.com";
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

// A fake Gumroad and GitHub. Records every request it gets.
function fake({ net = 2500000, gross = 2600000, issueStatus = 201 } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    calls.push({ url: href, init });
    const json = (data, status = 200) =>
      new Response(JSON.stringify(data), { status });
    if (href.endsWith("/oauth/token")) return json({ access_token: "tok" });
    if (href.endsWith("/v2/user")) {
      return json({
        success: true,
        user: {
          user_id: "u_123",
          name: "Ada <b>",
          email: "ada@example.com",
          url: "https://ada.gumroad.com",
        },
      });
    }
    if (href.includes("/v2/sales/summary")) {
      return json({ success: true, net_cents: net, gross_cents: gross });
    }
    if (href.startsWith("https://api.github.com/")) {
      return json({ number: 1 }, issueStatus);
    }
    throw new Error(`unexpected fetch ${href}`);
  };
  return calls;
}

// One cookie of a reply, as the browser would send it back.
function cookieFrom(response, name) {
  return response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .find((pair) => pair.startsWith(`${name}=`));
}

// Walks the sign-in as a browser would: /apply, Gumroad, the callback, and
// the page the callback leads to. `back` is the callback's own reply and
// `response` the page they end on (the form, for a seller over the bar).
async function signIn(option = "fulltime", origin = ORIGIN) {
  const started = await worker.fetch(
    new Request(`${origin}/apply?option=${option}`),
    env
  );
  const location = new URL(started.headers.get("location"));
  const state = location.searchParams.get("state");
  const cookie = started.headers.get("set-cookie").split(";")[0];
  const back = await worker.fetch(
    new Request(`${origin}/apply/callback?code=abc&state=${state}`, {
      headers: { cookie },
    }),
    env
  );
  if (back.status !== 302) {
    return { started, location, state, cookie, back, response: back };
  }
  const session = cookieFrom(back, "apply_session");
  const response = await worker.fetch(
    new Request(new URL(back.headers.get("location"), origin), {
      headers: { cookie: session },
    }),
    env
  );
  return { started, location, state, cookie, back, session, response };
}

function sessionFrom(html) {
  return html.match(/name="session" value="([^"]+)"/)[1];
}

function post(fields, path = "/apply/submit", origin = ORIGIN) {
  return worker.fetch(
    new Request(`${origin}${path}`, {
      method: "POST",
      body: new URLSearchParams(fields),
    }),
    env
  );
}

test("start sends the applicant to Gumroad with a signed state", async () => {
  const { started, location, state, cookie } = await signIn("fulltime");
  assert.equal(started.status, 302);
  assert.equal(
    location.origin + location.pathname,
    "https://gumroad.com/oauth/authorize"
  );
  assert.equal(location.searchParams.get("client_id"), "client-id");
  assert.equal(location.searchParams.get("scope"), "view_sales");
  assert.equal(
    location.searchParams.get("redirect_uri"),
    `${ORIGIN}/apply/callback`
  );
  assert.equal(cookie, `apply_state=${state}`);
  const payload = await verify(state, env.SESSION_SECRET);
  assert.equal(payload.option, "fulltime");
  assert.equal(payload.origin, ORIGIN);
});

test("a slash at the end of an address makes no difference", async () => {
  for (const path of ["/apply/", "/grant/", "/start/"]) {
    const response = await worker.fetch(new Request(`${ORIGIN}${path}`), env);
    assert.equal(response.status, 302, path);
    assert.match(response.headers.get("location"), /^https:\/\/gumroad\.com\//);
  }
});

test("HEAD on /apply redirects to Gumroad like GET", async () => {
  const response = await worker.fetch(
    new Request(`${ORIGIN}/apply?option=idea`, { method: "HEAD" }),
    env
  );
  assert.equal(response.status, 302);
  assert.match(
    response.headers.get("location"),
    /^https:\/\/gumroad\.com\/oauth\/authorize\?/
  );
});

test("an unknown option picks nothing: the form asks", async () => {
  fake();
  const { state, response } = await signIn("nonsense");
  assert.equal((await verify(state, env.SESSION_SECRET)).option, "");
  const html = await response.text();
  assert.match(html, /Which option\?/);
  assert.doesNotMatch(html, / checked/);
});

test("a seller over $10K gets the form, with the option they picked", async () => {
  const calls = fake({ net: 2500000 });
  const { back, response } = await signIn("fulltime");
  // The callback leads on to /apply, an address that can be reloaded.
  assert.equal(back.status, 302);
  assert.equal(back.headers.get("location"), "/apply?option=fulltime");
  assert.match(
    back.headers.getSetCookie().find((c) => c.startsWith("apply_session=")),
    /; Path=\/apply; Max-Age=7200; HttpOnly; Secure; SameSite=Lax$/
  );
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /You&#39;re in|You're in/);
  assert.match(html, /\$25,000/);
  assert.match(html, /value="fulltime" checked/);
  assert.match(
    html,
    /<strong>I want hourly work at Antiwork Studios<\/strong><span class="hint">\$50 an hour, up to 35 hours a week</
  );
  assert.match(
    html,
    /<strong>I want a full-time job at Antiwork Studios<\/strong><span class="hint">\$88K a year, remote, 35 hours a week, 20% time on your own game</
  );
  assert.match(html, /<strong>Up to \$2,000 a month<\/strong>/);
  assert.match(html, /<strong>Up to \$200 a month<\/strong>/);
  assert.ok(!html.includes("<b>"), "the seller's name is escaped");
  const token = calls.find((call) => call.url.endsWith("/oauth/token"));
  assert.equal(token.init.body.get("client_secret"), "client-secret");
  assert.equal(token.init.body.get("code"), "abc");
  const summary = calls.find((call) => call.url.includes("/sales/summary"));
  assert.match(summary.url, /from=2011-01-01/);
  assert.equal(summary.init.headers.authorization, "Bearer tok");
  const session = await verify(sessionFrom(html), env.SESSION_SECRET);
  assert.equal(session.uid, "u_123");
  assert.equal(session.net, 2500000);
});

test("the memo's job button leaves the two job paths for the applicant to pick", async () => {
  fake();
  const { response } = await signIn("job");
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.ok(!html.includes(" checked"), "no option is picked for them");
  const session = sessionFrom(html);
  assert.equal(
    (await post({ session, option: "job", pitch: "hi" })).status,
    400
  );
});

test("a seller at or under $10K is told not yet, and gets no form", async () => {
  for (const net of [0, 999999, 1000000]) {
    fake({ net });
    const { response } = await signIn();
    const html = await response.text();
    assert.match(html, /class="bar"/);
    assert.match(html, /to go\. Come back/);
    assert.ok(!html.includes('name="session"'), `no form at ${net}`);
  }
});

test("the not-yet page shows how far along the seller is", async () => {
  const cases = [
    [0, 0, /Everyone starts at \$0/, /\$10,000 to go/],
    [120000, 12, /You&#39;ve started/, /\$8,800 to go/],
    [312000, 31, /31% of the way\. Keep going/, /\$6,880 to go/],
    [650000, 65, /65% of the way\. Past halfway/, /\$3,500 to go/],
    [950000, 95, /Almost there/, /\$500 to go/],
    [1000000, 100, /Almost there/, /\$1 to go/],
  ];
  for (const [net, percent, headline, togo] of cases) {
    fake({ net });
    const { response } = await signIn();
    const html = await response.text();
    assert.match(html, headline);
    assert.match(html, togo);
    assert.ok(html.includes(`style="width:${percent}%"`), `bar at ${net}`);
  }
  assert.deepEqual(progress(-500, 1000000).percent, 0);
});

test("the callback refuses a state that isn't in the cookie", async () => {
  fake();
  const { state } = await signIn();
  const noCookie = await worker.fetch(
    new Request(`${ORIGIN}/apply/callback?code=abc&state=${state}`),
    env
  );
  assert.equal(noCookie.status, 400);
  assert.match(await noCookie.text(), /href="\/apply">Try again</);
  const forged = await sign(
    { option: "idea", exp: Math.floor(Date.now() / 1000) + 60 },
    "another-secret"
  );
  const wrongKey = await worker.fetch(
    new Request(`${ORIGIN}/apply/callback?code=abc&state=${forged}`, {
      headers: { cookie: `apply_state=${forged}` },
    }),
    env
  );
  assert.equal(wrongKey.status, 400);
});

test("declining on Gumroad's screen lands on a plain message", async () => {
  const response = await worker.fetch(
    new Request(`${ORIGIN}/apply/callback?error=access_denied`),
    env
  );
  assert.equal(response.status, 400);
  const html = await response.text();
  assert.match(html, /didn&#39;t sign in/);
  assert.match(html, /href="\/apply">Try again</);
});

test("a Gumroad failure is a 502, not a form", async () => {
  globalThis.fetch = async () => new Response("no", { status: 500 });
  const { response } = await signIn();
  assert.equal(response.status, 502);
});

test("submit files one labelled issue with the Gumroad context", async () => {
  const calls = fake();
  const { response } = await signIn("idea");
  const session = sessionFrom(await response.text());
  const sent = await post({
    session,
    option: "idea",
    pitch: "A game about @everyone and #1 dragons",
    link: "https://example.com/reel",
  });
  // Filed, then on to a page that a reload can't send a second time.
  assert.equal(sent.status, 303);
  assert.equal(sent.headers.get("location"), "/apply/sent");
  assert.match(sent.headers.get("set-cookie"), /^apply_session=; .*Max-Age=0/);
  const done = await worker.fetch(new Request(`${ORIGIN}/apply/sent`), env);
  assert.equal(done.status, 200);
  const thanks = await done.text();
  assert.match(thanks, /Sent\./);
  // They are told how the answer comes.
  assert.match(thanks, /hear from us by email/);
  assert.match(thanks, /gumclaw@gumroad\.com/);
  const call = calls.find((c) => c.url.startsWith("https://api.github.com/"));
  assert.equal(
    call.url,
    "https://api.github.com/repos/antiwork/artist-applications/issues"
  );
  assert.equal(call.init.headers.authorization, "Bearer github-token");
  const issue = JSON.parse(call.init.body);
  assert.deepEqual(issue.labels, ["fund-own-idea"]);
  assert.match(issue.title, /\$25,000/);
  assert.match(issue.body, /https:\/\/ada\.gumroad\.com/);
  assert.match(issue.body, /u_123/);
  assert.match(issue.body, /https:\/\/example\.com\/reel/);
  assert.ok(!issue.body.includes("@everyone"), "mentions are broken");
  assert.ok(!/#1\b/.test(issue.body), "issue links are broken");
});

test("submit refuses a forged, expired or missing session", async () => {
  const calls = fake();
  const forged = await sign(
    { uid: "u_1", net: 99999999, exp: Math.floor(Date.now() / 1000) + 60 },
    "another-secret"
  );
  const expired = await sign(
    { uid: "u_1", net: 99999999, exp: Math.floor(Date.now() / 1000) - 1 },
    env.SESSION_SECRET
  );
  for (const session of [forged, expired, "", "a.b.c"]) {
    const response = await post({ session, option: "idea", pitch: "hi" });
    assert.equal(response.status, 400);
  }
  assert.equal(calls.filter((c) => c.url.includes("github")).length, 0);
});

test("the sign-in state can't be replayed as a session", async () => {
  const calls = fake();
  const { state } = await signIn();
  const response = await post({ session: state, option: "idea", pitch: "hi" });
  assert.equal(response.status, 400);
  assert.equal(calls.filter((c) => c.url.includes("github")).length, 0);
});

test("submit checks the option, the pitch and the link", async () => {
  const calls = fake();
  const { response } = await signIn();
  const session = sessionFrom(await response.text());
  const bad = [
    { session, option: "idea", pitch: "   " },
    { session, option: "other", pitch: "hi" },
    { session, option: "idea", pitch: "x".repeat(5001) },
    { session, option: "idea", pitch: "hi", link: "javascript:alert(1)" },
    { session, option: "idea", pitch: "hi", link: "not a link" },
  ];
  for (const fields of bad) {
    assert.equal((await post(fields)).status, 400);
  }
  assert.equal(calls.filter((c) => c.url.includes("github")).length, 0);
});

test("if GitHub refuses the issue, the applicant is told it didn't send", async () => {
  fake({ issueStatus: 403 });
  const { response } = await signIn();
  const session = sessionFrom(await response.text());
  const sent = await post({ session, option: "hourly", pitch: "hi" });
  assert.equal(sent.status, 502);
  assert.match(await sent.text(), /not saved/);
});

test("quote keeps every line inside the block quote", () => {
  assert.equal(quote("a\r\nb\n\n# c"), "> a\n> b\n> \n> #​ c");
});

test("issueFor works without a name, email or link", () => {
  const issue = issueFor(
    { uid: "u_9", name: "", email: "", url: "", net: 1500000, gross: 1500000 },
    "hourly",
    "pitch",
    ""
  );
  assert.match(
    issue.title,
    /^u_9 · \$15,000 · I want hourly work at Antiwork Studios$/
  );
  assert.match(issue.body, /not shared/);
  assert.ok(!issue.body.includes("**Link:**"));
});

test("everything else is the static site", async () => {
  // Without the site's files bound (as in these tests), a plain 404.
  const missing = await worker.fetch(new Request(`${ORIGIN}/nope`), env);
  assert.equal(missing.status, 404);
  // With them, the site answers: its pages, and its own 404 page.
  const asked = [];
  const site = {
    ...env,
    ASSETS: {
      fetch: async (request) => {
        asked.push(new URL(request.url).pathname);
        return new Response("the site", { status: 200 });
      },
    },
  };
  for (const path of ["/", "/engineer", "/nope", "/apply/nope"]) {
    const response = await worker.fetch(new Request(`${ORIGIN}${path}`), site);
    assert.equal(await response.text(), "the site");
  }
  assert.deepEqual(asked, ["/", "/engineer", "/nope", "/apply/nope"]);
  // The app's own addresses never fall through to the files.
  const apply = await worker.fetch(new Request(`${ORIGIN}/apply`), site);
  assert.equal(apply.status, 302);
  assert.equal(asked.length, 4);
});

test("with only the fund open, a job link lands on the fund and a job cannot be sent", async () => {
  env.OPEN_OPTIONS = "idea";
  try {
    fake();
    const { response, state } = await signIn("fulltime");
    assert.equal((await verify(state, env.SESSION_SECRET)).option, "");
    const html = await response.text();
    assert.match(html, /<input type="hidden" name="option" value="idea">/);
    assert.doesNotMatch(html, /Antiwork Studios|Which option/);
    const session = html.match(/name="session" value="([^"]+)"/)[1];
    assert.equal(
      (await post({ session, option: "hourly", pitch: "hi" })).status,
      400
    );
  } finally {
    delete env.OPEN_OPTIONS;
  }
});

test("with the two jobs open and the grant closed, a grant link asks which job", async () => {
  env.OPEN_OPTIONS = "fulltime,hourly";
  try {
    fake();
    const { response, state } = await signIn("idea");
    assert.equal((await verify(state, env.SESSION_SECRET)).option, "");
    const html = await response.text();
    assert.match(html, /Which option\?/);
    assert.match(html, /Tell us about your work/);
    assert.doesNotMatch(html, /a month<\/strong>| checked/);
    const session = html.match(/name="session" value="([^"]+)"/)[1];
    assert.equal(
      (await post({ session, option: "idea", pitch: "hi" })).status,
      400
    );
  } finally {
    delete env.OPEN_OPTIONS;
  }
});

test("with only hourly open, every link lands on it and full time cannot be sent", async () => {
  env.OPEN_OPTIONS = "hourly";
  try {
    for (const link of ["job", "hourly", "idea", "fulltime"]) {
      fake();
      const { response, state } = await signIn(link);
      assert.equal(
        (await verify(state, env.SESSION_SECRET)).option,
        link === "hourly" ? "hourly" : ""
      );
      const html = await response.text();
      assert.match(html, /<input type="hidden" name="option" value="hourly">/);
      assert.doesNotMatch(html, /Which option|full-time job|20% time/);
      if (link !== "fulltime") continue;
      const session = html.match(/name="session" value="([^"]+)"/)[1];
      assert.equal(
        (await post({ session, option: "fulltime", pitch: "hi" })).status,
        400
      );
    }
  } finally {
    delete env.OPEN_OPTIONS;
  }
});

test("with both grants open, the form asks which one and picks none for them", async () => {
  env.OPEN_OPTIONS = "idea,plans";
  try {
    fake();
    // The Apply button of the home page, and an old link to a job.
    for (const link of ["", "fulltime"]) {
      const { back, response } = await signIn(link);
      assert.equal(back.headers.get("location"), "/apply");
      const html = await response.text();
      assert.match(html, /<legend>Which grant\?<\/legend>/);
      assert.match(
        html,
        /value="idea" required><span><strong>Up to \$2,000 a month<\/strong><span class="hint">[^<]*10 spots for 2027\.</
      );
      assert.match(
        html,
        /value="plans" required><span><strong>Up to \$200 a month<\/strong><span class="hint">[^<]*DeepSeek and Google models[^<]*more than 10 of these\.</
      );
      assert.match(html, /Which one you pick is part of how we decide\./);
      // What a grant is for, by name.
      assert.match(
        html,
        /It can be art, a film, a video game, music, a book, software, or something else\./
      );
      assert.doesNotMatch(html, / checked|Antiwork Studios/);
    }
    // A link to one of them opens the form with that one picked.
    for (const [link, other] of [
      ["idea", "plans"],
      ["plans", "idea"],
    ]) {
      const { back, response } = await signIn(link);
      assert.equal(back.headers.get("location"), `/apply?option=${link}`);
      const html = await response.text();
      assert.ok(html.includes(`value="${link}" checked required`));
      assert.ok(html.includes(`value="${other}" required`));
    }
  } finally {
    delete env.OPEN_OPTIONS;
  }
});

test("the issue says which grant a pitch is for, and one sent without a choice is not filed", async () => {
  env.OPEN_OPTIONS = "idea,plans";
  try {
    const calls = fake();
    const { response } = await signIn("");
    const session = sessionFrom(await response.text());
    const none = await post({ session, pitch: "A film about dragons" });
    assert.equal(none.status, 400);
    assert.match(await none.text(), /Pick an option and tell us/);
    for (const [option, amount] of [
      ["idea", "$2,000"],
      ["plans", "$200"],
    ]) {
      const sent = await post({ session, option, pitch: "A film" });
      assert.equal(sent.status, 303, option);
      const issue = JSON.parse(calls[calls.length - 1].init.body);
      assert.ok(issue.title.endsWith(` · Up to ${amount} a month`), option);
      assert.ok(issue.body.startsWith(`**Option:** Up to ${amount} a month\n`));
      assert.deepEqual(issue.labels, ["fund-own-idea"]);
    }
    assert.equal(calls.filter((c) => c.url.includes("github")).length, 2);
  } finally {
    delete env.OPEN_OPTIONS;
  }
});

// A browser, as far as cookies go: keeps what the app sets and sends it back
// to the paths it was set for.
function browser(origin = ORIGIN, settings = env) {
  const jar = new Map();
  const visit = async (address, init = {}) => {
    const url = new URL(address, origin);
    const sending = [...jar.values()]
      .filter((cookie) => url.pathname.startsWith(cookie.path))
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join("; ");
    const response = await worker.fetch(
      new Request(url, {
        ...init,
        headers: { ...(init.headers || {}), cookie: sending },
      }),
      settings
    );
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split("; ");
      const name = pair.slice(0, pair.indexOf("="));
      const value = pair.slice(pair.indexOf("=") + 1);
      const path = attributes.find((a) => a.startsWith("Path=")).slice(5);
      if (attributes.includes("Max-Age=0")) jar.delete(name);
      else jar.set(name, { name, value, path });
    }
    return response;
  };
  return { jar, visit };
}

test("end to end: Apply, Gumroad, the form, the issue, and no form left behind", async () => {
  env.OPEN_OPTIONS = "idea";
  try {
    const calls = fake({ net: 2500000 });
    const { jar, visit } = browser();

    // The Apply link of the home page.
    const toGumroad = await visit("/apply");
    assert.equal(toGumroad.status, 302);
    const authorize = new URL(toGumroad.headers.get("location"));
    assert.equal(authorize.origin, "https://gumroad.com");

    // Gumroad sends them back with a code and our state.
    const state = authorize.searchParams.get("state");
    const back = await visit(
      `${authorize.searchParams.get("redirect_uri")}?code=abc&state=${state}`
    );
    assert.equal(back.status, 302);
    assert.equal(back.headers.get("location"), "/apply");
    assert.deepEqual([...jar.keys()], ["apply_session"]);

    // The form is at /apply, and still there after a reload.
    for (let reload = 0; reload < 2; reload += 1) {
      const page = await visit("/apply");
      assert.equal(page.status, 200);
      assert.match(await page.text(), /What do you want to make\?/);
    }
    const html = await (await visit("/apply")).text();
    assert.match(html, /<form method="post" action="\/apply\/submit">/);

    // Sending it files one issue and leads to the last page.
    const sent = await visit("/apply/submit", {
      method: "POST",
      body: new URLSearchParams({
        session: sessionFrom(html),
        option: "idea",
        pitch: "A game about dragons",
      }),
    });
    assert.equal(sent.status, 303);
    const done = await visit(sent.headers.get("location"));
    assert.match(await done.text(), /Sent\./);
    const issues = calls.filter((c) =>
      c.url.startsWith("https://api.github.com/")
    );
    assert.equal(issues.length, 1);
    assert.match(JSON.parse(issues[0].init.body).body, /A game about dragons/);

    // The form is gone: Apply starts over with Gumroad.
    assert.equal(jar.size, 0);
    const again = await visit("/apply");
    assert.equal(again.status, 302);
    assert.match(again.headers.get("location"), /^https:\/\/gumroad\.com\//);
  } finally {
    delete env.OPEN_OPTIONS;
  }
});

test("every page the app writes looks like the site and links home", async () => {
  fake();
  const { response } = await signIn("idea");
  const html = await response.text();
  assert.match(html, /<p class="brand"><a href="\/"><svg /);
  assert.match(html, /aria-label="Gumroad"/);
  assert.match(html, /font:18px\/1\.5 -apple-system/);
  assert.match(
    response.headers.get("content-security-policy"),
    /^default-src 'none'/
  );
});

test("Gumroad can send people back to the old host: they end where they began", async () => {
  // The Gumroad application has one address on file. Until it is the site's
  // own, it is the old host's.
  const settings = {
    ...env,
    OAUTH_REDIRECT_URI: `${OLD_ORIGIN}/callback`,
  };
  const calls = fake();
  const { jar, visit } = browser(ORIGIN, settings);
  const toGumroad = await visit("/apply?option=idea");
  const authorize = new URL(toGumroad.headers.get("location"));
  assert.equal(
    authorize.searchParams.get("redirect_uri"),
    `${OLD_ORIGIN}/callback`
  );
  const state = authorize.searchParams.get("state");

  // The old host has no cookie of theirs. It hands them straight back.
  const hop = await worker.fetch(
    new Request(`${OLD_ORIGIN}/callback?code=abc&state=${state}`),
    settings
  );
  assert.equal(hop.status, 302);
  assert.equal(
    hop.headers.get("location"),
    `${ORIGIN}/apply/callback?code=abc&state=${state}`
  );
  assert.equal(calls.length, 0, "nothing is asked of Gumroad on the way");

  const back = await visit(hop.headers.get("location"));
  assert.equal(back.status, 302);
  assert.match(back.headers.get("location"), /^\/apply/);
  assert.ok(jar.has("apply_session"));
  // The code is traded in with the same address the sign-in was sent with.
  const token = calls.find((call) => call.url.endsWith("/oauth/token"));
  assert.equal(token.init.body.get("redirect_uri"), `${OLD_ORIGIN}/callback`);

  // Saying no on Gumroad's screen comes back to the site too.
  const declined = await worker.fetch(
    new Request(`${OLD_ORIGIN}/callback?error=access_denied&state=${state}`),
    settings
  );
  assert.equal(
    declined.headers.get("location"),
    `${ORIGIN}/apply/callback?error=access_denied&state=${state}`
  );
});

test("the callback only hands people to our own hosts", async () => {
  fake();
  const elsewhere = await sign(
    {
      nonce: "n",
      option: "idea",
      origin: "https://example.com",
      exp: Math.floor(Date.now() / 1000) + 60,
    },
    env.SESSION_SECRET
  );
  const response = await worker.fetch(
    new Request(`${ORIGIN}/apply/callback?code=abc&state=${elsewhere}`),
    env
  );
  assert.equal(response.status, 400);
  assert.equal(response.headers.get("location"), null);
});

test("the old addresses of apply.antiwork.com still work, start to finish", async () => {
  env.OPEN_OPTIONS = "idea";
  try {
    const calls = fake();
    const { visit } = browser(OLD_ORIGIN);
    const toGumroad = await visit("/start?option=idea");
    assert.equal(toGumroad.status, 302);
    const state = new URL(toGumroad.headers.get("location")).searchParams.get(
      "state"
    );
    const back = await visit(`/callback?code=abc&state=${state}`);
    assert.equal(back.status, 302);
    const html = await (await visit(back.headers.get("location"))).text();
    const sent = await visit("/submit", {
      method: "POST",
      body: new URLSearchParams({
        session: sessionFrom(html),
        option: "idea",
        pitch: "hi",
      }),
    });
    assert.equal(sent.status, 303);
    assert.equal(calls.filter((c) => c.url.includes("github")).length, 1);
    // The old link to an artist's key is the way to their grant.
    const key = await visit("/start?option=key");
    const payload = await verify(
      new URL(key.headers.get("location")).searchParams.get("state"),
      env.SESSION_SECRET
    );
    assert.equal(payload.option, "grant");
  } finally {
    delete env.OPEN_OPTIONS;
  }
});

test("/grant signs a creator in for their grant, and so does the old /key", async () => {
  for (const path of ["/grant", "/key", "/apply?option=grant"]) {
    const response = await worker.fetch(new Request(`${ORIGIN}${path}`), env);
    assert.equal(response.status, 302, path);
    const state = new URL(response.headers.get("location")).searchParams.get(
      "state"
    );
    assert.equal((await verify(state, env.SESSION_SECRET)).option, "grant");
  }
});

test("a spent sign-in can't be reloaded into Gumroad: the state is cleared", async () => {
  fake({ net: 0 });
  const { state, back } = await signIn();
  assert.match(await back.text(), /to go\. Come back/);
  assert.match(
    back.headers.get("set-cookie"),
    /^apply_state=; Path=\/; Max-Age=0/
  );
  // The browser has dropped the cookie, so a reload is told to start over.
  const calls = fake({ net: 0 });
  const reload = await worker.fetch(
    new Request(`${ORIGIN}/apply/callback?code=abc&state=${state}`),
    env
  );
  assert.equal(reload.status, 400);
  assert.match(await reload.text(), /That link has expired/);
  assert.equal(calls.length, 0);
});

test("only a session from the callback opens the form or sends", async () => {
  const calls = fake();
  const { state } = await signIn();
  const admin = await sign(
    { uid: "u_1", admin: true, exp: Math.floor(Date.now() / 1000) + 60 },
    env.SESSION_SECRET
  );
  for (const token of [state, admin, "a.b", ""]) {
    const page = await worker.fetch(
      new Request(`${ORIGIN}/apply`, {
        headers: { cookie: `apply_session=${token}` },
      }),
      env
    );
    assert.equal(page.status, 302, "sent to Gumroad, not shown a form");
    const response = await post({ session: token, option: "idea", pitch: "x" });
    assert.equal(response.status, 400);
  }
  assert.equal(calls.filter((c) => c.url.includes("github")).length, 0);
});

test("the app's config sends a person's navigation to the Worker", async () => {
  // Cloudflare answers a browser's navigation to an address that isn't a
  // file with the 404 page, without running the Worker, unless this flag is
  // set. Without it /apply works here and for curl, and is a 404 for
  // everyone who clicks Apply. Nothing in these tests would notice.
  const config = await readFile(
    new URL("../../wrangler.jsonc", import.meta.url),
    "utf8"
  );
  assert.match(
    config,
    /^\s*"compatibility_flags": \[[^\]]*"assets_navigation_has_no_effect"/m
  );
});

// What X, iMessage, Slack and LinkedIn name themselves as when they read a
// link to draw its preview.
const LINK_READERS = [
  "Twitterbot/1.0",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0",
  "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
  "LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)",
];

function tag(html, name) {
  const found = html.match(
    new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)">`)
  );
  return found && found[1].replace(/&amp;/g, "&");
}

test("a shared /apply or /grant link unfurls into the card, not Gumroad's sign-in", async () => {
  for (const agent of LINK_READERS) {
    for (const path of ["/apply", "/apply/", "/grant", "/apply?option=idea"]) {
      const response = await worker.fetch(
        new Request(`${ORIGIN}${path}`, { headers: { "user-agent": agent } }),
        env
      );
      assert.equal(response.status, 200, `${agent} ${path}`);
      // Nothing of a sign-in is begun for a reader.
      assert.equal(response.headers.get("set-cookie"), null);
      const html = await response.text();
      const at = path.startsWith("/grant") ? "/grant" : "/apply";
      assert.equal(tag(html, "og:title"), CARD.title);
      assert.equal(tag(html, "og:description"), CARD.description);
      assert.equal(tag(html, "og:url"), `${SITE}${at}`);
      assert.equal(tag(html, "og:image"), `${SITE}/og.png`);
      assert.equal(tag(html, "og:image:width"), "1200");
      assert.equal(tag(html, "og:image:height"), "630");
      assert.equal(tag(html, "og:site_name"), "Antiwork");
      assert.equal(tag(html, "twitter:card"), "summary_large_image");
      assert.equal(tag(html, "twitter:image"), `${SITE}/og.png`);
      assert.doesNotMatch(html, /noindex/);
      // A person taken for a reader gets through by the button.
      assert.ok(html.includes(`href="${at}?go=1"`));
    }
  }
  const through = await worker.fetch(
    new Request(`${ORIGIN}/apply?go=1`, {
      headers: { "user-agent": "Twitterbot/1.0" },
    }),
    env
  );
  assert.equal(through.status, 302);
  assert.match(through.headers.get("location"), /gumroad\.com\/oauth/);
});

test("a browser is sent to Gumroad as before, and the pages of the flow stay out of search", async () => {
  fake();
  const browser =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
  for (const path of ["/apply", "/grant"]) {
    const response = await worker.fetch(
      new Request(`${ORIGIN}${path}`, { headers: { "user-agent": browser } }),
      env
    );
    assert.equal(response.status, 302);
  }
  const { response } = await signIn("idea");
  const html = await response.text();
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(html, /og:image/);
});

test("the card's picture is a 1200 by 630 PNG among the site's files, and the pages name the same card", async () => {
  const png = await readFile(new URL("../../public/og.png", import.meta.url));
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.equal(png.readUInt32BE(16), CARD.width);
  assert.equal(png.readUInt32BE(20), CARD.height);
  assert.equal(CARD.image, "/og.png");
  // Small enough for every reader (X stops at 5 MB; WhatsApp near 600 KB).
  assert.ok(png.length < 600_000, `${png.length} bytes`);
  const read = (path) =>
    readFile(new URL(`../../${path}`, import.meta.url), "utf8");
  for (const path of [
    "app/page.tsx",
    "app/privacy/page.tsx",
    "app/terms/page.tsx",
  ]) {
    assert.match(await read(path), /export const metadata = social\(/, path);
  }
  assert.match(await read("app/layout.tsx"), /metadataBase: new URL\(SITE\)/);
  assert.equal(SITE, "https://antiwork.com");
});

test("the form and every page of the flow link the terms and the privacy page", async () => {
  fake();
  const { response } = await signIn("idea");
  const html = await response.text();
  assert.match(
    html,
    /agree to the <a href="\/terms">terms<\/a>[^<]*<a href="\/privacy">privacy<\/a> page\.<\/p>\s*<button type="submit">/
  );
  const sent = await (
    await worker.fetch(new Request(`${ORIGIN}/apply/sent`), env)
  ).text();
  assert.match(
    sent,
    /<a href="\/privacy">Privacy<\/a> · <a href="\/terms">Terms<\/a>/
  );
});

test("the training is every two weeks, wherever the site speaks of it", async () => {
  const read = (path) =>
    readFile(new URL(`../../${path}`, import.meta.url), "utf8");
  for (const path of [
    "app/page.tsx",
    "app/terms/page.tsx",
    "worker/keys.js",
    "README.md",
  ]) {
    const text = await read(path);
    assert.match(text, /every\s+two\s+weeks/i, path);
    // "Weekly" and "every week" were never true, and "biweekly" can mean twice
    // a week.
    assert.doesNotMatch(text, /weekly|every week\b|each week/i, path);
  }
});

test("the home page, the terms and the card name what a grant is for", async () => {
  const read = async (path) =>
    (await readFile(new URL(`../../${path}`, import.meta.url), "utf8")).replace(
      /\s+/g,
      " "
    );
  const home = await read("app/page.tsx");
  assert.match(
    home,
    /to make art, films, video games, music, books and software/
  );
  assert.match(CARD.description, /art, films, video games, music, books/);
  assert.match(
    await read("app/terms/page.tsx"),
    /art, a film, a video game, music, a book, software, or something else/
  );
});
