import { describe, expect, it } from "vitest";
import { createEngine } from "@/engine";
import { createHarness } from "@/engine/testing/harness";
import { createMockPorts } from "@/engine/testing/mocks";
import { bestSeats, clock12, seatsInText, showInText, upcomingShows } from "@/engine/seats";
import { loadCatalog } from "@/modules/catalog/catalog";
import { MemorySeats } from "@/modules/seats/memory";
import { TAP, scanTap, seatTap, showTap, ticketsTap } from "@/core/taps";

const TEN_AM = Date.parse("2026-12-10T10:00:00+05:30");

/** One counter of a cinema. Counters made with the same `holds` share the hall. */
function counter(holds = new Map(), clock = { at: TEN_AM }, shop = "s", orderId = "AIVA-1000", id = "visit-1") {
  const seats = new MemorySeats(shop, () => clock.at, holds);
  const ports = { ...createMockPorts(), catalog: loadCatalog("cinema-tickets"), seats };
  const engine = createEngine({ ports, defaultPack: "cinema-tickets", newOrderId: () => orderId, now: () => clock.at });
  return { h: createHarness(engine.handleTurn, { lang: "en", sessionId: id }), seats, clock, ports };
}

describe("seat logic", () => {
  it("keeps a party together near the middle, and splits only when it must", () => {
    expect(bestSeats({ rows: 6, cols: 10 }, new Set(), 2)).toEqual(["D5", "D6"]);
    expect(bestSeats({ rows: 6, cols: 10 }, new Set(), 2, "front")).toEqual(["A5", "A6"]);
    expect(bestSeats({ rows: 6, cols: 10 }, new Set(["D5"]), 2)).toEqual(["D6", "D7"]);
    expect(bestSeats({ rows: 1, cols: 4 }, new Set(["A2"]), 3)).toEqual(["A3", "A1", "A4"]);
    expect(bestSeats({ rows: 1, cols: 4 }, new Set(["A2"]), 4)).toEqual([]);
    expect(bestSeats({ rows: 2, cols: 2 }, new Set(["A2", "B2"]), 2)).toHaveLength(2);
  });

  it("reads seats and show times from what is said", () => {
    const hall = { rows: 6, cols: 10 };
    expect(seatsInText("C4 and c5 please", hall)).toEqual(["C4", "C5"]);
    expect(seatsInText("row b seat 3", hall)).toEqual(["B3"]);
    expect(seatsInText("a 2 tickets", hall)).toEqual([]);
    expect(seatsInText("z9", hall)).toEqual([]);
    const times = ["10:30", "14:00", "18:30", "21:45"];
    expect(showInText("the 6:30 show", times)).toBe("18:30");
    expect(showInText("evening show", times)).toBe("18:30");
    expect(showInText("two tickets", times)).toBeUndefined();
    expect(showInText("3 tickets", times)).toBeUndefined();
  });

  it("sells a show that has started for tomorrow, today's first", () => {
    const shows = upcomingShows({ shows: "09:00,18:30" }, new Date(TEN_AM), "Asia/Kolkata");
    expect(shows).toEqual([{ time: "18:30", date: "2026-12-10", tomorrow: false }, { time: "09:00", date: "2026-12-11", tomorrow: true }]);
    expect(clock12("18:30")).toBe("6:30 pm");
  });
});

