import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createRegistry } from "@/core/builtins";
import { loadConfig, parseConfig, type AppConfig, withLivePack } from "@/core/config";

const repoConfig = path.resolve(__dirname, "../../../../tenant.config.json");
const missing = path.join(os.tmpdir(), "aiva-no-such-override.json");
const base = () => loadConfig(repoConfig, missing);

function tempFile(content: string): string {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aiva-")), "config.json");
  fs.writeFileSync(file, content);
  return file;
}

describe("config", () => {
  it("accepts the committed tenant.config.json and its modules", () => {
    const config = base();
    expect(config.activePack).toBe("ticketing");
    expect(createRegistry().resolve(config).enabled.map((m) => m.id)).toContain("nlu.rules");
  });

  it("fails loudly on a misspelt key, a bad value or broken JSON", () => {
    expect(() => parseConfig({ ...base(), activPack: "ticketing" }, "t")).toThrow(/activPack/);
    expect(() => parseConfig({ ...base(), activePack: "cinema" }, "t")).toThrow(/activePack/);
    expect(() => parseConfig({ ...base(), thresholds: { ...base().thresholds, resetMs: 10 } }, "t")).toThrow(/resetMs/);
    expect(() => loadConfig(tempFile("{ not json"), missing)).toThrow(/Cannot read/);
  });

  it("lets an override flip the pack without losing other settings", () => {
    const config = loadConfig(repoConfig, tempFile('{"activePack":"tv-retail","thresholds":{"sttConfidence":0.5}}'));
    expect(config.activePack).toBe("tv-retail");
    expect(config.thresholds).toMatchObject({ sttConfidence: 0.5, repromptMs: 8000 });
  });

  it("ignores a broken override and keeps the committed config", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(loadConfig(repoConfig, tempFile('{"activePack":"cinema"}')).activePack).toBe("ticketing");
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("ignored override", () => {
  it("says why, so the dashboard can warn", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let reason = "";
    loadConfig(repoConfig, tempFile('{"activePack":"tv_retail"}'), undefined, (r) => (reason = r));
    expect(reason).toMatch(/activePack/);
    log.mockRestore();
  });
});

describe("override with bad modules", () => {
  it("falls back to the committed config", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const override = tempFile('{"activePack":"tv-retail","modules":{"stt.magic":{"enabled":true}}}');
    const registry = createRegistry();
    expect(loadConfig(repoConfig, override, (c) => void registry.resolve(c)).activePack).toBe("ticketing");
    log.mockRestore();
  });
});

describe("module registry", () => {
  const withModules = (modules: AppConfig["modules"]): AppConfig => ({ ...base(), modules });

  it("rejects an unknown module and a missing dependency", () => {
    const registry = createRegistry();
    expect(() => registry.resolve(withModules({ "stt.magic": { enabled: true } }))).toThrow(/no such module/);
    expect(() => registry.resolve(withModules({ "nlu.llm": { enabled: true } }))).toThrow(/needs "nlu.rules"/);
  });

  it("rejects unknown module settings and lists auto modules separately", () => {
    const registry = createRegistry();
    expect(() => registry.resolve(withModules({ "tts.browser": { enabled: true, volume: 3 } }))).toThrow(/volume/);
    const { enabled, auto } = registry.resolve(
      withModules({ "nlu.rules": { enabled: true }, "nlu.llm": { enabled: "auto" } }),
    );
    expect(enabled.map((m) => m.id)).toEqual(["nlu.rules"]);
    expect(auto.map((m) => m.id)).toEqual(["nlu.llm"]);
  });
});

describe("the store that opens: the Chennai Metro guide only with the live voice keys", () => {
  const keys = { LIVEKIT_URL: "wss://x", LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "s", SARVAM_API_KEY: "v", LLM_PROVIDER: "gemini", LLM_API_KEY: "g", LLM_MODEL: "m" };
  const committed = () => loadConfig(repoConfig, missing);

  it("no keys, or keys without Gemini: the demo counter, which needs none", () => {
    expect(withLivePack(committed(), undefined, {}).activePack).toBe("ticketing");
    expect(withLivePack(committed(), undefined, { ...keys, LLM_API_KEY: "" }).activePack).toBe("ticketing");
  });

  it("all the keys: the Chennai Metro guide, with Sarvam hearing and speaking", () => {
    const c = withLivePack(committed(), undefined, keys);
    expect(c.activePack).toBe("chennai-metro");
    expect(c.speech).toEqual({ hearing: "sarvam", voice: "sarvam" });
  });

  it("a store picked in the admin wins; other saved settings do not stop the guide", () => {
    expect(withLivePack({ ...committed(), activePack: "tv-retail" }, { activePack: "tv-retail" }, keys).activePack).toBe("tv-retail");
    expect(withLivePack(committed(), { handsFree: false }, keys).activePack).toBe("chennai-metro");
  });
});
