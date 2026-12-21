This repo powers antiwork.com

It is one app on one Cloudflare Worker (`wrangler.jsonc`): the pages are a static Next.js export (`app/`, built to `out/`), and what needs a server is the Worker in `worker/` (the apply flow, the keys and their gateway). A request for a page is answered with its file; every other request runs the Worker.

## Running locally

The pages alone:

```bash
npm run dev
```

The whole app, pages and Worker, as it runs in production:

```bash
pnpm build
npx wrangler@4.169.0 dev
```

The Worker reads its secrets from `.dev.vars` when run this way (`GUMROAD_CLIENT_ID`, `GUMROAD_CLIENT_SECRET`, `SESSION_SECRET`, `GITHUB_TOKEN`). A Gumroad sign-in started locally ends on the live site, because that is the only address Gumroad sends people back to.

## Deploying

Every pull request runs the Worker's tests and builds the pages. Every push to `main` also deploys both to Cloudflare. See `.github/workflows/deploy.yml`. There is nothing to run by hand, once these repository secrets exist:

| Secret                                          | What it is                                                                   |
| ----------------------------------------------- | ---------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | Lets the workflow deploy the Worker and attach antiwork.com to it            |
| `GUMROAD_CLIENT_ID`, `GUMROAD_CLIENT_SECRET`    | The Gumroad OAuth application (see `OAUTH_REDIRECT_URI` in `wrangler.jsonc`) |
| `APPLY_SESSION_SECRET`                          | Any long random string; signs the sign-in state and the form                 |
| `APPLY_GITHUB_TOKEN`                            | A token that can create issues in `antiwork/artist-applications`             |

## Applying

The Apply link on the home page (`app/page.tsx`) goes to `/apply`, which the Worker answers (`worker/index.js`). It signs the applicant in with Gumroad, checks that their lifetime sales after refunds are over $1,000, shows the form at `/apply`, and files each submission as an issue in `antiwork/artist-applications`, labelled `studio-full-time`, `studio-hourly` or `fund-own-idea`. `OPEN_OPTIONS` in `wrangler.jsonc` names the options that take applications; for now the grant (`idea`) is open and the two jobs (`fulltime`, `hourly`) are closed.

Gumroad sends people back to the one redirect URI that its OAuth application has on file, and `OAUTH_REDIRECT_URI` in `wrangler.jsonc` must be that address. It is still `https://apply.antiwork.com/callback`, from when the apply flow was an app of its own; the Worker answers on that host too and hands people straight back to antiwork.com. To drop the old host: change the application's redirect URI in Gumroad to `https://antiwork.com/apply/callback`, set `OAUTH_REDIRECT_URI` to the same, and remove the `apply.antiwork.com` route.

Run the tests with `pnpm test`.

## Keys

An accepted artist's $10,000 is credits on a key, and the same Worker is the gateway that the key goes through (`worker/gateway.js`).

- **Accepting.** Put the label `accepted` on the artist's issue in `antiwork/artist-applications`. That is a $10,000 limit; `stage-1m` beside it makes it $1,000,000. Take `accepted` off and the key stops within five minutes: the gateway looks at the labels again that often.
- **The key.** The artist opens `https://antiwork.com/key`, signs in with Gumroad and sees their key, what is used, and the addresses to use it at. The page says that everything sent with the key, and every reply, is stored.
- **Using it.** The key works as a provider's own key at `/anthropic`, `/openai`, `/google` and `/deepseek` (for example `ANTHROPIC_BASE_URL=https://antiwork.com/anthropic`). Only the addresses whose tokens are counted are open: messages, chat completions, responses and generateContent.
- **Counting.** Each call is priced from the tokens that the provider reports and the list in `worker/prices.js` (read from the providers' price pages on 2026-12-15; update it when a price changes). A model that is not listed is charged as the dearest of its provider. A key that has spent its limit gets 402. Fees outside of tokens (a provider's web search, for one) are not counted.
- **Seeing it.** `https://antiwork.com/admin`, for the Gumroad user IDs in the repository secret `APPLY_ADMIN_GUMROAD_IDS` (a comma list): each artist's spend, the models by cost, and the last calls with their first words. A call opens in full. The request and the reply of every call are kept in the R2 bucket, and the counts in the D1 database.
- **Turning it on.** The gateway answers 503 until the Worker has the D1 database `DB`, the R2 bucket `LOGS` (see `wrangler.jsonc`) and a provider key (repository secrets `GATEWAY_ANTHROPIC_API_KEY`, `GATEWAY_OPENAI_API_KEY`, `GATEWAY_GOOGLE_API_KEY`, `GATEWAY_DEEPSEEK_API_KEY`). Give each provider key its own spend limit at the provider.
