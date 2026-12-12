import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PackDefaultsSchema } from "@/core/shopSettings";
import { listVerticals } from "@/core/verticals";
import { onlyChanged } from "@/modules/admin/client";

const file = (pack: string) => path.join(__dirname, "../../../../packs/vertical", pack, "defaults.json");

describe("what each type of shop starts with", () => {
  // A file that does not pass is ignored at run time with only a log line, so it is checked here.
  it("every shipped pack has a manner, and a file that passes the check", () => {
    for (const pack of listVerticals()) {
      const parsed = PackDefaultsSchema.safeParse(JSON.parse(fs.readFileSync(file(pack), "utf8")));
      expect(parsed.success, pack).toBe(true);
      expect(parsed.data?.persona?.warmth, pack).toMatch(/^(friendly|formal)$/);
      // Nothing that collects personal data or deletes anything comes on by itself.
      expect(parsed.data?.data, pack).toBeUndefined();
    }
  });
  it("may set Persona and Data, never where orders are sent", () => {
    expect(PackDefaultsSchema.safeParse({ persona: { warmth: "formal" }, data: { capture: { phone: "ask" } } }).success).toBe(true);
    expect(PackDefaultsSchema.safeParse({ data: { webhook: { enabled: true, url: "https://x.example.com" } } }).success).toBe(false);
    expect(PackDefaultsSchema.safeParse({ tools: {} }).success).toBe(false);
  });
});

describe("saving only what was changed", () => {
  it("leaves out what is as the page opened", () => {
    const before = { name: "", warmth: "formal", capture: { name: "off", phone: "off" } };
    expect(onlyChanged({ ...before }, before)).toEqual({});
    expect(onlyChanged({ ...before, name: "Meera" }, before)).toEqual({ name: "Meera" });
    expect(onlyChanged({ ...before, warmth: "", capture: { name: "off", phone: "ask" } }, before)).toEqual({ warmth: "", capture: { name: "off", phone: "ask" } });
  });
});
