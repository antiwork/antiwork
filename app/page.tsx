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
      {/* A div, not a <p>: the mark is made of divs, and a browser ends a <p>
          at the first one, which breaks this line until the script runs. */}
      <div id="top">
        <span className="mr-[5px] inline-flex align-baseline">
          <Font text="W" color="var(--fg)" size={13} />
        </span>
        <strong className="font-bold">Antiwork</strong> gives grants to Gumroad
        creators to make art, films, video games, music, books and software
        with&nbsp;AI.
      </div>

      <p className="mt-4">
        <strong className="font-bold">Up to $2,000 a month.</strong> A seat on
        our Claude team and one on our ChatGPT workspace, for Codex. When you
        hit a limit on either, keep going. It&apos;s covered. There are 10 spots
        for&nbsp;2027.
      </p>

      <p className="mt-4">
        <strong className="font-bold">
          Up to $200 a month, if Claude and ChatGPT plans are all you need.
        </strong>{" "}
        The same two seats with their normal limits, plus DeepSeek and Google
        models for when you hit one. There may be more than 10 spots
        for&nbsp;these.
      </p>

      <p className="mt-4">
        We&apos;ll host a training every two weeks on how to use these tools.
      </p>

      <p className="mt-4">
        To apply, you need to have made over $1,000 on Gumroad. Sign in with
        Gumroad, pick a grant, and tell us what you want to&nbsp;make.
      </p>

      <GrantActions applyUrl={APPLY_URL} />

      <SiteFooter />
    </main>
  );
}
