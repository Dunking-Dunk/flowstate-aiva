import { createEngine, loadPack } from "@/engine";
import { fareBetween } from "./metroData";
import { appendTurn, turnRecord } from "@/modules/analytics/conversations";
import { appendRecord, attachJsonlLogger } from "@/modules/analytics/logger";
import { loadCatalog } from "@/modules/catalog/catalog";
import { createLlmFromEnv, type LlmEnv, type LlmNlu } from "@/modules/llm";
import { SimulatedNotify } from "@/modules/notify/simulated";
import { DemoPayment } from "@/modules/payment/demo";
import { postgresCatalog } from "@/modules/postgres/catalog";
import { mirrorAudit, mirrorEvent, mirrorCallCancelled, mirrorOrder, mirrorTurn } from "@/modules/postgres/mirror";
import { effectiveSave, summaryOf } from "./dataPolicy";
import { accepted, sendWebhook, type OrderPayload } from "./destinations";
import { maybePurge } from "./retention";
import { dbEnabled } from "@/modules/postgres/pool";
import { PostgresSessionStore } from "@/modules/postgres/sessions";
import { PostgresSeats } from "@/modules/postgres/seats";
import { MemorySeats } from "@/modules/seats/memory";
import { sharedMap } from "./shared";
import { offeredPacks } from "./verticals";
import { createRegistry } from "./builtins";
import { loadConfig, type AppConfig } from "./config";
import { integrations } from "./integrations";
import { ReceiptNotify, emailConfig, smsConfig, whatsappConfig } from "@/modules/notify/providers";
import { Payments } from "@/modules/payment/payments";
import { publicBase, saveReceipt } from "@/modules/payment/receipts";
import { stripeConfig } from "@/modules/payment/stripe";
import crypto from "node:crypto";
import { TAP } from "./taps";
import { QueuedNotify } from "@/modules/notify/queue";
import { paymentFor, stagesFor, sellingFor } from "./presets";
import { bus } from "./events";
import { MemorySessionStore } from "./sessionStore";
import { ShopMismatch, ShopUnavailable, configFor, identityFor, shopKey, type Identity } from "./shops";
import type { FlowState, TurnInput, TurnResult } from "./types";

/**
 * Composition root (server only): builds the real ports and hands them to the brain.
 * One session store, payment module and log subscriber per process, kept on globalThis
 * because Next.js can load a module more than once.
 */
interface Platform {
  /** In memory; with DATABASE_URL set, also kept in Postgres behind each save so a restart does not drop customers. */
  sessions: MemorySessionStore | PostgresSessionStore;
  payment: DemoPayment;
  notify: SimulatedNotify;
  /**
   * Language-model understanding (T1.8). Built once: its memory of repeated phrases and its usage counts live in
   * the object. It does nothing without LLM_PROVIDER, LLM_API_KEY and LLM_MODEL.
   */
  llm: LlmNlu;
  lastState: Map<string, FlowState>;
  /** Whether the JSONL log is switched on; the bus itself always delivers. */
  logging: boolean;
  /** The turn in progress for each session, so one session's turns never overlap. */
  queue: Map<string, Promise<unknown>>;
}

const holder = globalThis as typeof globalThis & { __aivaPlatform?: Platform };

export function getPlatform(): Platform {
  if (!holder.__aivaPlatform) {
    holder.__aivaPlatform = {
      sessions: dbEnabled() ? new PostgresSessionStore() : new MemorySessionStore(),
      payment: new DemoPayment(),
      notify: new SimulatedNotify(),
      llm: createLlmFromEnv(process.env as LlmEnv),
      lastState: new Map(),
      logging: true,
      queue: new Map(),
    };
    attachJsonlLogger(bus, undefined, () => holder.__aivaPlatform!.logging);
    // The second copy (see modules/postgres/mirror.ts): the same events, in the background, when a database is configured.
    if (dbEnabled()) bus.onAny((event) => void (holder.__aivaPlatform!.logging && mirrorEvent(event)));
  }
  return holder.__aivaPlatform;
}

/**
 * The catalog a turn uses. From the files by default. With CATALOG_SOURCE=postgres and a database that has this pack's catalog: from the database (read into
 * memory, so the turn makes no query). If the database has none, or is down, the files answer: a store never loses its catalog to a database problem.
 */
async function catalogFor(pack: string, shopId?: string) {
  // A shop other than the single-shop install has its catalog in the database (a copy of the template's at first); the files are its safety net when the database is down.
  if (shopId || process.env.CATALOG_SOURCE?.trim().toLowerCase() === "postgres") {
    const fromDb = await postgresCatalog(pack, shopId);
    if (fromDb) return fromDb;
  }
  return loadCatalog(pack);
}

/** Loads and checks the whole configuration; throws ConfigError when it is wrong. */
export function checkConfig(onOverrideIgnored?: (reason: string) => void): AppConfig {
  const registry = createRegistry();
  return loadConfig(undefined, undefined, (config) => void registry.resolve(config), onOverrideIgnored);
}

