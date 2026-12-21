/** @type {import('next').NextConfig} */
const nextConfig = {
  // The pages are fully static: `next build` writes them to `out/`, and the
  // "Deploy" workflow ships that folder as the files of the app's Cloudflare
  // Worker on every push to main (see wrangler.jsonc). What needs a server is
  // in worker/, not here, so there are no API routes and no `redirects()`; the
  // two old redirects are pages (see app/bounties and app/skills).
  output: "export",
  images: { unoptimized: true },
};

export default nextConfig;
