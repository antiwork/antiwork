// The card a link to antiwork.com unfurls into (X, iMessage, Slack, LinkedIn):
// one copy of its words and its picture for both halves of the app. The pages
// of the site read it in app/social.ts; the Worker writes it into the pages
// it answers a link reader with (index.js), since /apply and /grant send
// everyone else to Gumroad, and a preview of Gumroad's sign-in says nothing
// about the grant.
export const SITE = "https://antiwork.com";

export const CARD = {
  siteName: "Antiwork",
  title: "Antiwork — grants for Gumroad creators",
  description:
    "Make art, films, video games, music, books or software with up to $2,000 a month of Claude and Codex. To apply, you need to have made over $1,000 on Gumroad.",
  // public/og.png, drawn from docs/og-card.html.
  image: "/og.png",
  width: 1200,
  height: 630,
  alt: "Antiwork: grants for Gumroad creators, up to $2,000 a month of Claude and Codex to make art, films, video games, music, books and software",
};

function attribute(value) {
  return String(value).replace(
    /[&<>"]/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]
  );
}

// The card's tags for a page the Worker writes. `path` is the address the
// link was to, so the preview points back at it.
export function cardMeta(site, path) {
  const origin = String(site || SITE).replace(/\/+$/, "");
  const image = `${origin}${CARD.image}`;
  const tags = [
    ["name", "description", CARD.description],
    ["property", "og:type", "website"],
    ["property", "og:site_name", CARD.siteName],
    ["property", "og:title", CARD.title],
    ["property", "og:description", CARD.description],
    ["property", "og:url", `${origin}${path}`],
    ["property", "og:image", image],
    ["property", "og:image:width", CARD.width],
    ["property", "og:image:height", CARD.height],
    ["property", "og:image:alt", CARD.alt],
    ["name", "twitter:card", "summary_large_image"],
    ["name", "twitter:title", CARD.title],
    ["name", "twitter:description", CARD.description],
    ["name", "twitter:image", image],
    ["name", "twitter:image:alt", CARD.alt],
  ];
  return tags
    .map(
      ([kind, name, content]) =>
        `<meta ${kind}="${name}" content="${attribute(content)}">`
    )
    .join("\n");
}

// The programs that read a link to draw its preview. iMessage names itself
// as two of these (facebookexternalhit and Twitterbot).
const LINK_READERS =
  /Twitterbot|facebookexternalhit|Facebot|Slackbot|LinkedInBot|Discordbot|WhatsApp|TelegramBot|Pinterestbot|redditbot|Mastodon|Bluesky|Iframely|Embedly|SkypeUriPreview/i;

export function linkReader(request) {
  return LINK_READERS.test(request.headers.get("user-agent") || "");
}
