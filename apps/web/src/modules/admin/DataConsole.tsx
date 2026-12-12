"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CONSENT_MAX, DataSettingsSchema, RETENTION_MAX_DAYS, type DataSettings, type SaveMode } from "@/core/dataPolicy";
import { api, look } from "./client";
import { Choice, SaveBar, Section, SwitchRow } from "./form";
import Notice from "./Notice";

const MODES: [SaveMode, string][] = [["off", "Keep nothing"], ["summary", "What happened"], ["full", "Everything said"]];
const MODE_HINT: Record<SaveMode, string> = {
  off: "No conversation is kept. The admin's Conversations page stays empty. Orders are still recorded.",
  summary: "The steps, products and totals are kept, without the words of the customer or the assistant.",
  full: "The words are kept too. Phone numbers and emails are hidden before saving.",
};

/**
 * What a shop keeps of its conversations and where its finished orders go. The shop manager's own Save switch stays and wins when it says no. The destination's key
 * is never typed here: only the NAME of a setting on the server, filled in there.
 */
export default function DataConsole({ shop, initial, managerSaves, allowedHosts, secretSet }: { shop: { id: string; name: string }; initial: DataSettings; managerSaves: boolean; allowedHosts: string[]; secretSet: boolean }) {
  const router = useRouter();
  const [save, setSave] = useState<SaveMode>(initial.save ?? "full");
  const [days, setDays] = useState(String(initial.retentionDays ?? 0));
  const [consent, setConsent] = useState(initial.consentText ?? "");
  const [hook, setHook] = useState({ enabled: initial.webhook?.enabled ?? false, url: initial.webhook?.url ?? "", headerName: initial.webhook?.headerName ?? "Authorization", secret: initial.webhook?.secret ?? "", prefix: initial.webhook?.prefix ?? "Bearer " });
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [sure, setSure] = useState(false);

  const webhook = { enabled: hook.enabled, url: hook.url.trim(), headerName: hook.headerName.trim() || "Authorization", secret: hook.secret.trim(), prefix: hook.prefix };
  const data = { save, retentionDays: Number(days) || 0, consentText: consent.trim(), ...(webhook.url || initial.webhook ? { webhook } : {}) };
  const check = DataSettingsSchema.safeParse(data);
  const host = (() => {
    try {
      return new URL(webhook.url).hostname.toLowerCase();
    } catch {
      return "";
    }
  })();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!check.success) return;
    setBusy(true);
    setNote(null);
    const r = await api<{ removed?: number; warnings?: string[] }>("/api/admin/data", "PATCH", { data: check.data });
    setBusy(false);
    const parts = ["Saved. The next customer gets it.", ...(r.data.removed ? [`${r.data.removed} older conversation turns were deleted.`] : []), ...(r.data.warnings ?? [])];
    setNote(r.ok ? { ok: true, text: parts.join("\n") } : { ok: false, text: r.message });
    if (r.ok) router.refresh();
  }

  async function sendTest() {
    setTesting(true);
    setTest(null);
    const r = await api<{ ok: boolean; message?: string }>("/api/admin/data/test", "POST", { webhook });
    setTesting(false);
    setTest({ ok: r.ok && r.data.ok === true, text: r.ok ? (r.data.message ?? "") : r.message });
  }

  async function wipe() {
    if (!sure) return setSure(true);
    setSure(false);
    const r = await api<{ removed?: number }>("/api/admin/conversations", "DELETE");
    setNote(r.ok ? { ok: true, text: `Deleted ${r.data.removed ?? 0} saved conversation turns of ${shop.name}.` } : { ok: false, text: r.message });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <Section title="What is kept" note="Of each conversation at this shop.">
        <Choice label="What is kept" options={MODES} value={save} onChange={(v) => setSave(v as SaveMode)} />
        <p className={look.hint}>{MODE_HINT[save]}</p>
        {!managerSaves && <p role="status" className="mt-2 text-sm text-amber-700 dark:text-amber-400">The shop manager has switched &quot;Save conversations&quot; off, so nothing is kept whatever is chosen here. The stricter of the two applies.</p>}
        <div className="mt-4">
          <label htmlFor="d-days" className={look.label}>Delete conversations older than (days)</label>
          <Input id="d-days" inputMode="numeric" className="w-28" value={days} onChange={(e) => setDays(e.target.value)} />
          <p className={look.hint}>0 keeps them until they are deleted by hand. At most {RETENTION_MAX_DAYS}. Older conversations are deleted as soon as this is saved, and after that once an hour.</p>
        </div>
      </Section>

      <Section title="What the customer is told" note="One line on the welcome screen, for example what is kept and why. Leave empty to show nothing.">
        <label htmlFor="d-consent" className="sr-only">Line on the welcome screen</label>
        <Textarea id="d-consent" rows={2} maxLength={CONSENT_MAX + 50} value={consent} onChange={(e) => setConsent(e.target.value)} placeholder="This counter keeps a short record of your visit to improve service. Phone numbers and emails are never kept." />
        <p className={`${look.hint} tabular-nums`}>{consent.trim().length}/{CONSENT_MAX}</p>
      </Section>

      <Section title="Send finished orders to" note="Each order is sent as JSON to the shop's own system when it is placed (before any payment finishes): lines and total only, never a customer's name, number or words.">
        <SwitchRow label="Send orders" hint="Off keeps the address saved but sends nothing." checked={hook.enabled} onChange={(v) => setHook({ ...hook, enabled: v })} />
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <div className="md:col-span-2">
            <label htmlFor="d-url" className={look.label}>Address</label>
            <Input id="d-url" value={hook.url} placeholder="https://orders.example.com/aiva" onChange={(e) => setHook({ ...hook, url: e.target.value })} />
            <p className={`${look.hint} ${host && !allowedHosts.includes(host) ? "text-destructive" : ""}`}>
              {host && !allowedHosts.includes(host) ? `${host} is not an approved host yet: nothing can be sent there. Approved: ${allowedHosts.join(", ") || "none"}.` : host ? `${host} is approved.` : "Starts with https://."}
            </p>
          </div>
          <div>
            <label htmlFor="d-secret" className={look.label}>Key: server setting</label>
            <Input id="d-secret" value={hook.secret} placeholder="TOOL_SECRET_ORDERS" onChange={(e) => setHook({ ...hook, secret: e.target.value.toUpperCase() })} />
            <p className={look.hint}>{hook.secret ? (secretSet && hook.secret === initial.webhook?.secret ? "Set on the server." : "Fill it in on the server (.env.tools), then save. Never type the key here.") : "Empty sends no key."}</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div><label htmlFor="d-hn" className={look.label}>Header</label><Input id="d-hn" value={hook.headerName} onChange={(e) => setHook({ ...hook, headerName: e.target.value })} /></div>
            <div><label htmlFor="d-pf" className={look.label}>In front</label><Input id="d-pf" value={hook.prefix} onChange={(e) => setHook({ ...hook, prefix: e.target.value })} /></div>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button type="button" variant="outline" onClick={sendTest} disabled={testing || !webhook.url}>{testing ? "Sending..." : "Send a test order"}</Button>
          {test && <span role={test.ok ? "status" : "alert"} className={`text-sm ${test.ok ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}`}>{test.text}</span>}
        </div>
      </Section>

      <Section title="Delete" note="Removes every saved conversation of this shop, from the files and the database. Orders and counts stay. This cannot be undone.">
        <Button type="button" variant={sure ? "destructive" : "outline"} onClick={wipe} onBlur={() => setSure(false)}>{sure ? "Yes, delete them all" : `Delete all conversations of ${shop.name}`}</Button>
      </Section>

      <SaveBar>
        <Button type="submit" disabled={busy || !check.success}>{busy ? "Saving..." : "Save"}</Button>
        {!check.success && <span role="alert" className="text-sm text-destructive">{check.error.issues[0]?.message}</span>}
        <div className="min-w-0 flex-1 empty:hidden"><Notice note={note} /></div>
      </SaveBar>
    </form>
  );
}
