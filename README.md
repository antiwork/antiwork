This repo powers antiwork.com

## Running locally

```bash
npm run dev
```

## Deploying

Every push to `main` builds the static site (`next build` writes `out/`) and publishes it to GitHub Pages. See `.github/workflows/deploy.yml`. There is nothing to run by hand.
