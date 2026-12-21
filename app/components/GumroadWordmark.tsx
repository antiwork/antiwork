import { GUMROAD_WORDMARK_PATH } from "@/worker/marks";

// The Gumroad wordmark, in the color of the text around it.
export function GumroadWordmark({ height = 22 }: { height?: number }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 157 22"
      height={height}
      width={(157 / 22) * height}
      fill="none"
      role="img"
      aria-label="Gumroad"
    >
      <path fill="currentColor" d={GUMROAD_WORDMARK_PATH} />
    </svg>
  );
}
