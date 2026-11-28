import { z } from "zod";

/**
 * Every module exports a manifest. The registry validates configSchema with Zod
 * at boot and loads modules enabled in tenant.config.json.
 */
export const ModuleManifest = z.object({
  id: z.string().min(1), // e.g. "tts.sarvam"
  version: z.string(),
  type: z.enum([
    "stt",
    "tts",
    "llm",
    "nlu",
    "avatar",
    "catalog",
    "visual",
    "emotion",
    "payment",
    "billing",
    "notification",
    "analytics",
    "agent",
  ]),
  dependsOn: z.array(z.string()).default([]),
});
export type ModuleManifest = z.infer<typeof ModuleManifest>;

export interface ModuleDefinition<Config = unknown> {
  manifest: ModuleManifest;
  configSchema: z.ZodType<Config>;
}
