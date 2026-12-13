import { RedirectPage } from "@/app/components/RedirectPage";

// The architecture/showcase moved to the agent's own site; keep the public
// link that used to live here working instead of 404ing.
export default function Skills() {
  return <RedirectPage to="https://gumclaw.github.io/how-i-work/skills.html" />;
}