/** For the health check: also proves the active pack's data loads, so turns can succeed. */
export function checkReady(): AppConfig {
  const config = checkConfig();
  loadPack(config.activePack);
  loadCatalog(config.activePack);
  return config;
}

const STAFF_WAIT_MS = 2 * 60 * 60 * 1000;

function inOrder<T>(sessionId: string, work: () => Promise<T>): Promise<T> {
  const { queue } = getPlatform();
  const next = (queue.get(sessionId) ?? Promise.resolve()).then(work, work);
  const settled = next.then(
    () => {},
    () => {},
  );
  queue.set(sessionId, settled);
  void settled.then(() => {
    if (queue.get(sessionId) === settled) queue.delete(sessionId);
  });
  return next;
}

/** One customer turn: run the brain with the real ports, then publish what happened. */
export function runTurn(input: TurnInput, resolved?: Identity): Promise<TurnResult> {
  return inOrder(input.sessionId, async () => {
    let identity = resolved;
    if (!identity) {
      const r = await identityFor(input.shopId, input.kioskId); // the voice agent names its shop in the body; a browser's identity came from its cookie
      if (!r.ok) throw new ShopUnavailable(r.error);
      identity = r.identity;
    }
    const config = configFor(identity, () => checkConfig());
    const { sessions, payment, notify, llm } = getPlatform();
    // A running session keeps its pack and its shop, and no other shop may take part in it. A new config applies from the next customer.
    const known = await sessions.get(input.sessionId);
    const running = known && known.state !== "END" ? known : null;
    if (running && shopKey(running) !== shopKey(identity)) throw new ShopMismatch();
    // A counter that does two things starts the visit with what the customer picked, if the counter offers it.
    const asked = input.pack && offeredPacks(config).includes(input.pack) ? input.pack : undefined;
    const pack = running?.pack ?? asked ?? (known && shopKey(known) === shopKey(identity) ? known.pack : undefined) ?? config.activePack;
    const shop = { shopId: identity.shopId, kioskId: identity.kioskId };
    input = { ...input, shopId: shop.shopId, kioskId: shop.kioskId };
    const selling = sellingFor(config, pack); // the counter's preset and switches
    // How this counter takes money, and where receipts go. A preview never reaches Stripe, WhatsApp or email.
    const preview = identity.preview === true;
    const online = integrations();
    const chosen = paymentFor(config, pack);
    const method = chosen === "none" ? "none" : preview ? "demo" : chosen === "counter" ? "counter" : online.online === "demo" ? "demo" : "stripe";
    const stages = stagesFor(config, pack);
    const channel = { qr: stages.receipt?.qr !== false, whatsapp: stages.receipt?.whatsapp !== false, email: stages.receipt?.email !== false, sms: stages.receipt?.sms !== false };
    const base = publicBase();
    const payments = new Payments(method, payment, preview ? null : stripeConfig(), `${base ?? "http://localhost:3000"}/pay/done`);
    const real = !preview && (online.whatsapp || online.email || online.sms);
    const engine = createEngine({
      severalProducts: selling.severalProducts === false ? false : undefined, // it can only switch off: the pack says whether it can at all
      upsell: selling.upsell,
      pictures: selling.pictures,
      needs: stages.needs,
      cards: stages.cards,
      compare: stages.compare,
      offers: stages.offers,
      ports: {
        catalog: await catalogFor(pack, shop.shopId),
        payment: payments,
        notify: real ? new QueuedNotify(new ReceiptNotify(whatsappConfig(), emailConfig(), fetch, smsConfig()), shop) : notify,
        sessions,
        // A preview picks seats of its own, so an admin trying a counter out takes none from a customer.
        seats: preview ? new MemorySeats(shopKey(shop), Date.now, sharedMap("previewSeats")) : dbEnabled() ? new PostgresSeats(shopKey(shop)) : new MemorySeats(shopKey(shop)),
        receipts: {
          phone: channel.whatsapp || (channel.sms && online.sms),
          autoPrint: !preview && stages.receipt?.print === true,
          channels: () => ({ whatsapp: !preview && channel.whatsapp && online.whatsapp, email: !preview && channel.email && online.email, sms: !preview && channel.sms && online.sms }),
          save: async (receipt) => (preview || !base || !channel.qr ? undefined : saveReceipt({ ...receipt, shopId: shop.shopId, shopName: identity.shop?.name, createdAt: Date.now() }, base)),
        },
      },
      // An order staff must find again, or Stripe must name, or one that holds seats, gets a number that does not come round again soon.
      ...(method === "demo" && !dbEnabled() ? {} : { newOrderId: () => `AIVA-${crypto.randomInt(100_000, 1_000_000)}` }),
      defaultPack: pack,
      phrases: config.agent?.phrases,
      timezone: identity.shop?.timezone, // the hours an item is served are the shop's own
      confidenceThreshold: config.thresholds.sttConfidence,
      maxQuestions: config.thresholds.maxQuestions,
      // A pack may price a fare per pair of stations (attrs.fare = "od"): the OFFICIAL fare from this kiosk's station to the destination.
      priceItem: (item, { slots }) => {
        if (item.attrs.kind === "station" && typeof item.attrs.station === "string") {
          const fare = fareBetween(config.kioskStation, item.attrs.station);
          return fare === null ? item : { ...item, price: fare };
        }
        if (item.attrs.fare !== "od") return item;
        const destination = slots.destination?.value;
        const fare = typeof destination === "string" ? fareBetween(config.kioskStation, destination) : null;
        return fare === null ? item : { ...item, price: fare * Number(item.attrs.fareMultiplier ?? 1) };
      },
      // Switched off in the settings means rules only, even with a key.
      llm: config.modules["nlu.llm"]?.enabled === false ? null : llm,
    });
    const result = await engine.handleTurn(input);
    // The store never reads the engine's state; the screen's banner says staff were called.
    if (result.view.banner === "staff_requested") {
      if (result.view.state === "IDLE") {
        // Workaround: called from the greeting, the kiosk stays on the greeting and the engine
        // would answer every later shopper with the staff line. Log the call, then start clean.
        await sessions.delete(input.sessionId);
        if (!result.events.some((e) => e.type === "session.closed")) {
          result.events.push({ type: "session.closed", reason: "staff" });
        }
      } else {
        sessions.hold(input.sessionId, STAFF_WAIT_MS);
      }
    }
    if (identity.preview) return result; // an admin trying a counter out: no conversation, no figures, no order in the shop's books
    recordTurn(input, result, config, pack, shop);
    if (input.tap?.kind === "button" && (input.tap.value === TAP.staffCancel || input.tap.value === TAP.restart)) mirrorCallCancelled(result.sessionId);
    const save = effectiveSave(config.saveConversations, config.data);
    if (save !== "off") {
      const full = turnRecord(input, result, pack, Date.now(), shop);
      const line = full && (save === "summary" ? summaryOf(full) : full); // summary: what happened, not what was said
      if (line) {
        appendTurn(line);
        mirrorTurn(line);
        maybePurge(shop.shopId ?? "demo", config.data?.retentionDays);
      }
    }
    const created = result.events.find((e) => e.type === "order.created");
    if (created?.type === "order.created" && shop.shopId && config.data?.webhook?.enabled && config.data.webhook.url) {
      const hook = config.data.webhook;
      const payload: OrderPayload = { event: "order.created", shop: shop.shopId, orderId: created.orderId, pack, total: created.total, lines: result.view.cart.map((l) => ({ label: l.label, qty: l.qty, unitPrice: l.unitPrice })), at: new Date().toISOString() };
      void sendWebhook(hook, payload).then((r) => mirrorAudit("config", accepted(r) ? "order.sent" : "order.send_failed", null, { orderId: created.orderId, ...(r.ok ? { status: r.status } : { reason: r.reason, detail: r.detail }) }, shop.shopId, "app")).catch((err) => console.error("order webhook:", (err as Error).message));
    }
    if (created?.type === "order.created") mirrorOrder({ orderId: created.orderId, sessionId: result.sessionId, pack, total: created.total, cart: result.view.cart, payMethod: result.view.pay?.method ?? "demo", ...shop });
    return result;
  });
}

