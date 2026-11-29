import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache";

// Every page is prerendered at build time and no page uses ISR, so the
// read-only static assets cache is enough for pages. The bounties API's fetch
// `revalidate` can't be stored here (it logs a warning and fetches fresh); the
// route caches its response in the CACHE KV namespace instead.
export default defineCloudflareConfig({
  incrementalCache: staticAssetsIncrementalCache,
  enableCacheInterception: true,
});
