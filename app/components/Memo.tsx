type Path = "idea" | "job";

// The one accent is the ink itself: black on white, white on black.
const INK = "var(--fg)";
const PAPER = "var(--bg)";

// The Worker in apply-worker/: Gumroad sign-in, the $10K check and the form.
const APPLY_URL = "https://apply.antiwork.com";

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
  return (
    <>
      <p className="mt-10 text-[20px] text-fg">
        We give artists tokens to make art. A film, a game, whatever it is.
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
          You get <strong>$10,000</strong> in tokens to build your thing.
          It&apos;s a grant. Yours to use.
        </p>

        <p className="mt-8 text-[20px] text-fg">What you make stays yours.</p>

        <ApplyButton option="idea" />
      </section>
    </>
  );
}
