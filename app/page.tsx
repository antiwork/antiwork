import type { Metadata } from "next";
import { Font } from "@/app/components/Font";
import { GumroadWordmark } from "@/app/components/GumroadWordmark";

export const metadata: Metadata = {
  title: "Antiwork — hiring Gumroad creators",
  description:
    "Antiwork is a remote, part-time-only video game studio by the founder of Gumroad, hiring Gumroad creators to make games, films and more.",
};

// The Worker in apply-worker/: Gumroad sign-in, the $10K check and the form.
const APPLY_URL = "https://apply.antiwork.com/start?option=hourly";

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
        Antiwork is a remote, part-time-only video game studio by the founder of
        Gumroad, hiring Gumroad creators to make games, films and more.
      </h1>

      <p className="mt-5 text-[18px]">
        Apply with Gumroad, so we can see your work.
      </p>

      <a
        id="job"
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

      <p className="mt-8 text-[15px]">
        $50 an hour. For creators who have made over $10,000 on Gumroad.
      </p>

      <a
        href="https://gumroad.com"
        aria-label="Gumroad"
        className="mt-16 flex text-fg no-underline"
      >
        <GumroadWordmark height={22} />
      </a>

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
