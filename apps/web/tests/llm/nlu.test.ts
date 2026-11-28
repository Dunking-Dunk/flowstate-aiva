import { describe, expect, it } from "vitest";
import { LlmNlu } from "@/modules/llm";
import { loadSlots } from "@/nlu";
import { fakeClient, reply } from "./helpers";

const slots = loadSlots("ticketing");
const req = (text: string, extra = {}) => ({ text, lang: "hinglish" as const, state: "DISCOVER" as const, slots, ...extra });

describe("LlmNlu", () => {
  it("is disabled, and says key_not_set, without a client", async () => {
    const nlu = new LlmNlu({ client: null });
    expect(await nlu.available()).toBe("key_not_set");
    expect(await nlu.understand(req("airport"))).toEqual({ ok: false, reason: "disabled" });
    expect(nlu.stats().calls).toBe(0);
  });

  it("returns a validated extraction and counts calls and tokens", async () => {
    const client = fakeClient(() => reply({ destination: "airport" }));
    const nlu = new LlmNlu({ client });
    expect(await nlu.available()).toBe(true);
    const out = await nlu.understand(req("jahan plane aate hain"));
    expect(out).toMatchObject({ ok: true, cached: false, extraction: { slots: { destination: "airport" } } });
    expect(nlu.stats()).toEqual({ calls: 1, cacheHits: 0, fallbacks: 0, dropped: 0, inputTokens: 100, outputTokens: 20 });
  });

  it("answers an identical request from memory", async () => {
    const client = fakeClient(() => reply({ destination: "airport" }));
    const nlu = new LlmNlu({ client });
    await nlu.understand(req("jahan plane aate hain"));
    const again = await nlu.understand(req("jahan plane aate hain"));
    expect(again).toMatchObject({ ok: true, cached: true });
    expect(client.calls).toHaveLength(1);
    expect(nlu.stats()).toMatchObject({ calls: 1, cacheHits: 1 });
  });

  it("does not send a phone number, an email or a card: they are masked first", async () => {
    const client = fakeClient(() => reply({}));
    await new LlmNlu({ client }).understand(req("mera number 9876543210 hai, mail a@b.com, card 4111 1111 1111 1111"));
    const sent = client.calls[0].user;
    expect(sent).toContain("[number]");
    expect(sent).toContain("[email]");
    expect(sent).not.toMatch(/9876543210|a@b\.com|4111/);
  });

  it("tells the model what was just asked and what is known, and sends only the pack's names", async () => {
    const client = fakeClient(() => reply({}));
    await new LlmNlu({ client }).understand(req("pata nahi", { expecting: "passengers", current: { destination: { value: "airport" } } }));
    const sent = JSON.parse(client.calls[0].user);
    expect(sent).toMatchObject({ the_assistant_just_asked_about: "passengers", already_known: { destination: "airport" } });
    expect(client.calls[0].system).toMatch(/Never guess or invent/);
    expect(client.calls[0].system).toMatch(/Never output yes or no/);
    expect(JSON.stringify(client.calls[0].schema)).toContain("old-fort");
  });

  it("skips empty and very long text without calling the model", async () => {
    const client = fakeClient(() => reply({}));
    const nlu = new LlmNlu({ client });
    expect(await nlu.understand(req(" "))).toEqual({ ok: false, reason: "skipped" });
    expect(await nlu.understand(req("x".repeat(301)))).toEqual({ ok: false, reason: "skipped" });
    expect(client.calls).toHaveLength(0);
  });

  it("falls back on a timeout, and does not wait for a model that never answers", async () => {
    const client = fakeClient(() => new Promise(() => {}));
    const nlu = new LlmNlu({ client, timeoutMs: 20 });
    const started = Date.now();
    expect(await nlu.understand(req("airport"))).toEqual({ ok: false, reason: "timeout" });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(nlu.stats()).toMatchObject({ calls: 1, fallbacks: 1 });
  });

  it("falls back on an error and on a reply of the wrong shape, and never caches a failure", async () => {
    let n = 0;
    const client = fakeClient(() => {
      n++;
      if (n === 1) throw new Error("llm_http_500");
      if (n === 2) return "not json";
      return reply({ destination: "airport" });
    });
    const nlu = new LlmNlu({ client });
    expect(await nlu.understand(req("airport"))).toEqual({ ok: false, reason: "error" });
    expect(await nlu.understand(req("airport"))).toEqual({ ok: false, reason: "invalid" });
    expect(await nlu.understand(req("airport"))).toMatchObject({ ok: true });
    expect(nlu.stats()).toMatchObject({ calls: 3, fallbacks: 2 });
  });

  it("counts the values the guardrails dropped", async () => {
    const client = fakeClient(() => reply({ destination: "mars-base", passengers: 9 }));
    const nlu = new LlmNlu({ client });
    const out = await nlu.understand(req("kahin bhi"));
    expect(out).toMatchObject({ ok: true, extraction: { slots: {}, dropped: ["destination", "passengers"] } });
    expect(nlu.stats().dropped).toBe(2);
  });

  it("keeps the cache bounded", async () => {
    const client = fakeClient(() => reply({ destination: "airport" }));
    const nlu = new LlmNlu({ client, cacheSize: 2 });
    for (const t of ["aa", "bb", "cc"]) await nlu.understand(req(t));
    await nlu.understand(req("aa")); // evicted, so asked again
    expect(client.calls).toHaveLength(4);
  });
});
