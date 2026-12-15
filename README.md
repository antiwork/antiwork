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
