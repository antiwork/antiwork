import type { Metadata } from "next";
import { Font } from "@/app/components/Font";

export const metadata: Metadata = {
  title: "Antiwork — $10K for artists with ideas.",
  description:
    "Startup funding, applied to video games. Antiwork is giving $10,000 to artists with ideas so they can build their thing, and up to $1,000,000 afterwards based on the concept.",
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
    label: "Make it a AAA game.",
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
          Each step is ten times the last.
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
          <strong>$100K.</strong> Now the thing exists. If the concept holds up,
          we put in $100,000.
        </li>
        <li>
          <strong>$1M.</strong> The budget to make it a AAA game.
        </li>
      </ol>

      <p className="mt-14 text-[13px] uppercase tracking-[0.18em] text-muted">
        Or get paid while you build
      </p>

      <p className="mt-5">
        Alternatively, we pay you <strong>$50 an hour</strong>, which is $88,000
        a year, and you spend one day a week on your own concept. Like
        Google&apos;s 20% time.
      </p>

      <div className="mt-8 flex flex-wrap gap-x-10 gap-y-4">
        {[
          ["$50/hr", "what we pay"],
          ["$88K", "a year"],
          ["1 day a week", "on your own concept"],
        ].map(([n, l]) => (
          <div key={l}>
            <p className="m-0 text-[22px] font-bold text-fg">{n}</p>
            <p className="mt-1 text-[13px] text-muted">{l}</p>
          </div>
        ))}
      </div>

      <p className="mt-14 text-[13px] uppercase tracking-[0.18em] text-muted">
        Why
      </p>

      <p className="mt-5">
        Gumroad is a platform for creators and artists, built by creators and
        artists. This is the same idea, pointed at video games.
      </p>

      <p className="mt-6">
        Startups get a little money to build the first version, and more once
        the concept is there. We want to fund video games the same way.
      </p>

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