/** Publishes a turn's events and records any new flow state for the funnel. */
function recordTurn(input: TurnInput, result: TurnResult, config: AppConfig, pack: string, shop: { shopId?: string; kioskId?: string }): void {
  const platform = getPlatform();
  const { lastState } = platform;
  const logging = config.modules["analytics.jsonl"]?.enabled !== false;
  platform.logging = logging;
  const ctx = { sessionId: result.sessionId, pack, lang: input.lang, ...(shop.shopId ? { shopId: shop.shopId } : {}), ...(shop.kioskId ? { kioskId: shop.kioskId } : {}) };
  const close = result.events.find((e) => e.type === "session.closed");
  const abandoned = close?.type === "session.closed" && (close.reason === "timeout" || close.reason === "restart");

  if (logging && !input.partial && !abandoned && lastState.get(ctx.sessionId) !== result.view.state) {
    lastState.set(ctx.sessionId, result.view.state);
    const record = { type: "turn.state" as const, ...ctx, ts: Date.now(), state: result.view.state };
    appendRecord(record);
    mirrorEvent(record);
    // Abandoned sessions never close; drop the oldest so the map cannot grow forever.
    if (lastState.size > 1000) lastState.delete(lastState.keys().next().value!);
  }
  for (const event of result.events) bus.emit(event, ctx);
  if (close) lastState.delete(ctx.sessionId);
}
