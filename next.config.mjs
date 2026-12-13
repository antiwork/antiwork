/** @type {import('next').NextConfig} */
const nextConfig = {
  // The site is fully static: `next build` writes it to `out/`, and the
  // "Deploy" workflow publishes that folder to GitHub Pages on every push to
  // main. A static host has no server, so there are no API routes and no
  // `redirects()`; the two old redirects are pages (see app/bounties and
  // app/skills).
  output: "export",
  images: { unoptimized: true },
};

export default nextConfig;
