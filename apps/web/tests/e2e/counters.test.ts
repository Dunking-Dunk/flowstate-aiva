import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TurnInput, TurnResult } from "@/core/types";

/**
 * The cafe and the cinema snack counter, end to end through POST /api/turn: what a customer says is priced from the catalog (size and milk change the price), what is
 * sold out or not served at this hour is never offered, a combo is sold at its own price, and changing a detail after choosing keeps the choice.
 */
const repoConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../../tenant.config.json"), "utf8"));
// 2026-12-07 is a Monday. These are the times in India, where the shop is.
const MON_8AM = new Date("2026-12-07T08:00:00+05:30");
const MON_1PM = new Date("2026-12-07T13:00:00+05:30");
const MON_8PM = new Date("2026-12-07T20:00:00+05:30");
const SAT_1PM = new Date("2026-12-12T13:00:00+05:30");

async function boot(pack: string, at: Date) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `aiva-${pack}-`));
  const configFile = path.join(dir, "tenant.config.json");
  fs.writeFileSync(configFile, JSON.stringify({ ...repoConfig, activePack: pack, languages: ["en", "hi", "hinglish", "ta", "thanglish"] }));
  process.env.DATA_DIR = dir;
  process.env.TENANT_CONFIG = configFile;
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at);
  const { POST } = await import("@/app/api/turn/route");
  const session = () => `s_${pack}_${Math.random().toString(36).slice(2, 10)}`; // the platform keeps its sessions across boots in one test run
  const send = async (sessionId: string, step: string | { option: string } | { button: string }, lang: TurnInput["lang"] = "en"): Promise<TurnResult> => {
    const input: TurnInput =
      typeof step === "string"
        ? { sessionId, lang, source: "typed", text: step }
        : { sessionId, lang, source: "tap", tap: "option" in step ? { kind: "option", value: step.option } : { kind: "button", value: step.button } };
    const res = await POST(new Request("http://x/api/turn", { method: "POST", body: JSON.stringify(input) }));
    expect(res.status).toBe(200);
    return res.json();
  };
  return { send, session, dir };
}

const ids = (r: TurnResult) => r.view.cards.map((c) => c.id);
const priceOf = (r: TurnResult, id: string) => r.view.cards.find((c) => c.id === id)?.price;

afterEach(() => vi.useRealTimers());

