import type { Metadata } from "next";
import { Font } from "@/app/components/Font";
import { Memo } from "@/app/components/Memo";

export const metadata: Metadata = {
  title: "Antiwork — Hiring artists. Funding indies.",
  description:
    "Antiwork Studios is working on a game and hiring artists: $88K a year, remote, with 20% time on your own game. And a fund for indies: $10K for your own idea, up to $1M after.",
};

const HEADER = [
  ["To", "Artists with ideas"],
  ["From", "Antiwork"],
  ["Date", "December 13, 2026"],
  ["Re", "A job, or money for your idea"],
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

      <Memo />

      <p className="mt-16 border-t border-pill-border pt-6 text-[13px] uppercase tracking-[0.18em] text-muted">
        Why
      </p>

      <p className="mt-5">
        Gumroad is by and for creators and artists. So is this.
      </p>

      <p className="mt-6">
        We fund games like startups: money to start, more when it works.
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
