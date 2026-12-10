import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { TurnInput, TurnResult, UiAction } from "@/core/types";

/** The voice assistant drives the screen through `ui` actions on POST /api/turn: list, compare, focus, back, add, set. The engine runs each one against the real catalogue. */
const repoConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../../tenant.config.json"), "utf8"));
const catalog = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../../packs/vertical/tv-retail/catalog.json"), "utf8"));
const tvs: { id: string; label: string; price: number; attrs: Record<string, unknown> }[] = catalog.items.filter((i: { attrs: { kind: string } }) => i.attrs.kind === "tv");

async function boot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-ui-"));
  const configFile = path.join(dir, "tenant.config.json");
  fs.writeFileSync(configFile, JSON.stringify({ ...repoConfig, activePack: "tv-retail" }));
  process.env.DATA_DIR = dir;
  process.env.TENANT_CONFIG = configFile;
  vi.resetModules();
  const { POST } = await import("@/app/api/turn/route");
  const post = async (body: unknown): Promise<{ status: number; json: TurnResult }> => {
    const res = await POST(new Request("http://x/api/turn", { method: "POST", body: JSON.stringify(body) }));
    return { status: res.status, json: await res.json() };
  };
  const ui = async (sessionId: string, action: UiAction) => {
    const r = await post({ sessionId, lang: "en", source: "typed", ui: action });
    expect(r.status).toBe(200);
    return r.json;
  };
  const say = async (sessionId: string, text: string) => (await post({ sessionId, lang: "en", source: "typed", text })).json;
  const tap = async (sessionId: string, value: string) => (await post({ sessionId, lang: "en", source: "tap", tap: { kind: "option", value } })).json;
  return { ui, say, tap, post };
}