describe("booking cinema tickets", () => {
  it("leaves the seat map when the films are asked for, or another film is named", async () => {
    const { h } = counter();
    await h.tap("button", TAP.start);
    for (const say of [
      "uh Now I see all the I see the last platform movie ticket. Can you list all the movies?",
      "what other movies are there?",
      "go back",
      "दूसरी फिल्म दिखाओ",
      "வேறு படம்",
    ]) {
      await h.say("one ticket for The Last Platform");
      const r = await h.say(say);
      expect(r.view.state, say).toBe("BROWSE");
      expect(r.view.cards, say).toHaveLength(4);
      expect(r.view.cart, say).toEqual([]);
    }
    await h.say("one ticket for The Last Platform");
    let r = await h.say("no, Chola Moon instead");
    expect(r.view.state).toBe("SEATS");
    expect(r.view.cart[0].label).toContain("Chola Moon");
    // a common word of a title does not switch films, and a question about the time does not leave
    r = await h.say("give me the row at the back");
    expect(r.view.cart[0].label).toContain("Chola Moon");
    r = await h.say("what time is the movie?");
    expect(r.view.state).toBe("SEATS");
  });

  it("never holds the customer on a step: offer, review and payment follow a change of mind", async () => {
    const to = async (state: "UPSELL" | "CONFIRM" | "PAY") => {
      const { h } = counter();
      await h.tap("button", TAP.start);
      await h.say("two tickets for Chola Moon");
      let r = await h.tap("button", TAP.seatsDone);
      if (state !== "UPSELL") r = await h.say("no");
      if (state === "PAY") r = await h.say("yes");
      expect(r.view.state).toBe(state);
      return h;
    };
    for (const state of ["UPSELL", "CONFIRM", "PAY"] as const) {
      let r = await (await to(state)).say("can you list all the movies?");
      expect(r.view.state, `${state} list`).toBe("BROWSE");
      expect(r.view.cart, `${state} list`).toEqual([]);
      if (state === "PAY") continue;
      r = await (await to(state)).say("actually Paper Kites");
      expect(r.view.state, `${state} other film`).toBe("SEATS");
      expect(r.view.cart[0].label).toContain("Paper Kites");
      r = await (await to(state)).say("can I change my seats?");
      expect(r.view.state, `${state} seats`).toBe("SEATS");
      r = await (await to(state)).say("make it A1 and A2");
      expect(r.view.seats?.mine, `${state} seat numbers`).toEqual(["A1", "A2"]);
    }
    const r = await (await to("PAY")).say("go back");
    expect(r.view.state).toBe("CONFIRM");
  });

  it('does not take a film because the sentence had "the" in it, and counts the films right', async () => {
    const { h } = counter();
    let r = await h.say("Can you list all the movies?");
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.cart).toEqual([]);
    r = await h.say("what is playing in the evening?");
    expect(r.view.cart).toEqual([]);
    await h.say("one ticket for Chola Moon");
    r = await h.say("can you list all the movies?");
    expect(r.view.cards).toHaveLength(4);
    expect(r.reply.text).toContain("4 films");
  });

  it("shows the films when they are asked for before one is picked", async () => {
    const { h } = counter();
    const r = await h.say("What movies are showing today?");
    expect(r.view.state).toBe("BROWSE");
    expect(r.view.cards).toHaveLength(4);
    expect(r.reply.text).not.toMatch(/missed|repeat/i);
  });

  it("film, seats already picked, combo, confirm, pay, and the seats are sold", async () => {
    const { h, seats } = counter();
    let r = await h.tap("button", TAP.start);
    expect(r.view.cards.map((c) => c.id)).toContain("chola-moon");
    expect(r.view.cards[0].subtitle).toMatch(/shows .*pm/);

    r = await h.say("two tickets for Chola Moon");
    expect(r.view.state).toBe("SEATS");
    expect(r.view.seats).toMatchObject({ need: 2, mine: ["D5", "D6"], rows: 6, cols: 10 });
    expect(r.view.cart[0]).toMatchObject({ qty: 2, seats: ["D5", "D6"], unitPrice: 190 });
    expect(r.view.cart[0].label).toBe("Chola Moon, 10:30 am, 10 Dec (D5 D6)");

    r = await h.tap("button", TAP.seatsDone);
    expect(r.view.state).toBe("UPSELL");
    r = await h.say("no");
    expect(r.view.state).toBe("CONFIRM");
    expect(r.view.total).toBe(380);
    r = await h.say("yes");
    expect(r.view.state).toBe("PAY");
    r = await h.tap("button", TAP.paySuccess);
    expect(r.view.state).toBe("BILL");
    expect(await seats.taken("chola-moon@2026-12-10T10:30", "someone-else")).toEqual(["D5", "D6"]);
  });

  it("changes show, seats and number of tickets by tap and by voice", async () => {
    const { h } = counter();
    await h.tap("button", TAP.start);
    let r = await h.tap("option", "chola-moon");
    expect(r.view.seats?.mine).toEqual(["D5"]);
    r = await h.tap("button", showTap("18:30"));
    expect(r.view.seats?.shows.find((x) => x.selected)?.time).toBe("18:30");
    r = await h.tap("button", ticketsTap(3));
    expect(r.view.seats?.mine).toHaveLength(3);
    r = await h.tap("button", seatTap(r.view.seats!.mine[0]));
    expect(r.view.seats?.mine).toHaveLength(2);
    r = await h.tap("button", TAP.seatsDone);
    expect(r.view.state).toBe("SEATS"); // one seat short
    r = await h.tap("button", seatTap("A1"));
    expect(r.view.seats?.mine).toContain("A1");
    r = await h.say("front row please");
    expect(r.view.seats?.mine.every((x) => x.startsWith("A"))).toBe(true);
    r = await h.say("B2 and B3 and B4");
    expect(r.view.seats?.mine).toEqual(["B2", "B3", "B4"]);
    r = await h.say("the night show");
    expect(r.view.seats?.shows.find((x) => x.selected)?.time).toBe("21:45");
    r = await h.say("yes");
    expect(r.view.state).toBe("UPSELL");
  });

  it("two counters cannot sell one seat, and stepping away gives it back", async () => {
    const holds = new Map();
    const clock = { at: TEN_AM };
    const a = counter(holds, clock, "s", "AIVA-1", "visit-a");
    const b = counter(holds, clock, "s", "AIVA-2", "visit-b");
    await a.h.tap("button", TAP.start);
    await a.h.tap("option", "chola-moon");
    await b.h.tap("button", TAP.start);
    let r = await b.h.tap("option", "chola-moon");
    expect(r.view.seats?.taken).toEqual(["D5"]);
    expect(r.view.seats?.mine).not.toContain("D5");
    r = await b.h.tap("button", seatTap("D5"));
    expect(r.reply.text).toContain("D5 is taken");
    expect(r.view.seats?.mine).not.toContain("D5");

    await a.h.tap("button", TAP.restart);
    r = await b.h.tap("button", seatTap("D5"));
    expect(r.view.seats?.mine).toEqual(["D5"]);
  });

  it("a hold that ran out and was taken is not ordered: other seats are offered", async () => {
    const holds = new Map();
    const clock = { at: TEN_AM };
    const a = counter(holds, clock, "s", "AIVA-1", "visit-a");
    const b = counter(holds, clock, "s", "AIVA-2", "visit-b");
    await a.h.tap("button", TAP.start);
    await a.h.tap("option", "chola-moon");
    await a.h.tap("button", TAP.seatsDone);
    await a.h.say("no");
    clock.at += 6 * 60_000;
    await b.h.tap("button", TAP.start);
    await b.h.tap("option", "chola-moon");
    const r = await a.h.say("yes");
    expect(r.view.state).toBe("SEATS");
    expect(r.view.seats?.mine).not.toContain("D5");
  });

  it("another shop's hall is its own", async () => {
    const holds = new Map();
    const a = counter(holds, undefined, "one");
    const b = counter(holds, undefined, "two");
    await a.h.tap("button", TAP.start);
    await a.h.tap("option", "chola-moon");
    await b.h.tap("button", TAP.start);
    expect((await b.h.tap("option", "chola-moon")).view.seats?.mine).toEqual(["D5"]);
  });

  it("an order to pay at the counter keeps its seats when the screen moves on, for half an hour", async () => {
    const holds = new Map();
    const clock = { at: TEN_AM };
    const a = counter(holds, clock);
    a.ports.payment.createQr = async () => ({ qr: "", demo: true, method: "counter" });
    await a.h.tap("button", TAP.start);
    await a.h.tap("option", "chola-moon");
    await a.h.tap("button", TAP.seatsDone);
    await a.h.say("no");
    await a.h.say("yes");
    await a.h.tap("button", TAP.atCounter);
    await a.h.tap("button", TAP.restart);
    const other = new MemorySeats("s", () => clock.at, holds);
    expect(await other.taken("chola-moon@2026-12-10T10:30", "x")).toEqual(["D5"]);
    clock.at += 31 * 60_000;
    expect(await other.taken("chola-moon@2026-12-10T10:30", "x")).toEqual([]);
  });
});

