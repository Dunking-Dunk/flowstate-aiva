import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { TAP, phoneTap } from "@/core/taps";
import type { TurnInput, TurnResult } from "@/core/types";

/** End to end through POST /api/turn: real engine, catalog, payment, sessions and event log. */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-e2e-"));
const configFile = path.join(dir, "tenant.config.json");
const repoConfig = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../../../../tenant.config.json"), "utf8"),
);
const usePack = (activePack: string) => fs.writeFileSync(configFile, JSON.stringify({ ...repoConfig, activePack }));

let POST: (req: Request) => Promise<Response>;

beforeAll(async () => {
  process.env.DATA_DIR = dir;
  process.env.TENANT_CONFIG = configFile;
  usePack("ticketing");
  vi.resetModules();
  ({ POST } = await import("@/app/api/turn/route"));
});

type Step = string | { button: string } | { option: string };

async function turn(sessionId: string, step: Step, lang: TurnInput["lang"] = "en"): Promise<TurnResult> {
  const input: TurnInput =
    typeof step === "string"
      ? { sessionId, lang, source: "typed", text: step }
      : {
          sessionId,
          lang,
          source: "tap",
          tap: "button" in step ? { kind: "button", value: step.button } : { kind: "option", value: step.option },
        };
  const res = await POST(new Request("http://x/api/turn", { method: "POST", body: JSON.stringify(input) }));
  expect(res.status).toBe(200);
  return res.json();
}

const log = () =>
  fs
    .readFileSync(path.join(dir, "events.jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));

describe("whole purchases through /api/turn", () => {
  it("sells two tickets, with the add-on, a demo QR and a receipt", async () => {
    let r = await turn("t1", "Two tickets to Central");
    expect(r.view.cards.map((c) => [c.id, c.price])).toEqual([["single", 80], ["return", 150], ["daypass", 240]]);
    r = await turn("t1", { option: "single" });
    expect(r.view.state).toBe("UPSELL");
    r = await turn("t1", { button: TAP.addonYes });
    expect(r.view.total).toBe(150);
    r = await turn("t1", { button: TAP.yes });
    expect(r.view.paymentQr).toMatch(/^DEMO-NOT-PAYABLE:AIVA-\d{4}:150$/);
    r = await turn("t1", { button: TAP.paySuccess });
    expect(r.view.state).toBe("BILL");
    r = await turn("t1", { button: phoneTap("9876543210") });
    expect(r.view.state).toBe("END");

    const types = log().filter((e) => e.sessionId === "t1").map((e) => e.type);
    for (const t of ["order.created", "payment.success", "bill.sent", "session.closed"]) expect(types).toContain(t);
    expect(fs.readFileSync(path.join(dir, "events.jsonl"), "utf8")).not.toContain("9876543210");
  });

  it("does not charge when the same yes arrives twice at once", async () => {
    await turn("t2", "one ticket to Airport");
    await turn("t2", { option: "single" });
    await turn("t2", { button: TAP.addonNo });
    await Promise.all([turn("t2", { button: TAP.yes }), turn("t2", { button: TAP.yes })]);
    expect(log().filter((e) => e.sessionId === "t2" && e.type === "order.created")).toHaveLength(1);
  });

  it("does not jam the kiosk when staff are called from the greeting", async () => {
    const first = await turn("greet", { button: TAP.staff });
    expect(first.view.banner).toBe("staff_requested");
    const next = await turn("greet", "Two tickets to Central");
    expect(next.view.banner).toBeUndefined();
    expect(next.view.state).toBe("BROWSE");
    const reasons = log().filter((e) => e.sessionId === "greet" && e.type === "session.closed").map((e) => e.reason);
    expect(reasons).toEqual(["staff"]);
  });

  it("calls staff from any step", async () => {
    await turn("s1", "Two tickets to Central");
    const r = await turn("s1", { button: TAP.staff });
    expect(r.view.banner).toBe("staff_requested");
  });

  it("shortens a long message, and does not count a timeout as reaching the greeting", async () => {
    await turn("gone", "Two tickets to Central " + "please ".repeat(100));
    const res = await POST(
      new Request("http://x/api/turn", {
        method: "POST",
        body: JSON.stringify({ sessionId: "gone", lang: "en", source: "tap", system: "idle_30s" }),
      }),
    );
    expect(res.status).toBe(200);
    const states = log().filter((e) => e.sessionId === "gone" && e.type === "turn.state").map((e) => e.state);
    expect(states).toEqual(["BROWSE"]);
  });

  it("keeps a running session on its pack and gives the next one the new pack", async () => {
    await turn("old", "Two tickets to Central");
    usePack("tv-retail");
    expect((await turn("old", { option: "single" })).view.cart[0].id).toBe("single");

    let r = await turn("new", "55 inch ka TV chahiye, budget pachas hazaar", "hinglish");
    r = await turn("new", "cricket", "hinglish");
    expect(r.view.cards.map((c) => c.id)).toEqual(["nova55", "kiran55", "aura55"]);
    r = await turn("new", "pehle do compare karo", "hinglish");
    expect(r.view.compare?.columns).toEqual(["Nova 55", "Kiran 55"]);
    await turn("new", { option: "nova55" }, "hinglish");
    r = await turn("new", { button: TAP.addonYes }, "hinglish");
    expect(r.view.total).toBe(50999);
    await turn("new", { button: TAP.yes }, "hinglish");
    await turn("new", { button: TAP.paySuccess }, "hinglish");
    r = await turn("new", { button: TAP.skipBill }, "hinglish");
    expect(r.view.state).toBe("END");
    expect(log().find((e) => e.sessionId === "new")?.pack).toBe("tv-retail");
    usePack("ticketing");
  });
});
