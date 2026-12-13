import type { Metadata } from "next";
import { Font } from "@/app/components/Font";
import { Memo } from "@/app/components/Memo";

export const metadata: Metadata = {
  title: "Antiwork — $10K for artists with ideas.",
  description:
    "Startup funding, applied to video games. $10,000 for artists with ideas to build their thing, and up to $1,000,000 afterwards. Or a job at $50 an hour with one day a week for your own concept. For creators who have made over $10,000 on Gumroad.",
};

const HEADER = [
  ["To", "Artists with ideas"],
  ["From", "Antiwork"],
  ["Date", "December 13, 2026"],
  ["Re", "Money for your idea, or a job"],
];

export default function Home() {
  return (
    <main className="mx-auto max-w-[640px] px-6 pb-16 pt-8 font-mono text-[16px] leading-[1.7] text-fg">
      <div id="top" className="flex items-center gap-2">
        <Font text="W" color="var(--fg)" size={28} />
        <span
          className="text-[40px] font-bold leading-none text-fg"
          style={{ fontFamily: "Helvetica, Arial, sans-serif" }}
        >
          Antiwork
        </span>
      </div>

      <p className="mt-10 text-[13px] uppercase tracking-[0.18em] text-muted">
        Memo
      </p>

      <dl className="mt-4 grid grid-cols-[64px_1fr] gap-y-1 border-y border-pill-border py-4 text-[14px]">
        {HEADER.map(([term, value]) => (
          <div key={term} className="contents">
            <dt className="uppercase tracking-[0.12em] text-muted">{term}</dt>
            <dd className="m-0 text-fg">{value}</dd>
          </div>
        ))}
      </dl>

      <h1 className="mt-10 text-[clamp(40px,11vw,68px)] font-bold leading-[1.05] tracking-[-0.04em] text-fg">
        Make <span className="memo-work">work</span>{" "}
        <span className="memo-play">play.</span>
      </h1>

      <Memo />

      <p className="mt-16 border-t border-pill-border pt-6 text-[13px] uppercase tracking-[0.18em] text-muted">
        Why
      </p>

      <p className="mt-5">
        Gumroad is a platform for creators and artists, built by them. This is
        the same idea, pointed at video games.
      </p>

      <p className="mt-6">
        Startups get a little money to build the first version, and more once
        the concept is there. We want to fund video games the same way.
      </p>

      <a
        href="#"
        aria-label="Back to top"
        className="mt-14 inline-flex cursor-pointer items-center no-underline"
      >
        <Font text="A" color="var(--faint)" size={30} />
      </a>
    </main>
  );
}