describe("a billing counter", () => {
  function till() {
    const ports = { ...createMockPorts(), catalog: loadCatalog("billing") };
    const engine = createEngine({ ports, defaultPack: "billing", newOrderId: () => "AIVA-1000", upsell: false });
    return createHarness(engine.handleTurn, { lang: "en" });
  }
  const code = async (id: string) => String((await loadCatalog("billing").get(id))!.attrs.barcode);
  const lines = (r: { view: { cart: { qty: number; id: string }[] } }) => r.view.cart.map((l) => `${l.qty} ${l.id}`);

  it("a scanned bill matches the catalogue", async () => {
    const h = till();
    let r = await h.tap("button", scanTap(await code("milk-500ml")));
    expect(lines(r)).toEqual(["1 milk-500ml"]);
    r = await h.say(await code("bread")); // a scanner that typed into the text box
    r = await h.tap("button", scanTap(await code("milk-500ml")));
    expect(lines(r)).toEqual(["2 milk-500ml", "1 bread"]);
    expect(r.view.total).toBe(28 * 2 + 45);
    expect(r.view.state).toBe("CONFIRM");
    expect(r.reply.text).toContain("101");
  });

  it("takes items by name while the bill is on screen, and says so for a code it does not know", async () => {
    const h = till();
    await h.say("sugar");
    let r = await h.say("curd");
    expect(lines(r)).toEqual(["1 sugar-1kg", "1 curd-400g"]);
    r = await h.tap("button", scanTap("1234567890128"));
    expect(r.reply.text).toContain("barcode");
    expect(lines(r)).toEqual(["1 sugar-1kg", "1 curd-400g"]);
    r = await h.say("yes");
    expect(r.view.state).toBe("PAY");
    expect(r.view.total).toBe(86);
  });
});
