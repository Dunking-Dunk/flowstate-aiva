import type { BusEnvelope, BusEvent, LangCode } from "./types";

type Handler = (e: BusEnvelope) => void;

/** Tiny typed event bus. Analytics, the JSONL logger and the UI subscribe to it. */
export class EventBus {
  private handlers = new Map<string, Set<Handler>>();
  private any = new Set<Handler>();

  on<T extends BusEvent["type"]>(
    type: T,
    handler: (e: Extract<BusEnvelope, { type: T }>) => void,
  ): () => void {
    const set = this.handlers.get(type) ?? new Set<Handler>();
    set.add(handler as Handler);
    this.handlers.set(type, set);
    return () => set.delete(handler as Handler);
  }

  onAny(handler: Handler): () => void {
    this.any.add(handler);
    return () => this.any.delete(handler);
  }

  emit(
    event: BusEvent,
    ctx: { sessionId: string; pack: string; lang: LangCode },
  ): BusEnvelope {
    const envelope = { ...event, ...ctx, ts: Date.now() } as BusEnvelope;
    this.handlers.get(event.type)?.forEach((h) => h(envelope));
    this.any.forEach((h) => h(envelope));
    return envelope;
  }
}

export const bus = new EventBus();
