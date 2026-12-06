import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { TurnInput, TurnResult } from "@/core/types";

/** The Chennai Metro pack end to end through POST /api/turn: all 51 stations, and the OFFICIAL fare for the pair (kiosk station, destination). */
const repoConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../../tenant.config.json"), "utf8"));
const dataset = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../../packs/vertical/chennai-metro/dataset.json"), "utf8"));
const fare = (a: string, b: string): number => dataset.fares[dataset.fare_order.indexOf(a)][dataset.fare_order.indexOf(b)];

async function boot(kioskStation: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-chennai-"));
  const configFile = path.join(dir, "tenant.config.json");
  fs.writeFileSync(configFile, JSON.stringify({ ...repoConfig, activePack: "chennai-metro", kioskStation }));
  process.env.DATA_DIR = dir;
  process.env.TENANT_CONFIG = configFile;
  vi.resetModules();
  const { POST } = await import("@/app/api/turn/route");
  return async (sessionId: string, step: string | { option: string } | { button: string }, lang: TurnInput["lang"] = "en"): Promise<TurnResult> => {
    const input: TurnInput =
      typeof step === "string"
        ? { sessionId, lang, source: "typed", text: step }
        : { sessionId, lang, source: "tap", tap: "option" in step ? { kind: "option", value: step.option } : { kind: "button", value: step.button } };
    const res = await POST(new Request("http://x/api/turn", { method: "POST", body: JSON.stringify(input) }));
    expect(res.status).toBe(200);
    return res.json();
  };
}

