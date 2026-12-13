"use client";

import { useState, type ReactNode } from "react";

type Path = "idea" | "job";

const PINK = "#ec4899";

// The Worker in apply-worker/: Gumroad sign-in, the $10K check and the form.
const APPLY_URL = "https://apply.antiwork.com";

const STAGES = [
  {
    amount: "$10K",
    squares: 1,
    label: "Build your thing.",
    text: "You have an idea. We give you $10,000 so you can build it.",
  },
  {
    amount: "$100K",
    squares: 10,
    label: "Build more of it.",
    text: "Now the thing exists. If the concept holds up, we put in $100,000.",
  },
  {
    amount: "$1M",
    squares: 100,
    label: "Make it a AAA game.",
    text: "The budget to make it a AAA game.",
  },
];

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];

function Wire({ active }: { active: boolean }) {
  return (
    <svg
      width="2"
      height="26"
      className="mx-auto block overflow-visible"
      aria-hidden="true"
    >
      <line
        x1="1"
        y1="0"
        x2="1"
        y2="26"
        stroke={active ? PINK : "var(--faint)"}
        strokeWidth="2"
        strokeDasharray="4 4"
        className={active ? "memo-dash" : undefined}
      />
    </svg>
  );
}

function Fork({ path }: { path: Path | null }) {
  const branch = (d: string, active: boolean) => (
    <path
      d={d}
      fill="none"
      stroke={active ? PINK : "var(--faint)"}
      strokeWidth="2"
      strokeDasharray="4 4"
      vectorEffect="non-scaling-stroke"
      className={active ? "memo-dash" : undefined}
    />
  );
  return (
    <svg
      viewBox="0 0 100 26"
      preserveAspectRatio="none"
      className="block h-[26px] w-full overflow-visible"
      aria-hidden="true"
    >
      {branch("M50 0 V10 H24.5 V26", path === "idea")}
      {branch("M50 0 V10 H75.5 V26", path === "job")}
    </svg>
  );
}

function Box({
  children,
  active = false,
}: {
  children: ReactNode;
  active?: boolean;
}) {
  return (
    <div
      className="rounded-[10px] border bg-card px-3 py-2 text-center text-[13px] leading-[1.45] text-fg transition-colors duration-300"
      style={{ borderColor: active ? PINK : "var(--pill-border)" }}
    >
      {children}
    </div>
  );
}

function Branch({
  active,
  dim,
  answer,
  onChoose,
  steps,
}: {
  active: boolean;
  dim: boolean;
  answer: string;
  onChoose: () => void;
  steps: ReactNode[];
}) {
  return (
    <div
      className="transition-opacity duration-300"
      style={{ opacity: dim ? 0.4 : 1 }}
    >
      <button
        type="button"
        onClick={onChoose}
        aria-pressed={active}
        className="w-full cursor-pointer rounded-full border px-3 py-2 text-[13px] font-bold transition-colors duration-300"
        style={{
          borderColor: PINK,
          background: active ? PINK : "transparent",
          color: active ? "#ffffff" : "var(--fg)",
        }}
      >
        {answer}
      </button>
      {steps.map((step, i) => (
        <div key={i}>
          <Wire active={active} />
          <Box active={active}>{step}</Box>
        </div>
      ))}
    </div>
  );
}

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
      <span style={{ color: PINK }}>Option {number}</span> · {title}
    </p>
  );
}

function ApplyButton({ option }: { option: Path }) {
  return (
    <div className="mt-10">
      <a
        href={`${APPLY_URL}/start?option=${option}`}
        className="inline-flex items-center rounded-full border px-6 py-3 text-[15px] font-bold text-white no-underline"
        style={{ borderColor: PINK, background: PINK }}
      >
        Apply with Gumroad →
      </a>
      <p className="mt-3 text-[13px] text-muted">
        You sign in with Gumroad so we can check your lifetime earnings are over
        $10,000. Then you tell us what you want to make.
      </p>
    </div>
  );
}

