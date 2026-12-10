import { TableCell, TableRow } from "@/components/ui/table";
import fs from "node:fs";
import path from "node:path";
import type { CapabilityName, CapabilityStatus, KeyState } from "@/core/modes";
import { resolveModes } from "@/core/modes";
import { currentConfig } from "@/core/configStore";
import { DATA_DIR } from "@/core/paths";
import { getPlatform } from "@/core/platform";
import { liveRuntime } from "@/core/runtime";
import { llmLimitedAt } from "@/core/agentLink";
import { loadMetro } from "@/core/metroData";
import { readManifests } from "@/core/packManifest";
import { adminContext } from "@/core/adminPage";
import ConfigEditor from "@/modules/admin/ConfigEditor";
import { Badge, Card, Empty, PageHeader, Table, cell, clock, quiet, when } from "@/modules/admin/ui";

const FEATURES: [CapabilityName, string, string][] = [
  ["agent", "Live voice", "Real-time voice agent (Tier 1)"],
  ["stt", "Speech in", "Listening to the customer"],
  ["tts", "Voice out", "Speaking the answer"],
  ["nlu", "Language model", "Reads sentences the rules cannot"],
  ["avatar", "Face", "The assistant on screen"],
  ["chat", "Open conversation", "Gemini answers what the rules do not understand"],
];
const STATUS: Record<CapabilityStatus, { text: string; tone: "blue" | "plain" | "soft" }> = {
  ok: { text: "On", tone: "blue" },
  key_not_set: { text: "Key not set", tone: "plain" },
  disabled: { text: "Off", tone: "soft" },
  unavailable: { text: "Not available", tone: "plain" },
};

const KEY_STATE: Record<KeyState, { text: string; tone: "blue" | "plain" | "soft" }> = {
  set: { text: "Set", tone: "blue" },
  missing: { text: "Key not set", tone: "plain" },
  optional: { text: "Not set (optional)", tone: "soft" },
  not_needed: { text: "Not needed", tone: "soft" },
};

/** The stations a kiosk can stand in (from the Chennai Metro dataset), for the "This kiosk is at" choice. */
function stationOptions(): { id: string; name: string }[] {
  try {
    const m = loadMetro();
    return m.fare_order.map((id) => ({ id, name: m.stations[id]?.name ?? id }));
  } catch {
    return [];
  }
}

/** The add-on assistants (one per pack) and their default manner, for the "Assistant roles" editor. */
function assistants() {
  try {
    return readManifests().map((m) => ({ id: m.id, name: m.name, role: m.role, summary: m.summary, prompt: m.prompt, tools: m.tools, webSources: m.web?.sources ?? [] }));
  } catch (err) {
    console.error(err);
    return [];
  }
}

/** The last few changes made here, from the audit files: setting names only, never values. */
function recentChanges(): { ts: number; text: string }[] {
  const out: { ts: number; text: string }[] = [];
  const read = (file: string, text: (r: Record<string, unknown>) => string) => {
    const p = path.join(DATA_DIR, file);
    if (!fs.existsSync(p)) return;
    for (const line of fs.readFileSync(p, "utf8").split("\n").slice(-30)) {
      try {
        const r = JSON.parse(line) as Record<string, unknown>;
        if (typeof r.ts === "number") out.push({ ts: r.ts, text: text(r) });
      } catch {
        // skip a damaged line
      }
    }
  };
  read("config.audit.jsonl", (r) => (r.what === "reset" ? "Settings: back to defaults" : `Settings changed: ${(r.keys as string[]).join(", ")}`));
  read("pack.audit.jsonl", (r) => `${String(r.pack)}: ${String(r.what)} ${String(r.detail ?? "")}`.trim());
  return out.sort((a, b) => b.ts - a.ts).slice(0, 10);
}

