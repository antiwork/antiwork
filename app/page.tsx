import type { Metadata } from "next";
import { Font } from "@/app/components/Font";
import { GumroadWordmark } from "@/app/components/GumroadWordmark";

export const metadata: Metadata = {
  title: "Antiwork — hiring Gumroad creators",
  description:
    "antiwork is a remote part time only video game development studio by gumroad founder hiring gumroad creators to make games and films and more. $50 an hour. must have made $1,000 on gumroad.",
};

// The Worker in apply-worker/: Gumroad sign-in, the $1,000 check and the form.
const APPLY_URL = "https://apply.antiwork.com/start?option=hourly";

export default function Home() {
  return (
    <main
      className="mx-auto max-w-[640px] px-6 pb-16 pt-8 text-[18px] leading-[1.5] text-fg"
      style={{ fontFamily: "Allo, sans-serif" }}
    >
      <div id="top" className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <Font text="W" color="var(--fg)" size={28} />
          <span
            className="text-[40px] font-bold leading-none text-fg"
            style={{ fontFamily: "Helvetica, Arial, sans-serif" }}
          >
            Antiwork
          </span>
        </div>
        <a
          id="job"
          href={APPLY_URL}
          className="inline-flex items-center rounded-full px-5 py-2 text-[16px] no-underline"
          style={{ background: "var(--fg)", color: "var(--bg)" }}
        >
          apply
        </a>
      </div>

      <p className="mt-12">
        antiwork is a remote part time only video game development studio by
        gumroad founder hiring gumroad creators to make games and films and
        more.
      </p>

      <p className="mt-4">$50 an hour. must have made $1,000 on gumroad.</p>

      <p className="mt-4">
        <a href="mailto:sahil.lavingia@gmail.com" className="text-fg underline">
          questions?
        </a>
      </p>

      <a
        href="https://gumroad.com"
        aria-label="Gumroad"
        className="mt-16 flex border-t border-pill-border pt-6 text-fg no-underline"
      >
        <GumroadWordmark height={22} />
      </a>
    </main>
  );
}
