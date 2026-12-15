import type { Metadata } from "next";
import { Font } from "@/app/components/Font";
import { GumroadWordmark } from "@/app/components/GumroadWordmark";

export const metadata: Metadata = {
  title: "Antiwork — token grants for artists",
  description:
    "$10,000 in tokens to make art. A grant, for artists who have earned over $10,000 on Gumroad.",
};

// The Worker in apply-worker/: Gumroad sign-in, the $10K check and the form.
const APPLY_URL = "https://apply.antiwork.com/start?option=idea";

const GET = [
  <>
    <strong>$10,000</strong> in tokens to make art.
  </>,
  "A film, a game, whatever it is.",
  "It's a grant. What you make stays yours.",
  <>
    For artists who have earned over <strong>$10,000</strong> on Gumroad.
  </>,
];

const FAQ: [string, string][] = [
  [
    "What are tokens?",
    "What AI models run on. You get one key that works with Claude, GPT, Gemini and DeepSeek, with $10,000 on it.",
  ],
  [
    "What can I make?",
    "Art. A film, a game, whatever it is. Your idea, made your way.",
  ],
  [
    "Who can apply?",
    "Anyone who has earned over $10,000 on Gumroad. You sign in with Gumroad, so we can see that.",
  ],
  [
    "What do you want back?",
    "Nothing. It's a grant. What you make stays yours.",
  ],
  [
    "How do I apply?",
    "Sign in with Gumroad and tell us what you want to make. That's the whole form.",
  ],
  ["Why?", "Gumroad is by and for creators and artists. So is this."],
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

      <h1 className="mt-10 text-[20px] font-bold leading-[1.5] text-fg">
        Antiwork — token grants for artists
      </h1>

      <ul className="mt-5 list-disc space-y-1 pl-5 text-[18px]">
        {GET.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>

      <a
        id="idea"
        href={APPLY_URL}
        className="mt-8 inline-flex items-center rounded-full border px-6 py-3 text-[15px] font-bold no-underline"
        style={{
          borderColor: "var(--fg)",
          background: "var(--fg)",
          color: "var(--bg)",
        }}
      >
        Apply with Gumroad →
      </a>

      <h2 className="mt-16 border-t border-pill-border pt-6 text-[20px] font-bold text-fg">
        FAQ
      </h2>

      <dl className="mt-5 space-y-6">
        {FAQ.map(([question, answer]) => (
          <div key={question}>
            <dt className="font-bold text-fg">{question}</dt>
            <dd className="m-0 mt-1 text-fg">{answer}</dd>
          </div>
        ))}
        <div>
          <dt className="font-bold text-fg">Who is behind this?</dt>
          <dd className="m-0 mt-3 text-fg">
            <a
              href="https://gumroad.com"
              className="inline-flex text-fg no-underline"
            >
              <GumroadWordmark height={22} />
            </a>
            <span className="mt-2 block">
              Gumroad, Inc., with 100+ alumni and 7,000+ investors.
            </span>
          </dd>
        </div>
      </dl>

      <a
        href="#"
        aria-label="Back to top"
        className="mt-12 inline-flex cursor-pointer items-center no-underline"
      >
        <Font text="A" color="var(--faint)" size={30} />
      </a>
    </main>
  );
}
