import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache";

// Every page is prerendered at build time and no page uses ISR, so the
// read-only static assets cache is enough and no R2/KV/D1 resources are
// needed. The bounties API's fetch `revalidate` can't be stored here (it logs
// a warning and fetches fresh); Redis caches that response instead.
export default defineCloudflareConfig({
  incrementalCache: staticAssetsIncrementalCache,
  enableCacheInterception: true,
});
