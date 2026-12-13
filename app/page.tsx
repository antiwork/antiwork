import type { Metadata } from "next";
import { Font } from "@/app/components/Font";

export const metadata: Metadata = {
  title: "Antiwork — $10K for artists with ideas.",
  description:
    "Antiwork is giving $10,000 to artists with ideas so they can build their thing, and up to $1,000,000 afterwards based on the concept.",
};

const HEADER = [
  ["To", "Artists with ideas"],
  ["From", "Antiwork"],
  ["Date", "December 13, 2026"],
  ["Re", "$10K to build your thing"],
];

const STEPS = [
  {
    amount: "$10K",
    label: "Build your thing.",
    height: 28,
    color: "var(--faint)",
  },
  {
    amount: "$100K",
    label: "Build more of it.",
    height: 76,
    color: "var(--muted)",
  },
  {
    amount: "$1M",
    label: "Make it AAA.",
    height: 148,
    color: "#ec4899",
  },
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

      <p className="mt-10 text-[20px] text-fg">
        Antiwork is going to give <strong>$10,000</strong> to artists with
        ideas, so they can build their thing.
      </p>

      <p className="mt-8 text-[20px] text-fg">
        And up to <strong>$1,000,000</strong> afterwards, based on the concept.
      </p>

      <figure className="mt-12">
        <div className="grid grid-cols-3 items-end gap-3">
          {STEPS.map((step) => (
            <div key={step.amount}>
              <p className="m-0 text-[clamp(22px,7.5vw,52px)] font-bold leading-none tracking-[-0.04em] text-fg">
                {step.amount}
              </p>
              <div
                className="mt-3 rounded-t-[6px]"
                style={{ height: step.height, background: step.color }}
              />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-3 border-t border-pill-border pt-3">
          {STEPS.map((step) => (
            <p key={step.amount} className="m-0 text-[13px] text-muted">
              {step.label}
            </p>
          ))}
        </div>
        <figcaption className="mt-6 text-[13px] text-muted">
          $10K → $100K → $1M. Each step is ten times the last.
        </figcaption>
      </figure>

      <p className="mt-14 text-[13px] uppercase tracking-[0.18em] text-muted">
        How it works
      </p>

      <ol className="mt-5 list-none space-y-6 p-0">
        <li>
          <strong>$10K.</strong> You have an idea. We give you $10,000 so you
          can build it.
        </li>
        <li>
          <strong>$100K.</strong> Now the thing exists. If the concept is there,
          we put in more.
        </li>
        <li>
          <strong>$1M.</strong> The budget to make it AAA.
        </li>
      </ol>

      <p className="mt-14 text-[13px] uppercase tracking-[0.18em] text-muted">
        Why
      </p>

      <p className="mt-5">
        We automated ourselves out of the work. Today one AI agent runs the
        company, and running it takes the founder about an hour a week.
      </p>

      <p className="mt-6">
        The same tools changed what one person can make. The kind of thing that
        used to need a studio can now start with one artist and an idea. The
        idea is the hard part, so that is what we want to fund.
      </p>

      <div className="mt-12 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-[12px] border border-[#ec4899] bg-[color:var(--card)] bg-card px-5 py-4 shadow-card-sm">
        <div className="flex-[1_1_260px]">
          <p className="m-0 text-[15px] font-bold text-fg">Have an idea?</p>
          <p className="mt-1 text-[13px] text-muted">
            Post your idea on X and tag @gumclaw. That&apos;s your pitch.
            Gumclaw, the agent that runs Antiwork, usually replies within the
            hour.
          </p>
        </div>
        <a
          href="https://x.com/intent/post?text=%40gumclaw%20"
          className="inline-flex items-center rounded-full border border-[#ec4899] bg-[#ec4899] px-4 py-[7px] text-[13px] font-bold text-white no-underline"
        >
          Pitch us on X →
        </a>
      </div>

      <p className="mt-12 text-[20px] text-fg">
        We automated ourselves out of the work. Now we&apos;re just having fun.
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
