import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { TurnInput, TurnResult } from "@/core/types";

/**
 * The home appliances showroom, end to end through POST /api/turn: the customer says what kind of appliance and a budget, only that kind within that budget
 * is shown, the cards, the comparison and the one add-on come from the catalog, and a TV conversation still works in the same shop.
 */
const repoConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../../tenant.config.json"), "utf8"));

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-appliances-"));
  const configFile = path.join(dir, "tenant.config.json");
  fs.writeFileSync(configFile, JSON.stringify({ ...repoConfig, activePack: "home-appliances", languages: ["en", "hi", "hinglish", "ta", "thanglish"] }));
  process.env.DATA_DIR = dir;
  process.env.TENANT_CONFIG = configFile;
  vi.resetModules();
  const { POST } = await import("@/app/api/turn/route");
  const session = () => `s_app_${Math.random().toString(36).slice(2, 10)}`;
  const send = async (sessionId: string, step: string | { option: string } | { button: string }, lang: TurnInput["lang"] = "en"): Promise<TurnResult> => {
    const input: TurnInput =
      typeof step === "string"
        ? { sessionId, lang, source: "typed", text: step }
        : { sessionId, lang, source: "tap", tap: "option" in step ? { kind: "option", value: step.option } : { kind: "button", value: step.button } };
    const res = await POST(new Request("http://x/api/turn", { method: "POST", body: JSON.stringify(input) }));
    expect(res.status).toBe(200);
    return res.json();
  };
  return { send, session };
}

const ids = (r: TurnResult) => r.view.cards.map((c) => c.id);

