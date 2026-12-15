"use client";

import { useState } from "react";

type Path = "idea" | "job";

// The one accent is the ink itself: black on white, white on black.
const INK = "var(--fg)";
const PAPER = "var(--bg)";

// The Worker in apply-worker/: Gumroad sign-in, the $10K check and the form.
const APPLY_URL = "https://apply.antiwork.com";

const STAGES = [
  { amount: "$10K", squares: 1, label: "Build it." },
  { amount: "$1M", squares: 100, label: "Make it big." },
];

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];

// The studio's job and hourly work are hidden for now: the memo is the fund
// alone. Turn this on, and add fulltime and hourly to OPEN_OPTIONS in
// apply-worker/wrangler.jsonc, to show them again.
const SHOW_STUDIO: boolean = false;

function OptionHeading({
  id,
  number,
  title,
}: {
  id: string;
  number: string;
  title: string;
}) {
  return (
    <p
      id={id}
      className="scroll-mt-6 border-t border-pill-border pt-6 text-[13px] uppercase tracking-[0.18em] text-muted"
    >
      <span style={{ color: INK }}>Option {number}</span> · {title}
    </p>
  );
}

function ApplyButton({ option }: { option: Path }) {
  return (
    <div className="mt-10">
      <a
        href={`${APPLY_URL}/start?option=${option}`}
        className="inline-flex items-center rounded-full border px-6 py-3 text-[15px] font-bold no-underline"
        style={{ borderColor: INK, background: INK, color: PAPER }}
      >
        Apply with Gumroad →
      </a>
    </div>
  );
}