describe("cafe", () => {
  it("a large oat latte is priced from the catalog: the base, plus what each choice adds", async () => {
    const { send, session } = await boot("cafe", MON_8AM);
    const s = session();
    const r = await send(s, "I'd like a large oat latte");
    expect(r.view.state).toBe("BROWSE");
    const chips = Object.fromEntries(r.view.chips.map((c) => [c.slot, c.value]));
    expect(chips).toMatchObject({ category: "Coffee", size: "Large", milk: "Oat milk" });
    expect(priceOf(r, "latte")).toBe(170 + 30 + 40);
    expect(priceOf(r, "cappuccino")).toBe(160 + 30 + 40);
    expect(priceOf(r, "americano")).toBe(140 + 30); // an americano has no milk to change
    const picked = await send(s, { option: "latte" });
    expect(picked.view.state).toBe("UPSELL");
    expect(picked.view.cart).toEqual([{ id: "latte", label: "Latte (Large, Oat milk)", unitPrice: 240, qty: 1, key: expect.any(String) }]);
    expect(picked.reply.text).toContain("₹80"); // the brownie, priced by the catalog
    const declined = await send(s, "no");
    expect(declined.view.state).toBe("CONFIRM");
    expect(declined.reply.text).toBe("Latte (Large, Oat milk), total ₹240. Shall I go ahead, or add something else?");
    const yes = await send(s, "yes");
    expect(yes.view.state).toBe("PAY");
    expect(yes.view.total).toBe(240);
  }, 30_000);

  it("the usual size and milk cost nothing extra, and a small one costs less", async () => {
    const { send, session } = await boot("cafe", MON_8AM);
    const r = await send(session(), "a cappuccino");
    expect(priceOf(r, "cappuccino")).toBe(160);
    const small = await send(session(), "a small cappuccino");
    expect(priceOf(small, "cappuccino")).toBe(160 - 20);
  }, 30_000);

  it("'two cappuccinos' sets the quantity, and the order says it", async () => {
    const { send, session } = await boot("cafe", MON_8AM);
    const s = session();
    const r = await send(s, "two cappuccinos");
    expect(r.view.chips.find((c) => c.slot === "quantity")?.value).toContain("2");
    expect(priceOf(r, "cappuccino")).toBe(320); // the card shows what the two cost
    await send(s, { option: "cappuccino" });
    const confirm = await send(s, "no");
    expect(confirm.view.cart[0]).toMatchObject({ id: "cappuccino", qty: 2, unitPrice: 160 });
    expect(confirm.reply.text).toBe("2 × Cappuccino, total ₹320. Shall I go ahead, or add something else?");
  }, 30_000);

  it("changing the size after choosing keeps the choice and re-prices it", async () => {
    const { send, session } = await boot("cafe", MON_8AM);
    const s = session();
    await send(s, "a latte");
    const picked = await send(s, { option: "latte" });
    expect(picked.view.state).toBe("UPSELL");
    const bigger = await send(s, "make it large");
    expect(bigger.view.state).not.toBe("BROWSE"); // not thrown back to the list
    expect(bigger.view.cart).toEqual([{ id: "latte", label: "Latte (Large)", unitPrice: 200, qty: 1, key: expect.any(String) }]);
  }, 30_000);

  it("the brownie is offered once, and said yes to, it is added at the catalog's price", async () => {
    const { send, session } = await boot("cafe", MON_8AM);
    const s = session();
    await send(s, "a latte");
    await send(s, { option: "latte" });
    const yes = await send(s, "yes");
    expect(yes.view.state).toBe("CONFIRM");
    expect(yes.view.cart.map((l) => l.id)).toEqual(["latte", "addon_brownie"]);
    expect(yes.view.total).toBe(170 + 80);
  }, 30_000);

  it("what is sold out is never offered or sold, and coming back in stock brings it back", async () => {
    const { send, session, dir } = await boot("cafe", MON_8AM);
    const before = await send(session(), "coffee");
    expect(ids(before)).toContain("cappuccino");
    const { saveCatalogItem, readCatalog } = await import("@/core/packData");
    const item = readCatalog("cafe").file.items.find((i) => i.id === "cappuccino")!;
    saveCatalogItem("cafe", { ...item, attrs: { ...item.attrs, stock: false } });
    const out = await send(session(), "coffee");
    expect(ids(out)).not.toContain("cappuccino");
    expect(ids(out)).toContain("latte");
    const tapped = await send(session(), { option: "cappuccino" });
    expect(tapped.view.cart).toEqual([]); // not even by a tap on a card that was on screen
    saveCatalogItem("cafe", { ...item, attrs: { ...item.attrs, stock: true } });
    expect(ids(await send(session(), "coffee"))).toContain("cappuccino");
    expect(fs.existsSync(path.join(dir, "packs", "cafe", "catalog.json"))).toBe(true);
  }, 30_000);

  it("breakfast is served only in the morning, and the club sandwich only after it", async () => {
    const morning = await boot("cafe", MON_8AM);
    const am = await morning.send(morning.session(), "something to eat");
    expect(ids(am)).toContain("egg-sandwich");
    expect(ids(am)).not.toContain("veg-sandwich");
    const noon = await boot("cafe", MON_1PM);
    const pm = await noon.send(noon.session(), "something to eat");
    expect(ids(pm)).not.toContain("egg-sandwich");
    expect(ids(pm)).toContain("veg-sandwich");
    expect(ids(pm)).toContain("brownie"); // no hours: always
  }, 30_000);

  it("a combo is sold at its own price, and is not offered while a part of it is sold out", async () => {
    const { send, session } = await boot("cafe", MON_8AM);
    const combos = await send(session(), "any combo?");
    expect(ids(combos)).toEqual(["latte-brownie"]);
    expect(priceOf(combos, "latte-brownie")).toBe(235); // less than 170 + 90
    const { saveCatalogItem, readCatalog } = await import("@/core/packData");
    const brownie = readCatalog("cafe").file.items.find((i) => i.id === "brownie")!;
    saveCatalogItem("cafe", { ...brownie, attrs: { ...brownie.attrs, stock: false } });
    const gone = await send(session(), "any combo?");
    expect(ids(gone)).toEqual([]);
    expect(gone.reply.text).toMatch(/nothing like that is served right now/);
  }, 30_000);

  it("works in Hindi and in Tamil", async () => {
    const { send, session } = await boot("cafe", MON_8AM);
    const hi = await send(session(), "एक बड़ी कैपुचीनो", "hi");
    expect(hi.view.chips.some((c) => c.slot === "size")).toBe(true);
    expect(priceOf(hi, "cappuccino")).toBe(190);
    const ta = await send(session(), "ஒரு காபி", "ta");
    expect(ids(ta)).toContain("latte");
    expect(ta.reply.text).toMatch(/[஀-௿]/);
  }, 30_000);
});

describe("cinema snack counter", () => {
  it("popcorn is priced by size, and the cola is offered once", async () => {
    const { send, session } = await boot("cinema-snacks", MON_8PM);
    const s = session();
    const r = await send(s, "a large caramel popcorn");
    expect(r.view.state).toBe("BROWSE");
    expect(priceOf(r, "popcorn-caramel")).toBe(220 + 60);
    expect(priceOf(r, "popcorn-salted")).toBe(180 + 60);
    const picked = await send(s, { option: "popcorn-caramel" });
    expect(picked.view.state).toBe("UPSELL");
    expect(picked.reply.text).toContain("₹100");
    const yes = await send(s, "yes");
    expect(yes.view.cart.map((l) => l.id)).toEqual(["popcorn-caramel", "addon_cola"]);
    expect(yes.view.total).toBe(280 + 100);
  }, 30_000);

  it("water has no sizes, and a drink does", async () => {
    const { send, session } = await boot("cinema-snacks", MON_8PM);
    const r = await send(session(), "a large cola");
    expect(priceOf(r, "coke")).toBe(120 + 60);
    expect(priceOf(r, "water")).toBe(40);
  }, 30_000);

  it("the matinee deal is on weekdays from 11:00 to 16:00 and no other time", async () => {
    const weekday = await boot("cinema-snacks", MON_1PM);
    expect(ids(await weekday.send(weekday.session(), "any combo"))).toContain("combo-matinee");
    const evening = await boot("cinema-snacks", MON_8PM);
    const e = await evening.send(evening.session(), "any combo");
    expect(ids(e)).toEqual(expect.arrayContaining(["combo-classic", "combo-sweet"]));
    expect(ids(e)).not.toContain("combo-matinee");
    const weekend = await boot("cinema-snacks", SAT_1PM);
    expect(ids(await weekend.send(weekend.session(), "any combo"))).not.toContain("combo-matinee");
  }, 30_000);

  it("a customer of one counter never sees the other's menu", async () => {
    const { send, session } = await boot("cinema-snacks", MON_8PM);
    const r = await send(session(), "a latte");
    expect(ids(r)).not.toContain("latte");
  }, 30_000);
});