describe("home appliances", () => {
  it("the assistant can show one kind, or exactly the products it picked out", async () => {
    const { session } = await boot();
    const { POST } = await import("@/app/api/turn/route");
    const show = async (filters: Record<string, unknown>): Promise<TurnResult> => {
      const body = JSON.stringify({ sessionId: session(), lang: "en", source: "typed", ui: { action: "list", filters } });
      return (await POST(new Request("http://x/api/turn", { method: "POST", body }))).json();
    };
    const mixers = await show({ category: "mixer" });
    expect(ids(mixers).length).toBe(9);
    expect(ids(mixers).every((id) => id.startsWith("mixer-"))).toBe(true);
    expect(ids(await show({ ids: ["mixer-orbit-1000", "no-such-thing", "mixer-zest-750"] }))).toEqual(["mixer-orbit-1000", "mixer-zest-750"]);
  });

  it("a fridge under 40 thousand shows fridges only, all within the budget, cheapest first", async () => {
    const { send, session } = await boot();
    const r = await send(session(), "a fridge under 40000");
    expect(r.view.state).toBe("BROWSE");
    const chips = Object.fromEntries(r.view.chips.map((c) => [c.slot, c.value]));
    expect(chips).toMatchObject({ category: "Refrigerator" });
    expect(ids(r).length).toBeGreaterThan(0);
    for (const c of r.view.cards) {
      expect(c.id.startsWith("fridge-")).toBe(true);
      expect(c.price).toBeLessThanOrEqual(40000);
    }
    expect(r.view.cards.map((c) => c.price)).toEqual([...r.view.cards.map((c) => c.price)].sort((x, y) => (x ?? 0) - (y ?? 0)));
  });

  it("asks for what is missing: the kind first, then the budget", async () => {
    const { send, session } = await boot();
    const s = session();
    let r = await send(s, "hello, I want to buy something");
    expect(r.view.state).not.toBe("BROWSE");
    r = await send(s, "a mixer");
    expect(r.view.state).toBe("DISCOVER"); // the budget is still needed
    r = await send(s, "under 6000");
    expect(r.view.state).toBe("BROWSE");
    for (const c of r.view.cards) {
      expect(c.id.startsWith("mixer-")).toBe(true);
      expect(c.price).toBeLessThanOrEqual(6000);
    }
  });

  it("understands the South Indian word for a mixer and a spoken kind in Hinglish", async () => {
    const { send, session } = await boot();
    const a = await send(session(), "mixie 7000 ke andar", "hinglish");
    expect(a.view.cards.every((c) => c.id.startsWith("mixer-"))).toBe(true);
    const b = await send(session(), "washing machine chahiye 25000 tak", "hinglish");
    expect(b.view.cards.length).toBeGreaterThan(0);
    expect(b.view.cards.every((c) => c.id.startsWith("wash-"))).toBe(true);
  });

  it("a TV still works, and nothing but TVs is shown for it", async () => {
    const { send, session } = await boot();
    const r = await send(session(), "a TV under 60000");
    expect(r.view.cards.length).toBeGreaterThan(0);
    expect(r.view.cards.every((c) => c.id.startsWith("tv-") && (c.price ?? 0) <= 60000)).toBe(true);
  });

  it("nothing in the budget: says so, and shows no cards", async () => {
    const { send, session } = await boot();
    const r = await send(session(), "an AC under 5000");
    expect(r.view.cards).toHaveLength(0);
    expect(r.reply.text.toLowerCase()).toContain("budget");
  });

  it("two choices are compared from the catalog, on what differs and on the warranty", async () => {
    const { send, session } = await boot();
    const s = session();
    const first = await send(s, "washing machine under 40000");
    expect(first.view.cards.length).toBeGreaterThanOrEqual(2);
    const r = await send(s, "compare the first two");
    expect(r.view.state).toBe("COMPARE");
    expect(r.view.compare?.rows.map((row) => row.label)).toContain("Price");
    expect(r.view.compare?.rows.length).toBeGreaterThan(1);
  });

  it("a whole purchase: choose, take the add-on suited to it, pay, and the order carries the catalog's prices", async () => {
    const { send, session } = await boot();
    const s = session();
    await send(s, "an AC under 40000");
    const picked = await send(s, { option: "ac-zest-1" });
    expect(picked.view.state).toBe("UPSELL");
    expect(picked.view.cards[0]).toMatchObject({ id: "addon_warranty", price: 1999 }); // a warranty for an AC, not a wall mount
    const yes = await send(s, "yes");
    expect(yes.view.state).toBe("CONFIRM");
    expect(yes.view.total).toBe(30990 + 1999);
    const pay = await send(s, { button: "yes" });
    expect(pay.view.state).toBe("PAY");
    expect(pay.view.paymentQr).toContain(String(30990 + 1999));
  });

  it("a TV is offered a wall mount, a mixer an extra jar", async () => {
    const { send, session } = await boot();
    const tv = session();
    await send(tv, "a TV under 40000");
    expect((await send(tv, { option: "tv-kiran-50" })).view.cards[0].id).toBe("addon_mount");
    const mixer = session();
    await send(mixer, "mixer under 6000");
    expect((await send(mixer, { option: "mixer-zest-500" })).view.cards[0].id).toBe("addon_jar");
  });

  it("every question comes with the answers that fit it, to tap: all six kinds, then the budget steps", async () => {
    const { send, session } = await boot();
    const s = session();
    const first = await send(s, "hello");
    expect(first.view.ask?.map((o) => o.label)).toEqual(["TV", "Mixer grinder", "Gas stove", "Refrigerator", "Washing machine", "Air conditioner"]);
    expect(first.view.options).toBeUndefined(); // these are not a recovery from a miss

    const budget = await send(s, { option: "fridge" });
    expect(budget.view.state).toBe("DISCOVER");
    expect(Object.fromEntries(budget.view.chips.map((c) => [c.slot, c.value]))).toMatchObject({ category: "Refrigerator" });
    expect(budget.view.ask?.map((o) => o.id)).toEqual(["10000", "30000", "60000"]); // the budget steps, not the kinds again

    const shown = await send(s, { option: "30000" });
    expect(shown.view.state).toBe("BROWSE");
    expect(shown.view.ask).toBeUndefined();
    expect(shown.view.cards.length).toBeGreaterThan(0);
    expect(shown.view.cards.every((c) => c.id.startsWith("fridge-") && (c.price ?? 0) <= 30000)).toBe(true);
  });

  it("a budget said aloud that cannot be read does not show the examples of another kind: it keeps asking for the budget", async () => {
    const { send, session } = await boot();
    const s = session();
    const r = await send(s, "I need a television under 1 year");
    expect(r.view.state).toBe("DISCOVER");
    expect(r.view.ask?.map((o) => o.id)).toEqual(["10000", "30000", "60000"]);
  });
});