export function Memo() {
  const [stage, setStage] = useState(0);

  const filled = STAGES[stage].squares;

  return (
    <>
      <p className="mt-10 text-[20px] text-fg">
        We pay artists to make art. A film, a game, whatever it is.
      </p>

      <p className="mt-6 text-[20px] text-fg">
        If you&apos;ve earned over <strong>$10,000</strong> on Gumroad, this is
        for you.
      </p>

      {SHOW_STUDIO && (
        <section className="mt-16">
          <OptionHeading id="job" number="1" title="Antiwork Studios" />

          <p className="mt-5 text-[20px] text-fg">
            Antiwork Studios is working on a game. We&apos;re hiring artists.
          </p>

          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            <div
              className="rounded-[12px] border bg-card px-5 py-4"
              style={{ borderColor: INK }}
            >
              <p className="m-0 text-[13px] uppercase tracking-[0.12em] text-muted">
                Full time
              </p>
              <p className="mt-2 text-[40px] font-bold leading-none tracking-[-0.04em] text-fg">
                $88K
                <span className="text-[18px] tracking-normal text-muted">
                  {" "}
                  a year
                </span>
              </p>
              <ul className="mt-4 list-none space-y-1 p-0 text-[14px] text-fg">
                <li>Remote</li>
                <li>35 hours a week</li>
                <li>No healthcare</li>
                <li style={{ color: INK }}>
                  <strong>20% time on your own game</strong>
                </li>
              </ul>
            </div>
            <div className="rounded-[12px] border border-pill-border bg-card px-5 py-4">
              <p className="m-0 text-[13px] uppercase tracking-[0.12em] text-muted">
                Looking for less?
              </p>
              <p className="mt-2 text-[40px] font-bold leading-none tracking-[-0.04em] text-fg">
                $50
                <span className="text-[18px] tracking-normal text-muted">
                  {" "}
                  an hour
                </span>
              </p>
              <ul className="mt-4 list-none space-y-1 p-0 text-[14px] text-fg">
                <li>Up to 35 hours a week</li>
              </ul>
            </div>
          </div>

          <p
            className="mt-12 text-[clamp(32px,9vw,52px)] font-bold leading-[1.05] tracking-[-0.04em]"
            style={{ color: INK }}
          >
            20% time.
          </p>

          <p className="mt-4 text-[20px] text-fg">
            Full time, Wednesday is for your own game. We want you to use it.
          </p>

          <div className="mt-8 grid grid-cols-5 gap-2">
            {DAYS.map((d) => {
              const yours = d === "Wed";
              return (
                <div
                  key={d}
                  className="rounded-[10px] border px-1 py-3 text-center"
                  style={{
                    borderColor: yours ? INK : "var(--pill-border)",
                    background: yours ? INK : "var(--card)",
                    color: yours ? PAPER : "var(--fg)",
                  }}
                >
                  <span className="block text-[15px] font-bold">{d}</span>
                  <span
                    className="mt-1 block text-[11px] leading-[1.3]"
                    style={{ color: yours ? PAPER : "var(--muted)" }}
                  >
                    {yours ? "yours" : "the job"}
                  </span>
                </div>
              );
            })}
          </div>

          <p className="mt-8 text-[20px] text-fg">
            You&apos;d have to be very self-motivated.
          </p>

          <ApplyButton option="job" />
        </section>
      )}

      <section
        id={SHOW_STUDIO ? undefined : "idea"}
        className={SHOW_STUDIO ? "mt-16" : "mt-0"}
      >
        {SHOW_STUDIO && (
          <>
            <OptionHeading id="idea" number="2" title="The fund" />
            <p className="mt-5 text-[20px] text-fg">
              For indies with their own idea.
            </p>
          </>
        )}

        <p className="mt-8 text-[20px] text-fg">
          You get <strong>$10,000</strong> to build your thing. It&apos;s a
          grant. Yours to keep.
        </p>

        <p className="mt-8 text-[20px] text-fg">
          If it&apos;s working, we&apos;ll back you with up to{" "}
          <strong>$1,000,000</strong> in tokens, enough to bring on a team of
          creative partners.
        </p>

        <p className="mt-8 text-[20px] text-fg">
          It stays yours. You and your partners run it. We&apos;re the backer in
          the corner: mostly quiet, there when you want us.
        </p>

        <p className="mt-8 text-[20px] text-fg">
          When it makes money, we get back what we put in. After that, we split
          it 50/50.
        </p>

        <figure className="mt-10">
          <div className="grid grid-cols-2 gap-3">
            {STAGES.map((s, i) => (
              <button
                key={s.amount}
                type="button"
                onClick={() => setStage(i)}
                aria-pressed={stage === i}
                className="cursor-pointer border-0 border-b-[3px] border-solid bg-transparent p-0 pb-2 text-left transition-colors duration-300"
                style={{
                  borderBottomColor: stage === i ? INK : "var(--pill-border)",
                }}
              >
                <span
                  className="block text-[clamp(22px,7.5vw,52px)] font-bold leading-none tracking-[-0.04em] transition-colors duration-300"
                  style={{ color: i <= stage ? "var(--fg)" : "var(--faint)" }}
                >
                  {s.amount}
                </span>
                <span className="mt-2 block text-[13px] leading-[1.4] text-muted">
                  {s.label}
                </span>
              </button>
            ))}
          </div>

          <div
            className="mt-6 grid grid-cols-[repeat(20,minmax(0,1fr))] gap-[3px]"
            role="img"
            aria-label={`${filled} of 100 squares filled. Each square is $10,000.`}
          >
            {Array.from({ length: 100 }, (_, i) => (
              <div
                key={i}
                className="aspect-square rounded-[3px] transition-colors duration-300"
                style={{
                  background: i < filled ? INK : "var(--card-border)",
                  transitionDelay: `${i < filled ? i * 6 : 0}ms`,
                }}
              />
            ))}
          </div>

          <figcaption className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[13px] text-muted">
            <span>One square is $10,000.</span>
            <button
              type="button"
              onClick={() => setStage((stage + 1) % STAGES.length)}
              className="cursor-pointer rounded-full border px-4 py-[7px] text-[13px] font-bold"
              style={{ borderColor: INK, background: INK, color: PAPER }}
            >
              {stage === STAGES.length - 1 ? "Start over" : "100× it"}
            </button>
          </figcaption>
        </figure>

        <ApplyButton option="idea" />
      </section>
    </>
  );
}
