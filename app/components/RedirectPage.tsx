// A redirect as a static page: the pages are files with no server behind
// them, so the page itself sends the browser on, and shows a link in case it
// doesn't.
export function RedirectPage({ to }: { to: string }) {
  return (
    <main className="mx-auto max-w-[640px] px-6 py-8 font-mono text-[16px] text-fg">
      <meta httpEquiv="refresh" content={`0; url=${to}`} />
      <link rel="canonical" href={to} />
      <p>
        This page moved. <a href={to}>Continue →</a>
      </p>
    </main>
  );
}
