This repo powers antiwork.com

## Running locally

```bash
npm run dev
```

## Deploying

Every push to `main` builds the static site (`next build` writes `out/`) and publishes it to GitHub Pages. See `.github/workflows/deploy.yml`. There is nothing to run by hand.

## Applying

The memo's "Apply with Gumroad" flow runs on a small Cloudflare Worker in `apply-worker/`, served at apply.antiwork.com. It signs the applicant in with Gumroad, checks that their lifetime sales after refunds are over $10,000, and files each submission as an issue in `antiwork/artist-applications`, labelled `studio-full-time`, `studio-hourly` or `fund-own-idea`. `OPEN_OPTIONS` in `apply-worker/wrangler.jsonc` names the options that take applications; for now only the fund (`idea`) is open, and `SHOW_STUDIO` in `app/components/Memo.tsx` hides the studio's section of the memo.

Run its tests with `node --test` inside `apply-worker/`. A push to `main` that touches it deploys it (`.github/workflows/apply-worker.yml`), once these repository secrets exist:

| Secret                                          | What it is                                                                             |
| ----------------------------------------------- | -------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | Lets the workflow deploy the Worker                                                    |
| `GUMROAD_CLIENT_ID`, `GUMROAD_CLIENT_SECRET`    | The Gumroad OAuth application, with redirect URI `https://apply.antiwork.com/callback` |
| `APPLY_SESSION_SECRET`                          | Any long random string; signs the sign-in state and the form                           |
| `APPLY_GITHUB_TOKEN`                            | A token that can create issues in `antiwork/artist-applications`                       |

## Keys

An accepted artist's $10,000 is credits on a key, and the same Worker is the gateway that the key goes through (`apply-worker/src/gateway.js`).

- **Accepting.** Put the label `accepted` on the artist's issue in `antiwork/artist-applications`. That is a $10,000 limit; `stage-1m` beside it makes it $1,000,000. Take `accepted` off and the key stops within five minutes: the gateway looks at the labels again that often.
- **The key.** The artist opens `https://apply.antiwork.com/start?option=key`, signs in with Gumroad and sees their key, what is used, and the addresses to use it at. The page says that everything sent with the key, and every reply, is stored.
- **Using it.** The key works as a provider's own key at `/anthropic`, `/openai`, `/google` and `/deepseek` (for example `ANTHROPIC_BASE_URL=https://apply.antiwork.com/anthropic`). Only the addresses whose tokens are counted are open: messages, chat completions, responses and generateContent.
- **Counting.** Each call is priced from the tokens that the provider reports and the list in `apply-worker/src/prices.js` (read from the providers' price pages on 2026-12-15; update it when a price changes). A model that is not listed is charged as the dearest of its provider. A key that has spent its limit gets 402. Fees outside of tokens (a provider's web search, for one) are not counted.
- **Seeing it.** `https://apply.antiwork.com/admin`, for the Gumroad user IDs in the repository secret `APPLY_ADMIN_GUMROAD_IDS` (a comma list): each artist's spend, the models by cost, and the last calls with their first words. A call opens in full. The request and the reply of every call are kept in the R2 bucket, and the counts in the D1 database.
- **Turning it on.** The gateway answers 503 until the Worker has the D1 database `DB`, the R2 bucket `LOGS` (see `apply-worker/wrangler.jsonc`) and a provider key (repository secrets `GATEWAY_ANTHROPIC_API_KEY`, `GATEWAY_OPENAI_API_KEY`, `GATEWAY_GOOGLE_API_KEY`, `GATEWAY_DEEPSEEK_API_KEY`). Give each provider key its own spend limit at the provider.
