import { z } from "zod";
import { ModuleManifest, type ModuleDefinition } from "./module";
import { ConfigError, type AppConfig } from "./config";

/** Validates manifests and each enabled module's settings (PLAN 4.5). */
export class ModuleRegistry {
  private modules = new Map<string, ModuleDefinition>();

  register(def: ModuleDefinition): void {
    const manifest = ModuleManifest.parse(def.manifest);
    if (this.modules.has(manifest.id)) throw new ConfigError(`Module "${manifest.id}" registered twice`);
    this.modules.set(manifest.id, { ...def, manifest });
  }

  /**
   * Modules set to `true` are returned as enabled. `"auto"` ones are listed separately;
   * whether their keys are present is decided by the provider resolver (task 3.4).
   */
  resolve(config: AppConfig): { enabled: ModuleManifest[]; auto: ModuleManifest[] } {
    const enabled: ModuleManifest[] = [];
    const auto: ModuleManifest[] = [];
    const problems: string[] = [];

    for (const [id, { enabled: state, ...settings }] of Object.entries(config.modules)) {
      if (state === false) continue;
      const def = this.modules.get(id);
      if (!def) {
        problems.push(`"${id}" is switched on but no such module exists`);
        continue;
      }
      const parsed = def.configSchema.safeParse(settings);
      if (!parsed.success) problems.push(`"${id}" settings: ${z.prettifyError(parsed.error)}`);
      for (const dep of def.manifest.dependsOn) {
        if (!config.modules[dep] || config.modules[dep].enabled === false) {
          problems.push(`"${id}" needs "${dep}", which is off`);
        }
      }
      (state === true ? enabled : auto).push(def.manifest);
    }

    if (problems.length) throw new ConfigError(`Invalid module config:\n- ${problems.join("\n- ")}`);
    return { enabled, auto };
  }
}
