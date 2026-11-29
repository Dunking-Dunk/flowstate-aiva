import { z } from "zod";
import type { ModuleManifest } from "./module";
import { ModuleRegistry } from "./registry";

/**
 * Manifests of the modules named in tenant.config.json. A module that grows its own
 * settings replaces its line here with a definition exported from its folder.
 */
const BUILTINS: [id: string, type: ModuleManifest["type"], dependsOn?: string[]][] = [
  ["stt.browser", "stt"],
  ["tts.browser", "tts"],
  ["nlu.rules", "nlu"],
  ["avatar.drawn", "avatar"],
  ["avatar.character", "avatar"],
  ["payment.demo", "payment"],
  ["notify.simulated", "notification"],
  ["analytics.jsonl", "analytics"],
  ["stt.sarvam", "stt"],
  ["tts.sarvam", "tts"],
  ["nlu.llm", "llm", ["nlu.rules"]],
  ["agent.livekit", "agent"],
  ["agent.gemini", "agent", ["agent.livekit"]],
  ["avatar.vendor", "avatar"],
  ["avatar.video", "avatar", ["agent.livekit"]],
];

export function createRegistry(): ModuleRegistry {
  const registry = new ModuleRegistry();
  for (const [id, type, dependsOn = []] of BUILTINS) {
    registry.register({
      manifest: { id, type, version: "0.1.0", dependsOn },
      configSchema: z.strictObject({}),
    });
  }
  return registry;
}