export default async function SettingsPage() {
  if (!(await adminContext("platform.settings"))) return <Empty>These settings run the whole platform. Your shop's settings are under Shop settings.</Empty>;
  let state: ReturnType<typeof currentConfig> | null = null;
  let problem = "";
  try {
    state = currentConfig();
  } catch (err) {
    console.error(err);
    problem = "The settings file is not valid. See the server log. The app keeps running on its last good settings.";
  }
  const modes = state ? resolveModes(process.env, state.config, liveRuntime()) : null;
  const usage = modes?.capabilities.nlu.status === "ok" ? getPlatform().llm.stats() : null;
  const changes = recentChanges();

  return (
    <>
      <PageHeader scope="platform" title="Settings" subtitle="How the kiosk listens, how long it waits, which languages it offers, and what is switched on. A change reaches the next customer; nobody mid-conversation is interrupted." />

      {llmLimitedAt() !== undefined && (
        <p role="alert" className="mb-5 rounded-[14px] border border-foreground bg-muted p-4 font-medium">
          Gemini refused a request at {when(llmLimitedAt()!)} because the key is out of requests (the free tier allows a few hundred a day) or going too fast. While that lasts,
          the assistant answers with its rules only: lists, comparisons and routes will not be chosen by the model. Use a key or model with more room, or wait for the quota to reset.
        </p>
      )}

      {problem && (
        <p role="alert" className="mb-5 rounded-[14px] border border-foreground bg-muted p-4 font-medium">
          {problem}
        </p>
      )}

      {modes && (
        <Card title="Keys" note="Set in .env, then restart with docker compose --profile voice up --build. Only the names are shown, never the values." className="mb-5">
          <Table head={["Service", "Key", "What it means"]}>
            {modes.setup.keys.map((k) => (
              <TableRow key={k.id}>
                <TableCell className={cell}>
                  <span className="font-semibold">{k.name}</span>
                </TableCell>
                <TableCell className={cell}>
                  <Badge tone={KEY_STATE[k.state].tone}>{KEY_STATE[k.state].text}</Badge>
                </TableCell>
                <TableCell className={cell}>{k.note}</TableCell>
              </TableRow>
            ))}
          </Table>
        </Card>
      )}

      {modes && (
        <Card title="Status" note={modes.tier === 1 ? "Tier 1: live voice is running." : "Tier 0: browser voice. Works with no keys."} className="mb-5">
          <Table head={["Feature", "State", "Using now"]}>
            {FEATURES.map(([name, title, what]) => {
              const c = modes.capabilities[name];
              // The 3D assistant (or the photoreal face) is the face and needs nothing; the status field itself follows the keyed vendor avatar.
              const s = STATUS[name === "avatar" && (modes.avatarVideo || modes.avatarCharacter) ? "ok" : c.status];
              return (
                <TableRow key={name}>
                  <TableCell className={cell}>
                    <span className="font-semibold">{title}</span>
                    <span className={`block text-sm ${quiet}`}>{what}</span>
                  </TableCell>
                  <TableCell className={cell}>
                    <Badge tone={s.tone}>{s.text}</Badge>
                  </TableCell>
                  <TableCell className={cell}>{c.using}</TableCell>
                </TableRow>
              );
            })}
          </Table>
          {modes.notices.length > 0 && (
            <ul className={`mt-3 list-disc pl-5 text-sm ${quiet}`}>
              {modes.notices.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          {usage && (
            <p className="mt-4 text-[15px]">
              <span className="font-semibold">Language model so far:</span> {usage.calls} calls, {usage.cacheHits} answered from memory, {usage.fallbacks} fell back to the rules, {usage.inputTokens + usage.outputTokens} tokens. Counts only; it never stores what was said.
            </p>
          )}
        </Card>
      )}

      {state && <ConfigEditor initial={state.config} overridden={state.overridden} stations={stationOptions()} assistants={assistants()} />}

      <Card title="Recent changes" note="Names of what was changed, never the values." className="mt-5">
        {changes.length === 0 ? (
          <Empty>Nothing has been changed here yet.</Empty>
        ) : (
          <ul className="flex flex-col gap-2 text-[15px]">
            {changes.map((c, i) => (
              <li key={i} className="flex flex-wrap gap-x-3">
                <span className={`tabular-nums ${quiet}`}>
                  {when(c.ts)} {clock(c.ts)}
                </span>
                <span>{c.text}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
