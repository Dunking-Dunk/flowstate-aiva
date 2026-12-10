/**
 * The tap vocabulary is a shared contract and lives in `@/core/taps` (the brain reads the same
 * values). This file re-exports it so the screens keep importing from here.
 */
export { TAP, lineTap, phoneTap, phoneFromTap, emailTap, seatTap, showTap, ticketsTap, scanTap } from "@/core/taps";
export type { TapButton } from "@/core/taps";
