import type { Metadata } from "next";
import { Font } from "@/app/components/Font";
import { GumroadWordmark } from "@/app/components/GumroadWordmark";
import { Spots } from "@/app/components/Spots";

export const metadata: Metadata = {
  title: "Antiwork — token grants for Gumroad creators",
  description:
    "Antiwork gives token grants to Gumroad creators: up to $2,000 a month of Claude and Codex. To apply, you need to have made over $1,000 on Gumroad.",
};

// Answered by the app's Worker (worker/index.js): the Gumroad sign-in, the
// $1,000 check and the form.
const APPLY_URL = "/apply";

// Both buttons share a shape. Apply is filled with the text color, so it is
// black with white text in light mode and the reverse in dark mode; "Your
// grant" is the page color with a border of the text color. They stack at full
// width on a phone and sit side by side from 640px.
const BUTTON =
  "block w-full rounded-full border border-fg px-6 py-3 text-center font-bold no-underline transition-opacity hover:opacity-80 active:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg sm:w-auto";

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
        for Codex. When you hit a limit on either one, keep going. It&apos;s
        covered, up to $2,000 a month in all.
      </p>

      <p className="mt-4">
        It is all accounts, so there is nothing to set up. There is also a
        training session every week on working with AI.
      </p>

      <p className="mt-4">
        To apply, you need to have made over $1,000 on Gumroad. Sign in with
        Gumroad and tell us what you want to make.
      </p>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        <a id="apply" href={APPLY_URL} className={`${BUTTON} bg-fg text-bg`}>
          Apply
        </a>
        <a href="/grant" className={`${BUTTON} bg-bg text-fg`}>
          Your grant
        </a>
      </div>

      <Spots />

      {/* The footer: one quiet centered line, with the wordmark standing in for
          the word Gumroad. The link's label reads the whole line. */}
      <footer className="mt-auto flex justify-center pt-16">
        <a
          href="https://gumroad.com"
          aria-label="A Gumroad project"
          className="inline-flex items-center gap-[6px] rounded-sm text-[14px] leading-none text-muted-2 no-underline transition-colors hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-fg"
        >
          <span>A</span>
          <GumroadWordmark height={13} />
          <span>project</span>
        </a>
      </footer>
    </main>
  );
}
