import { describe, expect, it } from "vitest";
import { understand } from "@/nlu";
import { loadPack } from "@/engine";
import { warmUp } from "@/core/warmup";
import { listVerticals } from "@/core/verticals";

describe("warm-up", () => {
  it("runs every pack in every language without an error, and leaves later sentences fast", async () => {
    const lines: string[] = [];
    await warmUp((l) => lines.push(l));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(new RegExp(`ready for ${listVerticals().length} packs in 5 languages`)); // every vertical on disk, however many
    const a = performance.now();
    understand("सभी स्टेशन दिखाओ", { lang: "hi", slots: loadPack("chennai-metro").slots });
    expect(performance.now() - a).toBeLessThan(150); // 4.8 s before the warm-up
  }, 60_000);
});
