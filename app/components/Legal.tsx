import Link from "next/link";
import { Font } from "@/app/components/Font";
import { SiteFooter } from "@/app/components/SiteFooter";

// Where questions about the grant go. The same address its emails come from.
export const CONTACT = "gumclaw@gumroad.com";

// The shell of /privacy and /terms: the home page's type, width and colors,
// the logo first and Gumroad at the foot.
export function Legal({
  title,
  changed,
  children,
}: {
  title: string;
  changed: string;
  children: React.ReactNode;
}) {
  return (
    <main
      className="mx-auto flex min-h-[100dvh] max-w-[640px] flex-col px-6 pb-8 pt-8 text-[18px] leading-[1.5] text-fg"
      style={{
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Helvetica, Arial, sans-serif',
      }}
    >
      {/* A div, not a <p>: see the first line of app/page.tsx. */}
      <div>
        <Link
          href="/"
          className="rounded-sm font-bold text-fg no-underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-fg"
        >
          <span className="mr-[5px] inline-flex align-baseline">
            <Font text="W" color="var(--fg)" size={13} />
          </span>
          Antiwork
        </Link>
      </div>
      <h1 className="mt-4 font-bold">{title}</h1>
      <p className="mt-1 text-[14px] text-muted-2">Last changed {changed}.</p>
      {children}
      <SiteFooter />
    </main>
  );
}

// One short part of the page: its name in bold, then what it says.
export function Part({
  name,
  children,
}: {
  name: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-8 [&>p+p]:mt-4">
      <h2 className="font-bold">{name}</h2>
      {children}
    </section>
  );
}

export function Mail() {
  return (
    <a href={`mailto:${CONTACT}`} className="text-fg underline">
      {CONTACT}
    </a>
  );
}
