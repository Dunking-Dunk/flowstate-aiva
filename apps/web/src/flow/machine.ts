import { createMachine, getNextSnapshot } from "xstate";
import type { FlowSpec } from "./spec";

/**
 * XState machine built from a pack's flow spec (task 1.4). It only answers "given this state and
 * this event, where next?": side effects (catalog, cart, payment) belong to the engine, which asks
 * the machine for every move. Global events (RESTART, TIMEOUT_30S) are added to every non-final
 * state unless the state defines its own.
 */
export function buildMachine(spec: FlowSpec) {
  const globalOn = Object.fromEntries(Object.entries(spec.global).map(([event, target]) => [event, { target }]));
  const states = Object.fromEntries(
    Object.entries(spec.states).map(([name, st]) => {
      if (st.type === "final") return [name, { type: "final" as const }];
      const own = Object.fromEntries(Object.entries(st.on).map(([event, target]) => [event, { target }]));
      return [name, { on: { ...globalOn, ...own } }];
    }),
  );
  return createMachine({ id: spec.id, initial: spec.initial, states } as never);
}

export type FlowMachine = ReturnType<typeof buildMachine>;

/** The state after `event` from `current`, or null when the flow does not allow that move. */
export function nextState(machine: FlowMachine, current: string, event: string): string | null {
  const snapshot = machine.resolveState({ value: current } as never);
  if (!snapshot.can({ type: event } as never)) return null;
  return String(getNextSnapshot(machine, snapshot, { type: event } as never).value);
}

/** Events the flow accepts from `current` (useful for guards such as "can this pack compare?"). */
export function eventsFrom(spec: FlowSpec, current: string): string[] {
  const st = spec.states[current];
  if (!st || st.type === "final") return [];
  return [...new Set([...Object.keys(spec.global), ...Object.keys(st.on)])];
}