export function Memo() {
  const [path, setPath] = useState<Path | null>(null);
  const [stage, setStage] = useState(0);
  const [day, setDay] = useState(4);

  const choose = (next: Path) => {
    setPath(next);
    document
      .getElementById(next)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const filled = STAGES[stage].squares;

  return (
    <>
      <p className="mt-10 text-[20px] text-fg">
        Antiwork is going to pay artists to make video games.
      </p>

      <p className="mt-8 text-[20px] text-fg">
        To apply, you must have made over <strong>$10,000</strong> in lifetime
        earnings on Gumroad.
      </p>

      <p className="mt-8 text-[20px] text-fg">
        There are two options. Pick yours.
      </p>

      <div className="mt-8">
        <div className="mx-auto max-w-[280px]">
          <Box>You have made over $10K on Gumroad</Box>
          <Wire active={path !== null} />
          <Box active={path !== null}>You want to make a video game</Box>
          <Wire active={path !== null} />
          <Box active={path !== null}>
            <strong>Is the idea your own?</strong>
          </Box>
        </div>
        <Fork path={path} />
        <div className="grid grid-cols-2 items-start gap-3">
          <Branch
            active={path === "idea"}
            dim={path === "job"}
            answer="Yes, it's mine"
            onChoose={() => choose("idea")}
            steps={[
              <>
                <strong>$10K</strong> to build your thing
              </>,
              <>
                <strong>$100K</strong> if the concept holds up
              </>,
              <>
                <strong>$1M</strong> to make it a AAA game
              </>,
            ]}
          />
          <Branch
            active={path === "job"}
            dim={path === "idea"}
            answer="No, I want a job"
            onChoose={() => choose("job")}
            steps={[
              <>
                Freelance: <strong>$50 an hour</strong>
              </>,
              <>
                or full time: <strong>$88K a year</strong>, with 1 day a week on
                your own concept
              </>,
            ]}
          />
        </div>
      </div>

      <section
        className="mt-16 transition-opacity duration-300"
        style={{ opacity: path === "job" ? 0.45 : 1 }}
        onClick={() => path === "job" && setPath("idea")}
      >
        <OptionHeading
          id="idea"
          number="1"
          title="For indies with their own idea"
        />

        <p className="mt-5 text-[20px] text-fg">
          We give you <strong>$10,000</strong> so you can build your thing.
        </p>

        <p className="mt-8 text-[20px] text-fg">
          And up to <strong>$1,000,000</strong> afterwards, based on the
          concept.
        </p>

        <figure className="mt-10">
          <div className="grid grid-cols-3 gap-3">
            {STAGES.map((s, i) => (
              <button
                key={s.amount}
                type="button"
                onClick={() => setStage(i)}
                aria-pressed={stage === i}
                className="cursor-pointer border-0 border-b-[3px] border-solid bg-transparent p-0 pb-2 text-left transition-colors duration-300"
                style={{
                  borderBottomColor: stage === i ? PINK : "var(--pill-border)",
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
                  background: i < filled ? PINK : "var(--card-border)",
                  transitionDelay: `${i < filled ? i * 6 : 0}ms`,
                }}
              />
            ))}
          </div>

          <figcaption className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[13px] text-muted">
            <span>
              Each square is $10,000. Each step is ten times the last.
            </span>
            <button
              type="button"
              onClick={() => setStage((stage + 1) % STAGES.length)}
              className="cursor-pointer rounded-full border px-4 py-[7px] text-[13px] font-bold text-white"
              style={{ borderColor: PINK, background: PINK }}
            >
              {stage === STAGES.length - 1 ? "Start over" : "Grow it 10×"}
            </button>
          </figcaption>
        </figure>

        <ol className="mt-10 list-none space-y-6 p-0">
          {STAGES.map((s, i) => (
            <li
              key={s.amount}
              className="transition-colors duration-300"
              style={{ color: i === stage ? "var(--fg)" : "var(--muted)" }}
            >
              <strong>{s.amount}.</strong> {s.text}
            </li>
          ))}
        </ol>

        <ApplyButton option="idea" />
      </section>

      <section
        className="mt-16 transition-opacity duration-300"
        style={{ opacity: path === "idea" ? 0.45 : 1 }}
        onClick={() => path === "idea" && setPath("job")}
      >
        <OptionHeading id="job" number="2" title="For people who want a job" />

        <p className="mt-5 text-[20px] text-fg">
          There are two ways to work with us. They are different paths.
        </p>

        <div className="mt-8 grid gap-3 sm:grid-cols-2">
          <div className="rounded-[12px] border border-pill-border bg-card px-5 py-4">
            <p className="m-0 text-[13px] uppercase tracking-[0.12em] text-muted">
              Hourly freelance
            </p>
            <p className="mt-2 text-[40px] font-bold leading-none tracking-[-0.04em] text-fg">
              $50
              <span className="text-[18px] tracking-normal text-muted">
                {" "}
                an hour
              </span>
            </p>
          </div>
          <div
            className="rounded-[12px] border bg-card px-5 py-4"
            style={{ borderColor: PINK }}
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
            <p className="mt-3 text-[13px] text-muted">
              Comes with your 20% time.
            </p>
          </div>
        </div>

        <p className="mt-10 text-[20px] text-fg">
          The real perk of full time is your 20% time: one day a week is yours
          to spend on your own concept, like at Google. Pick your day.
        </p>

        <p className="mt-8 text-[20px] text-fg">
          You would have to be very self-motivated.
        </p>

        <div className="mt-8 grid grid-cols-5 gap-2">
          {DAYS.map((d, i) => {
            const yours = i === day;
            return (
              <button
                key={d}
                type="button"
                onClick={() => setDay(i)}
                aria-pressed={yours}
                className="cursor-pointer rounded-[10px] border px-1 py-3 text-center transition-colors duration-300"
                style={{
                  borderColor: yours ? PINK : "var(--pill-border)",
                  background: yours ? PINK : "var(--card)",
                  color: yours ? "#ffffff" : "var(--fg)",
                }}
              >
                <span className="block text-[15px] font-bold">{d}</span>
                <span
                  className="mt-1 block text-[11px] leading-[1.3]"
                  style={{ color: yours ? "#ffffff" : "var(--muted)" }}
                >
                  {yours ? "yours" : "the job"}
                </span>
              </button>
            );
          })}
        </div>

        <ApplyButton option="job" />
      </section>
    </>
  );
}
