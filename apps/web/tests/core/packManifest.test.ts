import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigPatchSchema } from "@/core/configStore";
import { loadConfig, parseConfig } from "@/core/config";
import { effectiveRole, readManifest, readManifests } from "@/core/packManifest";

const repoConfig = path.resolve(__dirname, "../../../../tenant.config.json");
const missing = path.join(os.tmpdir(), "aiva-no-such-override.json");
const base = () => loadConfig(repoConfig, missing);
const withRoles = (roles: unknown) => parseConfig({ ...JSON.parse(JSON.stringify(base())), roles }, "test");

describe("pack manifests (add-on assistants)", () => {
  it("every pack declares what kind of assistant it is", () => {
    const all = readManifests();
    expect(all.map((m) => m.id).sort()).toEqual(["billing", "cafe", "chennai-metro", "cinema-snacks", "cinema-tickets", "home-appliances", "ticketing", "tv-retail"]);
    expect(readManifest("tv-retail").role).toBe("sales");
    expect(readManifest("tv-retail").tools).toEqual(["screen", "advise", "explain"]);
    expect(readManifest("chennai-metro").tools).toEqual(["screen", "guide", "nearest"]);
    for (const m of all) expect(m.prompt.length).toBeGreaterThan(40);
  });

  it("uses the pack's own prompt until the admin writes one", () => {
    const role = effectiveRole("tv-retail", base());
    expect(role.prompt).toBe(readManifest("tv-retail").prompt);
    const edited = effectiveRole("tv-retail", withRoles({ "tv-retail": { prompt: "  Be brief and funny.  " } }));
    expect(edited.prompt).toBe("Be brief and funny.");
    expect(effectiveRole("tv-retail", withRoles({ "tv-retail": { prompt: "" } })).prompt).toBe(readManifest("tv-retail").prompt); // empty = the default again
  });

  it("the admin can switch the web tool off, and a pack without sources never has it", () => {
    expect(effectiveRole("tv-retail", base()).tools).toContain("explain");
    const off = effectiveRole("tv-retail", withRoles({ "tv-retail": { web: false } }));
    expect(off.tools).toEqual(["screen", "advise"]);
    expect(off.web.enabled).toBe(false);
    expect(effectiveRole("chennai-metro", base()).web.enabled).toBe(false);
  });

  it("a prompt is limited and a role for an unknown pack is refused", () => {
    expect(ConfigPatchSchema.safeParse({ roles: { "tv-retail": { prompt: "x".repeat(801) } } }).success).toBe(false);
    expect(ConfigPatchSchema.safeParse({ roles: { cinema: { prompt: "hi" } } }).success).toBe(false);
    expect(ConfigPatchSchema.safeParse({ roles: { "tv-retail": { prompt: "ok", price: 1 } } }).success).toBe(false); // nothing but the manner can be set here
    expect(ConfigPatchSchema.safeParse({ roles: { "tv-retail": { prompt: "Be warm.", web: true } } }).success).toBe(true);
  });
});
