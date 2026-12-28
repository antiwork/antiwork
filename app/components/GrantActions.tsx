"use client";

import { useEffect, useState } from "react";

type Spots = { taken: number; total: number };

// Only whole numbers that make sense are shown: anything else from the server
// counts as a failed fetch.
function parse(data: unknown): Spots | null {
  if (typeof data !== "object" || data === null) return null;
  const { taken, total } = data as Record<string, unknown>;
  if (
    typeof taken !== "number" ||
    typeof total !== "number" ||
    !Number.isInteger(taken) ||
    !Number.isInteger(total) ||
    total < 1 ||
    taken < 0
  )
    return null;
  return { taken, total };
}

// Both buttons share a shape. The first is filled with the text color, so it
// is black with white text in light mode and the reverse in dark mode; the
// other is the page color with a border of the text color. They stack at full
// width on a phone and sit side by side from 640px.
const BUTTON =
  "block w-full rounded-full border px-6 py-3 text-center font-bold no-underline sm:w-auto";
const LINK =
  "border-fg transition-opacity hover:opacity-80 active:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg";

// The two buttons and one quiet line under them: how many of the 2027 spots
// are taken. Once they all are, Apply says so and is no longer a link; the
// Worker answers /apply with the same (worker/index.js).
//
// The line keeps its height from the first paint, so nothing moves when the
// count arrives, and it stays empty when the fetch fails: a wrong number is
// never shown.
export function GrantActions({ applyUrl }: { applyUrl: string }) {
  const [spots, setSpots] = useState<Spots | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/spots", { signal: controller.signal, cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setSpots(parse(data)))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const full = spots !== null && spots.taken >= spots.total;

  return (
    <>
      <div className="mt-6 flex flex-col gap-3 sm:flex-row">
        {full ? (
          <span
            id="apply"
            aria-disabled="true"
            className={`${BUTTON} cursor-not-allowed border-pill-border text-muted`}
          >
            Full for 2027
          </span>
        ) : (
          <a
            id="apply"
            href={applyUrl}
            className={`${BUTTON} ${LINK} bg-fg text-bg`}
          >
            Apply
          </a>
        )}
        <a
          href="/grant"
          className={`${BUTTON} ${LINK} ${full ? "bg-fg text-bg" : "bg-bg text-fg"}`}
        >
          Your grant
        </a>
      </div>
      <p
        aria-live="polite"
        className={`mt-[13px] min-h-5 text-center text-[14px] leading-5 text-muted-2 transition-opacity duration-300 sm:text-left ${spots ? "opacity-100" : "opacity-0"}`}
      >
        {spots === null ? null : full ? (
          <>All {spots.total} spots for 2027 are taken.</>
        ) : (
          <>
            <span className="tabular-nums">
              {spots.taken}/{spots.total}
            </span>{" "}
            spots taken for 2027
          </>
        )}
      </p>
    </>
  );
}
