import type { TurnInput, TurnResult } from "@/core/types";

/**
 * How the kiosk reaches the brain. Default: POST /api/turn.
 * Stub mode (?stub=1, or NEXT_PUBLIC_ENGINE_MODE=stub) answers in the browser from the
 * scripted stub engine, so every screen works with no engine. &pack=tv-retail picks TVs.
 * The stub is imported only in stub mode, so it is not part of the main bundle.
 */
export function engineMode(): { stub: boolean; pack: "ticketing" | "tv-retail" | "chennai-metro" } {
  if (typeof window === "undefined") return { stub: false, pack: "ticketing" };
  const q = new URLSearchParams(window.location.search);
  const stub = q.get("stub") === "1" || process.env.NEXT_PUBLIC_ENGINE_MODE === "stub";
  return { stub, pack: q.get("pack") === "tv-retail" ? "tv-retail" : "ticketing" };
}

export async function sendTurn(input: TurnInput): Promise<TurnResult> {
  const { stub, pack } = engineMode();
  if (stub) {
    const { stubHandleTurn } = await import("../../../fixtures/turns/stubEngine");
    return stubHandleTurn(input, pack === "tv-retail" ? "tv-retail" : "ticketing"); // the stub only knows the two demo packs
  }
  const res = await fetch("/api/turn", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(`turn_failed_${res.status}`);
  return (await res.json()) as TurnResult;
}
