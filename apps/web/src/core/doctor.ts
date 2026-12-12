import { loadPack } from "@/engine";
import type { KioskRow, ShopRow } from "@/modules/postgres/data.mjs";
import { lastDelivery } from "@/modules/postgres/data.mjs";
import { getPool, readOrNull } from "@/modules/postgres/pool";
import { emailConfig, whatsappConfig } from "@/modules/notify/providers";
import { phraseDefaults, phrasesProblem } from "./agentDefaults";
import { checkSections } from "./agentPrompt";
import { loadConfig, type AppConfig } from "./config";
import { createRegistry } from "./builtins";
import { hasDestination } from "./orderOut";
import { resolveModes } from "./modes";
import { readManifest } from "./packManifest";
import { presetOf, STANDARD } from "./presets";
import { liveRuntime } from "./runtime";
import { allowedHostsFrom } from "./safeFetch";
import { readShopCatalog } from "./shopCatalog";
import { composeConfig } from "./shops";

/**
 * One check of a shop's settings in plain words (docs/AGENT-CONFIG-PLAN.md 5.3): what a customer would find broken is "red" and stops a draft being
 * published; what is only worth a look is "amber".
 */
export interface Finding {
  level: "red" | "amber";
  text: string;
}

export interface Facts {
  env: Record<string, string | undefined>;
  /** What happened the last time an order was sent or a test was made. */
  delivery: "never" | "failed" | "ok";
}

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
};

/** What can be told from one counter's composed configuration. `type` is the counter type's name, said where the finding is only about it. */
export function examine(config: AppConfig, pack: string, type: string, facts: Facts): Finding[] {
  const out: Finding[] = [];
  const red = (text: string) => out.push({ level: "red", text });
  const amber = (text: string) => out.push({ level: "amber", text });
  const { env } = facts;
  const hosts = allowedHostsFrom(env);

  const tools = config.tools;
  const listed = (tools?.list ?? []).filter((t) => t.enabled !== false);
  if (tools?.custom === true) {
    for (const t of listed) {
      const host = hostOf(t.url);
      if (!hosts.includes(host)) red(`Tool "${t.name}" cannot be called: ${host || "its address"} is not an approved host.`);
      for (const h of t.headers) if (h.secret && !env[h.secret]) red(`Tool "${t.name}" cannot be called: the server has no setting ${h.secret}.`);
    }
  } else if (listed.length > 0) amber("Tools are set up, but the shop's own tools are switched off.");

  const hook = config.data?.webhook;
  if (hook?.enabled) {
    if (!hasDestination(hook)) amber("Sending orders is on, but no address, WhatsApp number or email is filled in.");
    else {
      if (hook.url && !hosts.includes(hostOf(hook.url))) red(`Orders cannot be sent: ${hostOf(hook.url)} is not an approved host.`);
      if (hook.url && hook.secret && !env[hook.secret]) red(`Orders cannot be sent with their key: the server has no setting ${hook.secret}.`);
      if (hook.whatsapp && !whatsappConfig(env)) red("Orders cannot go by WhatsApp: it is not set up on the server.");
      if (hook.email && !emailConfig(env)) red("Orders cannot go by email: it is not set up on the server.");
      if (facts.delivery === "never") amber("Sending orders has not been tried. Send a test order.");
      if (facts.delivery === "failed") amber("The last order or test that was sent did not get through.");
    }
  }

  for (const m of checkSections(config.agent?.sections).errors) red(m.message);
  const why = phrasesProblem(config.agent?.phrases, phraseDefaults([pack]));
  // A line this type of counter does not have is only unused here, not broken.
  if (why && !why.includes("is not a line")) red(`A reworded counter line cannot be used: ${why}`);

  const greet = loadPack(pack).replies.greet;
  for (const lang of config.languages) if (!greet?.[lang]) amber(`${type} has no lines in "${lang}", so English is used.`);

  if (config.preset && config.preset !== STANDARD && !presetOf(config, pack)) amber(`The chosen way of selling does not fit ${type}, so that counter sells the standard way.`);
  if (config.modules["avatar.video"]?.enabled === true && !resolveModes(env, config, liveRuntime()).avatarVideo) amber("The photoreal face is chosen but its renderer is not answering, so the 3D character shows.");
  return out;
}

/** Everything found for a shop: each of its counters (or its own type, when it has none), with `shop.settings` and each counter's settings as given. */
export async function checkShop(shop: ShopRow, kiosks: KioskRow[], env: Record<string, string | undefined> = process.env): Promise<Finding[]> {
  const platform = loadConfig(undefined, undefined, (c) => void createRegistry().resolve(c));
  const pool = getPool();
  const last = pool ? await readOrNull(() => lastDelivery(pool, shop.id), "read last delivery") : null;
  const delivery = !last ? "never" : last.what === "order.send_failed" || last.detail?.ok === false ? "failed" : "ok";
  const found = new Map<string, Finding>();
  const add = (f: Finding) => found.set(f.text, f);
  const counters = kiosks.length ? kiosks : [undefined];
  const stocked = new Set<string>();
  for (const kiosk of counters) {
    const pack = kiosk?.pack ?? shop.vertical;
    const type = readManifest(pack).name;
    let config: AppConfig;
    try {
      config = composeConfig(platform, shop, kiosk);
    } catch (err) {
      add({ level: "red", text: `${kiosk?.name ?? type}: these settings do not make a valid configuration. ${(err as Error).message}` });
      continue;
    }
    for (const f of examine(config, pack, type, { env, delivery })) add(f);
    if (!stocked.has(pack)) {
      stocked.add(pack);
      const catalog = await readShopCatalog(shop.id, pack).catch(() => null);
      if (catalog && catalog.file.items.length === 0) add({ level: "red", text: `${type} has nothing to sell: its product list is empty.` });
    }
  }
  return [...found.values()].sort((a, b) => (a.level === b.level ? 0 : a.level === "red" ? -1 : 1));
}
