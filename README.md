This repo powers antiwork.com

It is one app on one Cloudflare Worker (`wrangler.jsonc`): the pages are a static Next.js export (`app/`, built to `out/`), and what needs a server is the Worker in `worker/` (the apply flow, the grants, the keys and their gateway). A request for a page is answered with its file; every other request runs the Worker.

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

The Worker reads its secrets from `.dev.vars` when run this way (`GUMROAD_CLIENT_ID`, `GUMROAD_CLIENT_SECRET`, `SESSION_SECRET`, `GITHUB_TOKEN`, and `GRANTS_API_TOKEN` to try the grants API). A Gumroad sign-in started locally ends on the live site, because that is the only address Gumroad sends people back to.

## Deploying

Every pull request runs the Worker's tests and builds the pages. Every push to `main` also deploys both to Cloudflare. See `.github/workflows/deploy.yml`. There is nothing to run by hand, once these repository secrets exist:

| Secret                                          | What it is                                                                                          |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | Lets the workflow deploy the Worker and attach antiwork.com to it                                   |
| `GUMROAD_CLIENT_ID`, `GUMROAD_CLIENT_SECRET`    | The Gumroad OAuth application (see `OAUTH_REDIRECT_URI` in `wrangler.jsonc`)                        |
| `APPLY_SESSION_SECRET`                          | Any long random string; signs the sign-in state and the form                                        |
| `APPLY_GITHUB_TOKEN`                            | A token that can create issues in `antiwork/artist-applications`                                    |
| `GRANTS_API_TOKEN`                              | Optional. Any long random string (`openssl rand -hex 32`); opens the grants API to whoever holds it |

## Applying

The Apply link on the home page (`app/page.tsx`) goes to `/apply`, which the Worker answers (`worker/index.js`). It signs the applicant in with Gumroad, checks that their lifetime sales after refunds are over $1,000, shows the form at `/apply`, and files each submission as an issue in `antiwork/artist-applications`, labelled `studio-full-time`, `studio-hourly` or `fund-own-idea`. A pitch for a grant is also written as a row in the grants table (see Grants). `OPEN_OPTIONS` in `wrangler.jsonc` names the options that take applications; for now the grant (`idea`) is open and the two jobs (`fulltime`, `hourly`) are closed.

Gumroad sends people back to the one redirect URI that its OAuth application has on file, and `OAUTH_REDIRECT_URI` in `wrangler.jsonc` must be that address. It is still `https://apply.antiwork.com/callback`, from when the apply flow was an app of its own; the Worker answers on that host too and hands people straight back to antiwork.com. To drop the old host: change the application's redirect URI in Gumroad to `https://antiwork.com/apply/callback`, set `OAUTH_REDIRECT_URI` to the same, and remove the `apply.antiwork.com` route.

`/privacy` and `/terms` (`app/privacy`, `app/terms`) say what the flow collects and what a grant is, and the form links both next to its button. They are written from what the code does: when the sign-in, the form, the grants table or the key gateway changes what is kept, change those pages too.

A link to the site unfurls into one card: `public/og.png` (1200 by 630, drawn from `docs/og-card.html`; the command to draw it again is at the top of that file), with its words in `worker/card.js`. The home page, `/privacy` and `/terms` carry it through `app/social.ts`. `/apply` and `/grant` send a person to Gumroad, so to a link reader (X, iMessage, Slack, LinkedIn and the like, by user agent) the Worker answers with a small page that carries the card instead.

Run the tests with `pnpm test`.

## Grants

A grant is up to $2,000 of AI a month for an accepted creator, and it is all accounts, so there is nothing for them to set up:

- **Claude.** A seat on our Claude Team plan.
- **Codex.** A seat on our ChatGPT Business workspace, which Codex comes with.
- **More when they run out.** Both plans let a member keep working past their seat's limit on credits, up to a monthly limit. Those limits are the rest of the $2,000.

The seats and limits live in those two workspaces. Where each creator's grant stands is a row in the `grants` table of the Worker's database (`worker/grants.js`). The apply form writes the row when a pitch is sent. From then on it is run through the API below, which is Gumclaw's job: read what is waiting, do it in Claude and ChatGPT, write back what was done. The creator reads the same row at `https://antiwork.com/grant` after signing in with Gumroad, and `https://antiwork.com/admin` lists every row with what is left to do.

Gumclaw checks the applications every hour. It emails each applicant from `gumclaw@gumroad.com` (that the pitch is received, then that it is accepted or declined) and writes a summary of each pitch. Sahil or Gianfranco accepts or declines; nobody else does. The page an applicant sees after sending (`/apply/sent`) tells them they will hear by email from that address.

There are `GRANT_SPOTS` grants for 2027 (`wrangler.jsonc`, 10). The home page shows how many are running (`GET /api/spots`). Once the accepted grants reach that number, `/apply` answers with a page that says the spots for 2027 are full, a pitch that is sent anyway is not filed, and the home page's Apply button says full. A grant that ends frees its spot.

The `grants` table still has a `training` column, from when a grant came with a training session. It does not any more: nothing asks for the field or reads it.

