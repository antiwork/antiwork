import { Legal, Mail, Part } from "@/app/components/Legal";
import { social } from "@/app/social";

export const metadata = social({
  title: "Terms — Antiwork",
  description:
    "The terms of the Antiwork grants: who can apply, what a grant is, who decides, and who owns the work.",
  path: "/terms",
});

// Every line here is what the app and "Grants" in the README say the grant
// is. Change those, change this page.
export default function Terms() {
  return (
    <Legal title="Terms" changed="December 28, 2026">
      <p className="mt-4">
        These are the terms of the Antiwork grants. Antiwork is a Gumroad
        project. By sending an application you agree to them.
      </p>

      <Part name="Who can apply">
        <p>
          Anyone whose Gumroad account has made over $1,000 in lifetime sales,
          after refunds. You sign in with Gumroad so we can check.
        </p>
      </Part>

      <Part name="What a grant is for">
        <p>
          Making something: art, a film, a video game, music, a book, software,
          or something else. You tell us what when you apply.
        </p>
      </Part>

      <Part name="What a grant is">
        <p>
          Up to $2,000 a month: a seat on our Claude team, a seat on our ChatGPT
          workspace for Codex, and usage past the seats, up to $2,000 a month in
          all. It is accounts and usage, not money. There are 10 spots for 2027.
        </p>
      </Part>

      <Part name="Training">
        <p>
          We will host a training every two weeks on how to use these tools. It
          is for everyone who has a grant.
        </p>
      </Part>

      <Part name="Who decides">
        <p>
          Antiwork accepts or declines each application. Antiwork can end a
          grant at any time. When a grant ends, its seats end with it, and so
          does its key if it has one.
        </p>
      </Part>

      <Part name="Your work">
        <p>
          What you make is yours. A grant gives Antiwork no ownership of it.
        </p>
      </Part>

      <Part name="Your seats and your key">
        <p>
          They are for you alone. Do not share them. Your use of Claude and
          ChatGPT is also under Anthropic&apos;s and OpenAI&apos;s own terms.
        </p>
      </Part>

      <Part name="API keys">
        <p>
          A few grants also include an API key. Its limit, and whether that is
          once or for each month, is on your grant page. Everything sent with a
          key, and every reply, is stored and read by us. See{" "}
          <a href="/privacy" className="text-fg underline">
            Privacy
          </a>
          .
        </p>
      </Part>

      <Part name="Changes">
        <p>
          We may change these terms. The date at the top says when they last
          changed.
        </p>
      </Part>

      <Part name="Contact">
        <p>
          <Mail />
        </p>
      </Part>
    </Legal>
  );
}
