import type { Metadata } from "next";
import { Font } from "@/app/components/Font";
import { GumroadWordmark } from "@/app/components/GumroadWordmark";
import { Memo } from "@/app/components/Memo";

export const metadata: Metadata = {
  title: "Antiwork — We pay artists to make art.",
  description:
    "$10,000 to build your thing. Then up to $1,000,000, based on the concept. For artists with over $10,000 in lifetime Gumroad earnings.",
};

const HEADER = [
  ["To", "Artists with ideas"],
  ["From", "Gumroad, Inc."],
  ["Date", "December 13, 2026"],
  ["Re", "Money for your idea"],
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

      <dl className="mt-10 grid grid-cols-[64px_1fr] gap-y-1 border-y border-pill-border py-4 text-[14px]">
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
        We fund art like startups: money to start, more when it works.
      </p>

      <a
        href="https://gumroad.com"
        className="mt-14 inline-flex text-fg no-underline"
      >
        <GumroadWordmark height={24} />
      </a>

      <p className="mt-5">Sahil, Gianfranco and Ershad</p>

      <p className="mt-1 text-[14px] text-muted">
        with 100+ Gumroad alumni and 7,000+ investors
      </p>

      <a
        href="#"
        aria-label="Back to top"
        className="mt-10 inline-flex cursor-pointer items-center no-underline"
      >
        <Font text="A" color="var(--faint)" size={30} />
      </a>
    </main>
  );
}
