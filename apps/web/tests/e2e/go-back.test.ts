import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { TAP } from "@/core/taps";
import type { TurnInput, TurnResult } from "@/core/types";

/** At the add-on offer and at the review, "go back" or "show me the other options" returns to the choices, in every pack: the order is dropped, nothing is paid. */
const repoConfig = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../../tenant.config.json"), "utf8"));

async function boot(pack: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aiva-back-"));
  const configFile = path.join(dir, "tenant.config.json");
  fs.writeFileSync(configFile, JSON.stringify({ ...repoConfig, activePack: pack }));
  process.env.DATA_DIR = dir;
  process.env.TENANT_CONFIG = configFile;
  (globalThis as Record<string, unknown>).__aivaPlatform = undefined; // a fresh platform for this pack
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

/** Gets a session to the add-on offer. */
async function toOffer(pack: string, turn: Awaited<ReturnType<typeof boot>>, id: string): Promise<TurnResult> {
  if (pack === "tv-retail") {
    await turn(id, "55 inch for cricket under 80000");
    await turn(id, { option: "yes" }); // the budget is asked back
    return turn(id, { option: "nova55" });
  }
  await turn(id, pack === "ticketing" ? "Two tickets to Airport" : "Two tickets to Egmore");
  return turn(id, { option: "single" });
}

for (const pack of ["chennai-metro", "ticketing", "tv-retail"]) {
  describe(`going back to the choices (${pack})`, () => {
    it("from the add-on offer, by speaking or by the button", { timeout: 30_000 }, async () => {
      const turn = await boot(pack);
      const offer = await toOffer(pack, turn, "o1");
      expect(["UPSELL", "CONFIRM"]).toContain(offer.view.state);
      if (offer.view.state !== "UPSELL") return; // a pack with no add-on goes straight to the review (covered below)
      const back = await turn("o1", "go back");
      expect(back.view.state).toBe("BROWSE");
      if (pack !== "tv-retail") expect(back.view.cart).toHaveLength(0); // a shop that holds several products keeps what is already in the order
      expect(back.view.cards.length).toBeGreaterThan(0);
      const again = await toOffer(pack, turn, "o2");
      const byButton = await turn("o2", { button: TAP.back });
      expect(again.view.state).toBe("UPSELL");
      expect(byButton.view.state).toBe("BROWSE");
    });

    it("from the review, in English, Hindi and Tamil", { timeout: 60_000 }, async () => { // five fresh stores, slower when the whole suite runs at once
      for (const [say, lang] of [["go back", "en"], ["show me the other options", "en"], ["वापस जाओ", "hi"], ["wapas jao", "hinglish"], ["பின்னால் போ", "ta"]] as const) {
        const turn = await boot(pack);
        const id = `r_${lang}`;
        const offer = await toOffer(pack, turn, id);
        const review = offer.view.state === "UPSELL" ? await turn(id, { button: TAP.addonNo }) : offer;
        expect(review.view.state).toBe("CONFIRM");
        const back = await turn(id, say, lang);
        expect(back.view.state, `${say} (${lang})`).toBe("BROWSE");
        if (pack !== "tv-retail") expect(back.view.cart).toHaveLength(0);
        expect(back.reply.text).not.toMatch(/yes/i);
      }
    });

    it("an ordinary no still means no, and a yes still pays", async () => {
      const turn = await boot(pack);
      const offer = await toOffer(pack, turn, "p1");
      const review = offer.view.state === "UPSELL" ? await turn("p1", { button: TAP.addonNo }) : offer;
      const paid = await turn("p1", { button: TAP.yes });
      expect(paid.view.state).toBe("PAY");
      expect(review.view.state).toBe("CONFIRM");
    });
  });
}
