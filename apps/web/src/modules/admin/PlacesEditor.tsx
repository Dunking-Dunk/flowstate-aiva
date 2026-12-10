"use client";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * Where customers can go and what they can choose (stations, TV uses, travel days): the names the kiosk
 * listens for. Each one has a name, the same name in other languages, and the other ways people say
 * it ("spellings"). A save is checked by the server first and comes back with a reason when refused.
 */
interface Place {
  id: string;
  label: string;
  names?: Record<string, string>;
  aliases: string[];
  closed?: boolean;
}
interface Group {
  slot: string;
  type: string;
  title: string;
  values: Place[];
}
type Draft = { slot: string; isNew: boolean; id: string; label: string; hi: string; ta: string; aliases: string };

const label = "mb-1 block text-sm font-semibold";
const hint = "mt-1 text-sm text-muted-foreground";
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

const NOUN: Record<string, [string, string]> = {
  destination: ["station", "Stations customers can ask for"],
  date_time: ["day", "Travel days customers can say"],
  use_case: ["use", "What the TV is for"],
};

export default function PlacesEditor({ pack, groups, edited }: { pack: string; groups: Group[]; edited: boolean }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function call(method: "POST" | "DELETE", body: unknown, done: string) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/places", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) return window.location.reload();
      if (!res.ok) return setMsg({ ok: false, text: data.message ?? "Could not save. Nothing was changed." });
      setMsg({ ok: true, text: done });
      setDraft(null);
      setAsking(null);
      router.refresh();
    } catch {
      setMsg({ ok: false, text: "Could not reach the server. Nothing was changed." });
    } finally {
      setBusy(false);
    }
  }

  const open = (slot: string, p?: Place) =>
    setDraft({ slot, isNew: !p, id: p?.id ?? "", label: p?.label ?? "", hi: p?.names?.hi ?? "", ta: p?.names?.ta ?? "", aliases: (p?.aliases ?? []).join(", ") });

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const aliases = draft.aliases.split(/[,\n]/).map((a) => a.trim()).filter(Boolean);
    void call(
      "POST",
      { pack, slot: draft.slot, place: { id: draft.isNew ? slug(draft.label) : draft.id, label: draft.label.trim(), names: { hi: draft.hi.trim(), ta: draft.ta.trim() }, aliases } },
      draft.isNew ? "Added. The kiosk understands it from the next customer." : "Saved. The kiosk understands the change from the next customer.",
    );
  };

  return (
    <div className="flex flex-col gap-5">
      {edited && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-muted p-4">
          <p className="font-medium">You have changed these lists. The shipped demo lists are kept aside.</p>
          <Button type="button" disabled={busy} onClick={() => void call("POST", { pack, reset: true }, "Back to the shipped demo lists.")} variant="outline">
            Back to the demo lists
          </Button>
        </div>
      )}

      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={`whitespace-pre-wrap rounded-lg p-3 text-sm font-medium ${msg.ok ? "bg-success text-success-foreground" : "bg-destructive/10"}`}>
          {msg.text}
        </p>
      )}

      {draft && (
        <form onSubmit={save} className="rounded-[18px] border-2 border-blue-600 bg-card p-5">
          <h3 className="text-lg font-bold">{draft.isNew ? "Add one" : `Change ${draft.label}`}</h3>
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            <div>
              <label htmlFor="p-label" className={label}>Name (English)</label>
              <Input id="p-label" required value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} className="w-full" />
              {draft.isNew && draft.label && <p className={hint}>Short code: {slug(draft.label) || "(type a name)"}. It cannot be changed later.</p>}
            </div>
            <div>
              <label htmlFor="p-hi" className={label}>In Hindi (optional)</label>
              <Input id="p-hi" value={draft.hi} onChange={(e) => setDraft({ ...draft, hi: e.target.value })} className="w-full" />
            </div>
            <div>
              <label htmlFor="p-ta" className={label}>In Tamil (optional)</label>
              <Input id="p-ta" value={draft.ta} onChange={(e) => setDraft({ ...draft, ta: e.target.value })} className="w-full" />
            </div>
          </div>
          <div className="mt-4">
            <label htmlFor="p-al" className={label}>Other ways people say it (spellings and nicknames, separated by commas)</label>
            <Textarea id="p-al" rows={2} value={draft.aliases} onChange={(e) => setDraft({ ...draft, aliases: e.target.value })} className="w-full" />
            <p className={hint}>Add how it sounds when someone says it, in any language, e.g. “sentral”, “सेंट्रल”, “சென்ட்ரல்”. Spellings that are also everyday words can be mistaken, so keep them specific.</p>
          </div>
          <div className="mt-5 flex gap-3">
            <Button type="submit" disabled={busy} size="lg">{busy ? "Saving..." : "Save"}</Button>
            <Button type="button" onClick={() => setDraft(null)} variant="outline" size="lg">Cancel</Button>
          </div>
        </form>
      )}

      {groups.map((g) => {
        const [noun, heading] = NOUN[g.slot] ?? [g.slot.replace(/_/g, " "), g.title];
        return (
          <section key={g.slot} className="rounded-[18px] border border-border bg-card p-[22px]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold">{heading}</h2>
                <p className="text-sm text-muted-foreground">{g.values.length} in the list</p>
              </div>
              <Button type="button" disabled={busy} onClick={() => open(g.slot)} >
                Add a {noun}
              </Button>
            </div>
            <div className="mt-3 overflow-x-auto">
              <Table className="w-full min-w-[600px] text-[15px]">
                <TableHeader>
                  <TableRow className="text-muted-foreground">
                    {["Name", "Hindi", "Tamil", "Also understood as", ""].map((h) => (
                      <TableHead key={h} scope="col" className="border-b border-border py-3 pr-4 font-semibold">{h}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {g.values.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell className="border-b border-border py-3 pr-4 align-top">
                        <span className="font-semibold">{p.label}</span>
                        {p.closed && <span className="ml-2 rounded-md border border-foreground px-1.5 text-xs font-semibold uppercase">Not open yet</span>}
                        <span className="block font-mono text-xs text-muted-foreground">{p.id}</span>
                      </TableCell>
                      <TableCell className="border-b border-border py-3 pr-4 align-top">{p.names?.hi ?? "-"}</TableCell>
                      <TableCell className="border-b border-border py-3 pr-4 align-top">{p.names?.ta ?? "-"}</TableCell>
                      <TableCell className="border-b border-border py-3 pr-4 align-top text-sm text-muted-foreground">{p.aliases.length ? p.aliases.join(", ") : "-"}</TableCell>
                      <TableCell className="whitespace-nowrap border-b border-border py-3 text-right align-top">
                        {asking === `${g.slot}/${p.id}` ? (
                          <span className="inline-flex items-center gap-2">
                            Remove it?
                            <Button type="button" disabled={busy} onClick={() => void call("DELETE", { pack, slot: g.slot, id: p.id }, "Removed.")} size="sm">Yes</Button>
                            <Button type="button" onClick={() => setAsking(null)} variant="link" className="h-auto p-0">No</Button>
                          </span>
                        ) : (
                          <>
                            <Button type="button" onClick={() => open(g.slot, p)} variant="link" className="h-auto p-0 mr-3">Change</Button>
                            <Button type="button" onClick={() => setAsking(`${g.slot}/${p.id}`)} variant="link" className="h-auto p-0 text-muted-foreground">Remove</Button>
                          </>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </section>
        );
      })}
    </div>
  );
}
