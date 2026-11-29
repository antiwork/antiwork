import type { Metadata } from "next";
import "./globals.css";
import { Analytics } from "@vercel/analytics/react";

export const metadata: Metadata = {
  title: "Antiwork",
  description:
    "On a mission to make work play. We build software that liberates creative builders from what they consider toil",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>
        {children}
        {/* Vercel Web Analytics only works when hosted on Vercel. */}
        {process.env.VERCEL && <Analytics />}
      </body>
    </html>
  );
}