describe("the assistant drives the screen", () => {
  it("lists the whole catalogue (cheapest first, no 'best match' badge) from a fresh session", async () => {
    const { ui } = await boot();
    const r = await ui("a1", { action: "list" });
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.cards.length).toBeGreaterThan(3); // not the three of a normal search
    const prices = r.view.cards.map((c) => c.price ?? 0);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(r.view.cards.every((c) => !c.badges?.length)).toBe(true);
    expect(r.reply.text).toMatch(/TVs/);
  });

  it("lists all of the TVs, and the extras apart from them", async () => {
    const { ui } = await boot();
    const all = await ui("e1", { action: "list" });
    expect(all.view.cards).toHaveLength(tvs.length);
    expect(tvs.length).toBeGreaterThan(12);
    const extras = await ui("e1", { action: "list", kind: "extras" });
    const addons = catalog.items.filter((i: { attrs: { kind: string } }) => i.attrs.kind === "addon");
    expect(extras.view.cards).toHaveLength(addons.length);
    expect(extras.view.cards.every((c) => c.id.startsWith("addon_"))).toBe(true);
    expect(extras.reply.text).toMatch(/goes well/);
  });

  it("an extra is added to the TV already chosen, and does nothing before that", async () => {
    const { ui } = await boot();
    const none = await ui("e2", { action: "extra", id: "addon_stick" });
    expect(none.view.cart).toHaveLength(0);
    await ui("e2", { action: "list" });
    const chosen = await ui("e2", { action: "add", id: "kiran55" });
    const tv = chosen.view.cart[0].unitPrice;
    const withStick = await ui("e2", { action: "extra", id: "addon_stick" });
    expect(withStick.view.cart.map((l) => l.id)).toEqual(["kiran55", "addon_stick"]);
    expect(withStick.view.total).toBe(tv + 3499);
    const notAnExtra = await ui("e2", { action: "extra", id: "nova55" });
    expect(notAnExtra.view.cart.map((l) => l.id)).toEqual(["kiran55", "addon_stick"]);
  });

  it("lists a subset, and an unknown filter value just shows nothing", async () => {
    const { ui } = await boot();
    const r = await ui("a2", { action: "list", filters: { size: 55 } });
    const want = tvs.filter((t) => t.attrs.size === 55).length;
    expect(r.view.cards).toHaveLength(want);
    const none = await ui("a2", { action: "list", filters: { size: 99 } });
    expect(none.view.cards).toHaveLength(0);
  });

  it("compares two, goes back to the list, shows one on its own", async () => {
    const { ui } = await boot();
    await ui("a3", { action: "list" });
    const c = await ui("a3", { action: "compare", ids: ["nova55", "kiran55"] });
    expect(c.view.state).toBe("COMPARE");
    expect(c.view.compare).toBeTruthy();
    expect(c.view.cards.map((x) => x.id)).toEqual(["nova55", "kiran55"]);
    const back = await ui("a3", { action: "back" });
    expect(back.view.state).toBe("BROWSE");
    expect(back.view.cards.length).toBeGreaterThan(3);
    const one = await ui("a3", { action: "focus", id: "vista50" });
    expect(one.view.cards.map((x) => x.id)).toEqual(["vista50"]);
    expect(one.reply.text).toContain("Vista 50");
  });

  it("compares three or four TVs, and one TV on its own shows all its details", async () => {
    const { ui } = await boot();
    await ui("c1", { action: "list" });
    const three = await ui("c1", { action: "compare", ids: ["nova55", "kiran55", "aura55"] });
    expect(three.view.state).toBe("COMPARE");
    expect(three.view.compare?.columns).toHaveLength(3);
    expect(three.view.cards.map((c) => c.id)).toEqual(["nova55", "kiran55", "aura55"]);
    expect(three.reply.text).toMatch(/3 side by side/);
    const four = await ui("c1", { action: "compare", ids: ["nova55", "kiran55", "aura55", "lumen55"] });
    expect(four.view.compare?.columns).toHaveLength(4);
    const back = await ui("c1", { action: "back" });
    expect(back.view.cards.length).toBeGreaterThan(4);
    const one = await ui("c1", { action: "focus", id: "lumen55" });
    expect(one.view.state).toBe("BROWSE");
    expect(one.view.cards).toHaveLength(1);
    expect(one.view.compare).toBeUndefined(); // explained, not compared
    expect(one.view.cards[0].subtitle).toMatch(/OLED/);
    expect(one.view.cards[0].subtitle).toMatch(/120/);
  });

  it("an id that does not exist, an add-on, or comparing a TV with itself does nothing", async () => {
    const { ui } = await boot();
    await ui("a4", { action: "list" });
    for (const bad of [
      { action: "focus", id: "made-up" },
      { action: "add", id: "addon_mount" },
      { action: "compare", ids: ["nova55", "nova55"] },
      { action: "compare", ids: ["nova55", "ghost"] },
      { action: "compare", ids: ["nova55", "kiran55", "ghost"] },
    ] as UiAction[]) {
      const r = await ui("a4", bad);
      expect(r.view.cart).toHaveLength(0);
      expect(r.reply.text).toMatch(/sorry|didn.t|catch|repeat/i);
    }
  });

  it("choosing puts the TV in the cart and offers the add-on, as a tap does; it never reaches payment", async () => {
    const { ui, say } = await boot();
    await ui("a5", { action: "list" });
    const r = await ui("a5", { action: "add", id: "nova55" });
    expect(r.view.cart.map((l) => l.id)).toEqual(["nova55"]);
    expect(["UPSELL", "CONFIRM"]).toContain(r.view.state);
    // a later action while confirming is only browsing again, never a payment: the order (several products here) is kept and nothing is paid
    const again = await ui("a5", { action: "list" });
    expect(again.view.state).toBe("BROWSE");
    expect(again.view.cart.map((l) => l.id)).toEqual(["nova55"]);
    // once the customer is in PAY the actions are ignored
    await ui("a6", { action: "add", id: "kiran55" });
    await say("a6", "no thanks");
    const pay = await say("a6", "yes");
    expect(pay.view.state).toBe("PAY");
    const ignored = await ui("a6", { action: "list" });
    expect(ignored.view.state).toBe("PAY");
    expect(ignored.view.cart.length).toBeGreaterThan(0);
  });

  it("details the assistant understood go through the same checks as spoken ones", async () => {
    const { ui } = await boot();
    const a = await ui("a7", { action: "set", slots: { size: 55, use_case: "cricket" } });
    expect(a.view.chips.map((c) => c.slot).sort()).toEqual(["size", "use_case"]);
    expect(a.reply.text).toMatch(/budget/i); // still missing: asked
    const b = await ui("a7", { action: "set", slots: { budget: 80000 } });
    expect(b.view.options?.map((o) => o.id)).toContain("yes"); // a budget is critical: asked back, not taken silently
    expect(b.view.cards).toHaveLength(0);
  });

  it("values the pack does not allow are refused", async () => {
    const { ui } = await boot();
    for (const slots of [{ size: 57 }, { use_case: "fishing" }, { colour: "red" }, { budget: 10 }] as Record<string, string | number>[]) {
      const r = await ui("a8", { action: "set", slots });
      expect(r.view.chips).toHaveLength(0);
      expect(r.reply.text).toMatch(/sorry|didn.t|catch|repeat/i);
    }
  });

  it("a malformed action is a 400, not a crash", async () => {
    const { post } = await boot();
    expect((await post({ sessionId: "a9", lang: "en", source: "typed", ui: { action: "compare", ids: ["only-one"] } })).status).toBe(400);
    expect((await post({ sessionId: "a9", lang: "en", source: "typed", ui: { action: "pay" } })).status).toBe(400);
  });
});
