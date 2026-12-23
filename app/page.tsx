import { Font } from "@/app/components/Font";
import { GrantActions } from "@/app/components/GrantActions";
import { SiteFooter } from "@/app/components/SiteFooter";
import { social } from "@/app/social";
import { CARD } from "@/worker/card";

export const metadata = social({
  title: CARD.title,
  description: CARD.description,
  path: "/",
});

// Answered by the app's Worker (worker/index.js): the Gumroad sign-in, the
// $1,000 check and the form.
const APPLY_URL = "/apply";

export default function Home() {
  return (
    <main
      className="mx-auto flex min-h-[100dvh] max-w-[640px] flex-col px-6 pb-8 pt-8 text-[18px] leading-[1.5] text-fg"
      style={{
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Helvetica, Arial, sans-serif',
      }}
    >
      <p id="top">
        <span className="mr-[5px] inline-flex align-baseline">
          <Font text="W" color="var(--fg)" size={13} />
        </span>
        <strong className="font-bold">Antiwork</strong> gives token grants to
        Gumroad creators: up to $2,000 a month of Claude and Codex to build your
        own&nbsp;idea.
      </p>

      <p className="mt-4">
        A grant is a seat on our Claude team and one on our ChatGPT workspace,
        for Codex. It is all accounts, so there is nothing to set up. When you
        hit a limit on either one, keep going. It&apos;s covered, up to $2,000 a
        month in all.
      </p>

      <p className="mt-4">
        To apply, you need to have made over $1,000 on Gumroad. Sign in with
        Gumroad and tell us what you want to make.
      </p>

      <GrantActions applyUrl={APPLY_URL} />

      <SiteFooter />
    </main>
  );
}
