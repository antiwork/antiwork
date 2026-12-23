import type { Metadata } from "next";
import { CARD } from "@/worker/card";

// The metadata of a page that unfurls into the grant's card when its link is
// shared: the page's own title, description and address, with the one picture
// (public/og.png). A page's `openGraph` replaces the layout's whole, so each
// page that wants the card says all of it, through this.
export function social({
  title,
  description,
  path,
}: {
  title: string;
  description: string;
  path: string;
}): Metadata {
  const image = {
    url: CARD.image,
    width: CARD.width,
    height: CARD.height,
    alt: CARD.alt,
  };
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      siteName: CARD.siteName,
      title,
      description,
      url: path,
      images: [image],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image],
    },
  };
}
