import { Legal, Mail, Part } from "@/app/components/Legal";
import { social } from "@/app/social";

export const metadata = social({
  title: "Privacy — Antiwork",
  description:
    "What antiwork.com collects when you apply for a grant, who reads it, and where it is kept.",
  path: "/privacy",
});

// Every line here is what the code does: the sign-in and the form
// (worker/index.js), the grants table (worker/grants.js, worker/store.js),
// the key gateway (worker/gateway.js) and "Grants" in the README. Change the
// code, change this page.
export default function Privacy() {
  return (
    <Legal title="Privacy" changed="December 27, 2026">
      <p className="mt-4">
        Antiwork is a Gumroad project. This page says what antiwork.com collects
        when you apply for a grant, who reads it, and where it is kept.
      </p>

      <Part name="When you sign in">
        <p>
          You sign in with Gumroad. Gumroad tells us your user ID, name, email
          address, profile address, and your lifetime sales before and after
          refunds. We use that access once and do not keep it.
        </p>
        <p>
          If your sales are $1,000 or under, we store nothing. The sign-in
          leaves two cookies in your browser: one for 10 minutes while you are
          at Gumroad, and one for 2 hours that holds those details for the form.
        </p>
      </Part>

      <Part name="When you send a pitch">
        <p>
          We file your pitch, the grant you picked, your link if you gave one,
          and the Gumroad details above as an issue in a private GitHub
          repository.
        </p>
        <p>
          We also keep a row in our database: your name, email address, Gumroad
          user ID and profile, your sales after refunds, the grant you picked,
          and where your application or grant stands, with a history of its
          changes.
        </p>
      </Part>

      <Part name="Who reads it">
        <p>
          Gumclaw, our AI agent, checks applications every hour, writes a
          summary of each, and emails you from <Mail />: when we have your
          pitch, and when it is accepted or declined. A person at Antiwork
          decides.
        </p>
      </Part>

      <Part name="If you are accepted">
        <p>
          We invite your email address to our Claude team and to our ChatGPT
          workspace. Antiwork owns and administers both. Anthropic and OpenAI
          handle what you do there under their own terms and privacy policies.
        </p>
        <p>We also use your email address to invite you to the training.</p>
      </Part>

      <Part name="If your grant includes an API key">
        <p>
          Every $200 grant does, and a few $2,000 grants do. We store every
          request and every reply in full, with the time, the model, the token
          counts and the cost. We read them to learn what people build.
          Don&apos;t send what you want kept from us.
        </p>
        <p>
          Calls to DeepSeek and Google models go through our gateway to
          OpenRouter, which passes each one to a company that runs the model. We
          tell OpenRouter to use only companies that do not collect what you
          send. A key on a $2,000 grant can also call Anthropic, OpenAI, Google
          or DeepSeek directly.
        </p>
      </Part>

      <Part name="Where it is kept">
        <p>
          The site, the database and the stored calls are on Cloudflare, which
          also keeps logs of requests. The pitches are on GitHub.
        </p>
      </Part>

      <Part name="Questions">
        <p>
          To ask what we hold about you, or to ask us to delete it, write to{" "}
          <Mail />.
        </p>
      </Part>
    </Legal>
  );
}
