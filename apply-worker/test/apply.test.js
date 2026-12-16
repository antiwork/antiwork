import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import worker, {
  issueFor,
  progress,
  quote,
  sign,
  verify,
} from "../src/index.js";

const env = {
  SITE_URL: "https://antiwork.com",
  GITHUB_REPO: "antiwork/artist-applications",
  MIN_CENTS: "1000000",
  GUMROAD_CLIENT_ID: "client-id",
  GUMROAD_CLIENT_SECRET: "client-secret",
  SESSION_SECRET: "test-secret",
  GITHUB_TOKEN: "github-token",
};
const ORIGIN = "https://apply.antiwork.com";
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

async function signIn(option = "fulltime") {
  const started = await worker.fetch(
    new Request(`${ORIGIN}/start?option=${option}`),
    env
  );
  const location = new URL(started.headers.get("location"));
  const state = location.searchParams.get("state");
  const cookie = started.headers.get("set-cookie").split(";")[0];
  const response = await worker.fetch(
    new Request(`${ORIGIN}/callback?code=abc&state=${state}`, {
      headers: { cookie },
    }),
    env
  );
  return { started, location, state, cookie, response };
}

function sessionFrom(html) {
  return html.match(/name="session" value="([^"]+)"/)[1];
}

function post(fields) {
  return worker.fetch(
    new Request(`${ORIGIN}/submit`, {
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
  assert.equal(location.searchParams.get("redirect_uri"), `${ORIGIN}/callback`);
  assert.equal(cookie, `apply_state=${state}`);
  assert.equal((await verify(state, env.SESSION_SECRET)).option, "fulltime");
});

test("HEAD on /start redirects to Gumroad like GET", async () => {
  const response = await worker.fetch(
    new Request(`${ORIGIN}/start?option=idea`, { method: "HEAD" }),
    env
  );
  assert.equal(response.status, 302);
  assert.match(
    response.headers.get("location"),
    /^https:\/\/gumroad\.com\/oauth\/authorize\?/
  );
});

test("an unknown option falls back to the idea path", async () => {
  fake();
  const { state } = await signIn("nonsense");
  assert.equal((await verify(state, env.SESSION_SECRET)).option, "idea");
});

test("a seller over $10K gets the form, with the option they picked", async () => {
  const calls = fake({ net: 2500000 });
  const { response } = await signIn("fulltime");
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /You&#39;re in|You're in/);
  assert.match(html, /\$25,000/);
  assert.match(html, /value="fulltime" checked/);
  assert.match(
    html,
    /I want hourly work at Antiwork Studios <span class="muted">· \$50 an hour, up to 35 hours a week</
  );
  assert.match(
    html,
    /I want a full-time job at Antiwork Studios <span class="muted">· \$88K a year, remote, 35 hours a week, 20% time on your own game</
  );
  assert.match(html, /\$10K in tokens to build it/);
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
    new Request(`${ORIGIN}/callback?code=abc&state=${state}`),
    env
  );
  assert.equal(noCookie.status, 400);
  const forged = await sign(
    { option: "idea", exp: Math.floor(Date.now() / 1000) + 60 },
    "another-secret"
  );
  const wrongKey = await worker.fetch(
    new Request(`${ORIGIN}/callback?code=abc&state=${forged}`, {
      headers: { cookie: `apply_state=${forged}` },
    }),
    env
  );
  assert.equal(wrongKey.status, 400);
});

test("declining on Gumroad's screen lands on a plain message", async () => {
  const response = await worker.fetch(
    new Request(`${ORIGIN}/callback?error=access_denied`),
    env
  );
  assert.equal(response.status, 400);
  assert.match(await response.text(), /didn&#39;t sign in/);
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
  assert.equal(sent.status, 200);
  assert.match(await sent.text(), /Sent\./);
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

test("other paths are a 404 and the root goes to the memo", async () => {
  const missing = await worker.fetch(new Request(`${ORIGIN}/nope`), env);
  assert.equal(missing.status, 404);
  const root = await worker.fetch(new Request(`${ORIGIN}/`), env);
  assert.equal(root.status, 302);
  assert.equal(root.headers.get("location"), "https://antiwork.com/");
});

test("with only the fund open, a job link lands on the fund and a job cannot be sent", async () => {
  env.OPEN_OPTIONS = "idea";
  try {
    fake();
    const { response, state } = await signIn("fulltime");
    assert.equal((await verify(state, env.SESSION_SECRET)).option, "idea");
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
    assert.equal((await verify(state, env.SESSION_SECRET)).option, "job");
    const html = await response.text();
    assert.match(html, /Which option\?/);
    assert.match(html, /Tell us about your work/);
    assert.doesNotMatch(html, /I have my own idea| checked/);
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
      assert.equal((await verify(state, env.SESSION_SECRET)).option, "hourly");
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
