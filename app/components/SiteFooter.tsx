import Link from "next/link";
import { GumroadWordmark } from "@/app/components/GumroadWordmark";

const LINK =
  "rounded-sm text-muted-2 no-underline transition-colors hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-fg";

// The footer of the grant's pages: one quiet centered line, with the wordmark
// standing in for the word Gumroad (the link's label reads the whole line),
// and the two small links under it.
export function SiteFooter() {
  return (
    <footer className="mt-auto flex flex-col items-center gap-4 pt-16">
      <a
        href="https://gumroad.com"
        aria-label="A Gumroad project"
        className={`inline-flex items-center gap-[6px] text-[14px] leading-none ${LINK}`}
      >
        <span>A</span>
        <GumroadWordmark height={13} />
        <span>project</span>
      </a>
      <nav
        aria-label="Legal"
        className="flex items-center gap-2 text-[13px] leading-none text-muted"
      >
        <Link href="/privacy" className={LINK}>
          Privacy
        </Link>
        <span aria-hidden="true">·</span>
        <Link href="/terms" className={LINK}>
          Terms
        </Link>
      </nav>
    </footer>
  );
}
