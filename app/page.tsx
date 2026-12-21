import type { Metadata } from "next";
import { Font } from "@/app/components/Font";
import { GumroadWordmark } from "@/app/components/GumroadWordmark";

export const metadata: Metadata = {
  title: "Antiwork — token grants for Gumroad creators",
  description:
    "Antiwork gives token grants to Gumroad creators. To apply, you need to have made over $1,000 on Gumroad.",
};

// The Worker in apply-worker/: Gumroad sign-in, the $1,000 check and the form.
const APPLY_URL = "https://apply.antiwork.com/start?option=idea";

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
        Gumroad creators.
      </p>

      <p className="mt-4">
        To apply, you need to have made over $1,000 on Gumroad.
      </p>

      <p className="mt-4 flex gap-5">
        <a id="apply" href={APPLY_URL} className="text-fg underline">
          Apply
        </a>
        <a href="mailto:sahil.lavingia@gmail.com" className="text-fg underline">
          Questions?
        </a>
      </p>

      <a
        href="https://gumroad.com"
        aria-label="Gumroad"
        className="mt-auto flex pt-16 text-fg no-underline"
      >
        <GumroadWordmark height={22} />
      </a>
    </main>
  );
}