| Field                                         | Values                                     | What it is                                                                                          |
| --------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| `status`                                      | `applied`, `accepted`, `declined`, `ended` | The pitch is waiting, the grant is running, it was a no, or the grant is over                       |
| `claude`, `codex`                             | `none`, `invited`, `active`                | Their seat on the Claude team, and on the ChatGPT workspace                                         |
| `claude_extra_dollars`, `codex_extra_dollars` | whole dollars, or `null`                   | The monthly limit set for them on usage past the seat; `null` until it is set                       |
| `key_dollars`                                 | whole dollars                              | Credits on an API key (see Keys); `0` is no key                                                     |
| `email`, `name`, `issue`, `note`              |                                            | Where their invites go, who they are, the number of their pitch's issue, anything worth remembering |

### The grants API

Every call carries the token: `Authorization: Bearer <GRANTS_API_TOKEN>`. `<uid>` is the creator's Gumroad user ID, URL-encoded (it ends in `==`).

- `GET /api/grants` is every grant, the last changed first. `?status=applied` narrows it to one status, and `?todo=1` to the grants with something left to do. Each grant comes with `todo`, the steps left for it in plain words, and `pitch`, the address of its issue.
- `GET /api/grants/<uid>` is one grant and its `history`: every change, with when and by whom.
- `POST /api/grants/<uid>` sets the fields in its JSON body and answers with the grant. Sent with an `email`, it also makes the row of someone who never used the form. A `note` is kept with the change.

```bash
# What is waiting
curl -H "Authorization: Bearer $GRANTS_API_TOKEN" "https://antiwork.com/api/grants?todo=1"

# Say yes to someone
curl -H "Authorization: Bearer $GRANTS_API_TOKEN" -d '{"status": "accepted"}' "https://antiwork.com/api/grants/<uid>"

# Write down what was done
curl -H "Authorization: Bearer $GRANTS_API_TOKEN" -d '{"claude": "invited", "codex": "invited", "note": "Invited to both."}' "https://antiwork.com/api/grants/<uid>"
```

The API answers 503 until the repository secret `GRANTS_API_TOKEN` is set and a deploy has run. Whoever has the token can read every applicant's name and email and change any grant, so it goes to Gumclaw and nowhere else.

### Saying yes to someone

`todo` spells these out for each grant, in this order:

1. Set `status` to `accepted`.
2. Invite their `email` to the Claude team and to the ChatGPT workspace, and set `claude` and `codex` to `invited`. A seat is for one named person; accounts are never shared or pooled.
3. When they have joined, set each to `active` and let them go past their seat, up to the rest of the $2,000 between the two. In Claude that is Organization settings > Usage: turn on usage credits for them and set their limit under "Spend limits by user" (if the organization doesn't show that, only the organization-wide limit applies). In ChatGPT it is the workspace's credits, with a monthly credit limit for the member. Write the two limits to `claude_extra_dollars` and `codex_extra_dollars`.

To stop a grant, set `status` to `ended`. `todo` then asks for the two seats back, and their page says the grant has ended.

As of December 2026 a Premium seat is $125 a month on either plan, billed monthly ($100 billed annually), and a Standard seat $25 ($20). Two Premium seats leave $1,750 a month to split between the two limits. Seat types can be changed per person at any time, so someone who never reaches a limit can sit on Standard.

`GRANT_MONTHLY_DOLLARS` in `wrangler.jsonc` is the amount the grant page states.

## Keys

A creator who builds with the API can also have a key: credits on a key of ours, and the same Worker is the gateway that the key goes through (`worker/gateway.js`). It is not part of a grant unless asked for.

- **Giving one.** Set `key_dollars` on their grant, for example `{"key_dollars": 10000}` through the grants API. That is the key's limit, once for the grant: what is spent never resets, and the key does not refill each month. The grant page says so on the key. The limit can be raised at any time. Set it to `0`, or end the grant, and the key stops at its next call.
- **The key.** It is on their grant page, `https://antiwork.com/grant`, under their accounts: the key, what is used, and the addresses to use it at. The page says that everything sent with the key, and every reply, is stored.
- **Using it.** The key works as a provider's own key at `/anthropic`, `/openai`, `/google` and `/deepseek` (for example `ANTHROPIC_BASE_URL=https://antiwork.com/anthropic`). Only the addresses whose tokens are counted are open: messages, chat completions, responses and generateContent.
- **Counting.** Each call is priced from the tokens that the provider reports and the list in `worker/prices.js` (read from the providers' price pages on 2026-12-15; update it when a price changes). A model that is not listed is charged as the dearest of its provider. A key that has spent its limit gets 402. Fees outside of tokens (a provider's web search, for one) are not counted.
- **Seeing it.** `https://antiwork.com/admin`, for the Gumroad user IDs in the repository secret `APPLY_ADMIN_GUMROAD_IDS` (a comma list): every grant with what is left to do, then each key's spend, the models by cost, and the last calls with their first words. A call opens in full. The request and the reply of every call are kept in the R2 bucket, and the counts in the D1 database.
- **Turning it on.** The gateway answers 503 until the Worker has the D1 database `DB`, the R2 bucket `LOGS` (see `wrangler.jsonc`) and a provider key (repository secrets `GATEWAY_ANTHROPIC_API_KEY`, `GATEWAY_OPENAI_API_KEY`, `GATEWAY_GOOGLE_API_KEY`, `GATEWAY_DEEPSEEK_API_KEY`). Give each provider key its own spend limit at the provider.