describe("Chennai Metro pack: real stations, official fares", () => {
  it("never lists or sells a ticket before the destination is known (its price depends on it)", async () => {
    const turn = await boot("central");
    const { POST } = await import("@/app/api/turn/route");
    const send = async (body: object): Promise<TurnResult> => (await POST(new Request("http://x/api/turn", { method: "POST", body: JSON.stringify(body) }))).json();
    // The voice agent's "back" as the first thing in a conversation (it shows a route card, and asks for something under it).
    const back = await send({ sessionId: "s_nodest", lang: "en", source: "typed", ui: { action: "back" } });
    expect(back.view.cards).toEqual([]);
    expect(back.reply.text).toBe("Which station are you going to?");
    const tapped = await turn("s_nodest", { option: "single" });
    expect(tapped.view.state).toBe("DISCOVER");
    expect(tapped.view.cart).toEqual([]);
    const yes = await turn("s_nodest", "yes");
    expect(yes.view.state).not.toBe("PAY");
  }, 30_000);

  it("understands a station the way Chrome's recogniser writes it", async () => {
    const turn = await boot("central");
    const heard = await turn("s_heard_en", "I need two Ticket to egg more");
    expect(JSON.stringify(heard.view.chips.find((c) => c.slot === "destination"))).toContain("Egmore");
    const hindi = await turn("s_heard_hi", "एयरपोर्ट", "hi");
    expect(hindi.view.chips.some((c) => c.slot === "destination")).toBe(true);
  }, 30_000); // the first boot of the file is slow when the whole suite runs at once

  it("every one of the 51 stations is a destination the kiosk understands", async () => {
    const turn = await boot("central");
    const stations: Record<string, { name: string }> = dataset.stations;
    let understood = 0;
    for (const [id, st] of Object.entries(stations)) {
      if (id === "central") continue; // the kiosk's own station
      const r = await turn(`s_all_${id}`, `Two tickets to ${st.name}`);
      if (r.view.chips.some((c) => c.slot === "destination")) understood++;
    }
    expect(understood).toBe(50);
  }, 30_000); // 50 turns in a row: slower than the default limit when the whole suite runs at once

  it("knows the stations still being built, says they are not open yet, and never sells a ticket to one", async () => {
    const turn = await boot("central");
    const upcoming: { id: string; name: string }[] = dataset.upcoming;
    expect(upcoming.length).toBeGreaterThan(90);
    let said = 0;
    for (const st of upcoming) {
      const r = await turn(`s_up_${st.id}`, `Two tickets to ${st.name}`);
      const taken = r.view.chips.some((c) => c.slot === "destination" && c.value === st.name);
      if (!taken && /not open yet/i.test(r.reply.text)) said++;
      expect(r.view.cart).toHaveLength(0);
    }
    expect(said).toBe(upcoming.length); // every one: said plainly, none taken as a destination
  }, 60_000);

  it("asks for an open station afterwards and carries on, and offers closed ones as no tappable choice", async () => {
    const turn = await boot("central");
    const r1 = await turn("s_up2", "A ticket to Lighthouse");
    expect(r1.reply.text).toMatch(/Lighthouse is not open yet\./);
    expect(r1.reply.text).toMatch(/\?$/); // the question again, so the conversation goes on
    const r2 = await turn("s_up2", "Guindy");
    expect(r2.view.chips.some((c) => c.slot === "destination" && c.value === "Guindy")).toBe(true);
    const t = await turn("s_up3", "Tickets to Thirumayilai", "ta");
    expect(t.reply.text).toContain("இன்னும் திறக்கல");
  });

  it("lists every open station in the catalog, and a station card sets the destination", async () => {
    const turn = await boot("central");
    const post = async (body: Record<string, unknown>): Promise<TurnResult> => {
      const { POST } = await import("@/app/api/turn/route");
      const res = await POST(new Request("http://x/api/turn", { method: "POST", body: JSON.stringify({ lang: "en", source: "typed", ...body }) }));
      expect(res.status).toBe(200);
      return res.json();
    };
    const all = await post({ sessionId: "st1", ui: { action: "list", kind: "stations" } });
    expect(all.view.cards.length).toBe(51); // all the open stations, never the closed ones
    expect(all.reply.text).toMatch(/stations/);
    const blue = await post({ sessionId: "st1", ui: { action: "list", kind: "stations", filters: { line: "yellow" } } });
    expect(blue.view.cards.map((c) => c.title)).toContain("Ticket to Poonamallee Bypass");
    expect(blue.view.cards.length).toBe(11);
    expect(blue.view.cards.find((c) => c.title === "Ticket to Poonamallee Bypass")?.price).toBe(fare("central", "poonamallee-bypass")); // the fare from this kiosk
    const found = await post({ sessionId: "st1", ui: { action: "list", kind: "stations", filters: { text: "airport" } } });
    expect(found.view.cards.map((c) => c.title)).toEqual(["Ticket to Chennai International Airport"]);
    // tapping the card is the same as saying the station: the destination is set and the ticket choices follow, at the official fare
    const picked = await turn("st1", { option: "to-guindy" });
    expect(picked.view.chips.some((c) => c.slot === "destination" && c.value === "Guindy")).toBe(true);
    const two = await turn("st1", "one passenger");
    expect(two.view.cards.map((c) => c.id)).toContain("single");
    expect(two.view.cards.find((c) => c.id === "single")?.price).toBe(fare("central", "guindy"));
  });

  it("the assistant can set a trip and choose a station, and a closed station is answered honestly", async () => {
    await boot("central");
    const post = async (body: Record<string, unknown>): Promise<TurnResult> => {
      const { POST } = await import("@/app/api/turn/route");
      const res = await POST(new Request("http://x/api/turn", { method: "POST", body: JSON.stringify({ lang: "en", source: "typed", ...body }) }));
      return res.json();
    };
    const closed = await post({ sessionId: "st2", ui: { action: "set", slots: { destination: "x-lighthouse" } } });
    expect(closed.reply.text).toMatch(/Lighthouse is not open yet/);
    expect(closed.view.chips).toHaveLength(0);
    const set = await post({ sessionId: "st2", ui: { action: "set", slots: { destination: "egmore", passengers: 2 } } });
    expect(set.view.chips.some((c) => c.slot === "destination")).toBe(true);
    // "me and my wife" understood as 2 is taken as said: no "Is that right?" and the tickets are shown at once
    expect(set.view.options?.map((o) => o.id) ?? []).not.toContain("yes");
    expect(set.view.chips.map((c) => c.slot).sort()).toEqual(["date_time", "destination", "passengers"]); // the date has its default
    expect(set.view.cards.map((c) => c.id)).toContain("return");
    const bought = await post({ sessionId: "st2", ui: { action: "add", id: "return" } });
    expect(bought.view.cart.map((l) => l.id)).toEqual(["return"]);
    expect(bought.view.total).toBe(fare("central", "egmore") * 2 * 2); // a return for two
    const kid = await post({ sessionId: "st2", ui: { action: "set", slots: { passengers: 3 } } }); // "with my kid make it 3"
    expect(kid.view.chips.find((c) => c.slot === "passengers")?.value).toMatch(/3/);
    expect(kid.view.options?.map((o) => o.id) ?? []).not.toContain("yes");
    const stationAsTicket = await post({ sessionId: "st3", ui: { action: "add", id: "to-guindy" } });
    expect(stationAsTicket.view.chips.some((c) => c.slot === "destination")).toBe(true);
  });

  it("after two sentences it does not understand, it shows the stations to pick from, not three arbitrary ones", async () => {
    const turn = await boot("central");
    await turn("m1", "hello");
    await turn("m1", "blah blah");
    const r = await turn("m1", "qwerty zxcv");
    expect(r.view.cards.length).toBe(51);
    expect(r.view.cards.map((c) => c.id)).toContain("to-guindy");
    expect(r.reply.text).toMatch(/stations/);
    const picked = await turn("m1", { option: "to-egmore" });
    expect(picked.view.chips.some((c) => c.slot === "destination" && c.value === "Egmore")).toBe(true);
  });

  it("prices a ticket with the official fare from the kiosk's station, per passenger, and a return as two", async () => {
    const turn = await boot("central");
    const r = await turn("s_fare1", "Two tickets to Egmore");
    expect(r.view.state).toBe("BROWSE");
    const single = r.view.cards.find((c) => c.id === "single");
    const back = r.view.cards.find((c) => c.id === "return");
    expect(single?.price).toBe(2 * fare("central", "egmore"));
    expect(back?.price).toBe(2 * 2 * fare("central", "egmore"));
    const r2 = await turn("s_fare2", "Three tickets to the Airport");
    expect(r2.view.cards.find((c) => c.id === "single")?.price).toBe(3 * fare("central", "airport"));
  });

  it("the same journey costs what the official table says from another station", async () => {
    const turn = await boot("guindy");
    const r = await turn("s_fare3", "Two tickets to Egmore");
    expect(fare("guindy", "egmore")).not.toBe(fare("central", "egmore")); // guards the test: the two kiosks really differ
    expect(r.view.cards.find((c) => c.id === "single")?.price).toBe(2 * fare("guindy", "egmore"));
  });

  it("a purchase goes through to the receipt with the official total", async () => {
    const turn = await boot("central");
    await turn("s_buy", "Two tickets to Koyambedu");
    await turn("s_buy", { option: "single" });
    let r = await turn("s_buy", "no");
    expect(r.view.state).toBe("CONFIRM");
    expect(r.view.cart).toEqual([{ id: "single", label: "Single journey", unitPrice: fare("central", "koyambedu"), qty: 2 }]);
    r = await turn("s_buy", { button: "yes" });
    expect(r.view.state).toBe("PAY");
    expect(r.events).toContainEqual(expect.objectContaining({ type: "order.created", total: 2 * fare("central", "koyambedu") }));
  });

  it("understands Tamil and Hindi station names", async () => {
    const turn = await boot("central");
    expect((await turn("s_ta", "இரண்டு டிக்கெட் எழும்பூர்", "ta")).view.chips.some((c) => c.slot === "destination")).toBe(true);
    expect((await turn("s_hi", "वडापलनी के लिए दो टिकट", "hi")).view.chips.some((c) => c.slot === "destination")).toBe(true);
  });
});
