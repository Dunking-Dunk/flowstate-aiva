import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  // Next keeps jsx as "preserve"; the tests that render a screen need it compiled.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    include: ["tests/**/*.test.ts"],
    // Tests must never read or write the real data folder (edited catalogs, saved conversations, logs):
    // each run gets an empty one. A test that needs its own sets DATA_DIR itself.
    env: { DATA_DIR: mkdtempSync(path.join(tmpdir(), "aiva-test-data-")) },
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
});
