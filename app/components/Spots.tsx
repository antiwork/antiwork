"use client";

import { useEffect, useState } from "react";

type Spots = { taken: number; total: number };

// Only whole numbers that make sense together are shown: anything else from
// the server counts as a failed fetch.
function parse(data: unknown): Spots | null {
  if (typeof data !== "object" || data === null) return null;
  const { taken, total } = data as Record<string, unknown>;
  if (
    typeof taken !== "number" ||
    typeof total !== "number" ||
    !Number.isInteger(taken) ||
    !Number.isInteger(total) ||
    total < 1 ||
    taken < 0 ||
    taken > total
  )
    return null;
  return { taken, total };
}

// One quiet line under the buttons: how many of the 2027 spots are taken.
// The line keeps its height from the first paint, so nothing moves when the
// count arrives, and it stays empty when the fetch fails: a wrong number is
// never shown.
export function Spots() {
  const [spots, setSpots] = useState<Spots | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/spots", { signal: controller.signal, cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setSpots(parse(data)))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  return (
    <p
      aria-live="polite"
      className={`mt-4 h-[14px] text-center text-[14px] leading-none text-muted-2 transition-opacity duration-300 sm:text-left ${spots ? "opacity-100" : "opacity-0"}`}
    >
      {spots ? (
        <>
          <span className="tabular-nums">
            {spots.taken}/{spots.total}
          </span>{" "}
          spots taken for 2027
        </>
      ) : null}
    </p>
  );
}
