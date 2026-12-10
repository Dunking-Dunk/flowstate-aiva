"use client";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useRouter } from "next/navigation";
import { useState } from "react";

/**
 * What the store sells (the catalog): add, change, price, take out of stock, remove. Every save is
 * checked by the server against the same rules the app loads the file with, and comes back with a
 * reason when it is refused. Changes reach the next customer straight away.
 */
type Attr = string | number | boolean;
interface Item {
  id: string;
  label: string;
  price: number;
  attrs: Record<string, Attr>;
}
type Mod = { group: string; option: string; delta: string };
type Draft = {
  isNew: boolean; id: string; label: string; price: string; kind: string; stock: boolean; extra: { key: string; value: string }[];
  /** Choices that change the price (size, milk): attrs mod_<group>_<option>. */
  mods: Mod[];
  /** Hours and days it is served: attrs menu_from, menu_to, menu_days. */
  from: string; to: string; days: string;
  /** The ids a combo is made of: attr includes. */
  includes: string[];
  /** What the screen shows about it: attrs picture, description, points (one per line here, "|" when saved), good_for. */
  picture: string;
  description: string;
  points: string;
  goodFor: string;
};

const label = "mb-1 block text-sm font-semibold";
const hint = "mt-1 text-sm text-muted-foreground";
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
const HIDDEN = new Set(["kind", "stock", "pack", "menu_from", "menu_to", "menu_days", "includes", "picture", "description", "points", "good_for"]);
/** Keys the table does not spell out as "key: value" (the item is still saved with all of them). */
const TABLE_HIDDEN = new Set(["category", "summary", "brand", "warranty_years"]);
/** "washing-machine" -> "Washing machine", "tv" -> "TV". */
const pretty = (id: string) => (id.length <= 3 ? id.toUpperCase() : (id.charAt(0).toUpperCase() + id.slice(1)).replace(/[-_]/g, " "));
const isMod = (k: string) => /^mod_[a-z0-9]+_[a-z0-9][a-z0-9-]*$/.test(k);
const shown = (k: string) => !HIDDEN.has(k) && !isMod(k);
const DAYS = [
  { value: "", label: "Every day" },
  { value: "mon-fri", label: "Weekdays (Monday to Friday)" },
  { value: "sat,sun", label: "Weekends" },
];
const word = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const optionWord = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

const toValue = (s: string): Attr => (s.trim() === "true" ? true : s.trim() === "false" ? false : s.trim() !== "" && !Number.isNaN(Number(s)) ? Number(s) : s);

function draftOf(item: Item | null, defaultKind: string): Draft {
  if (!item) return { isNew: true, id: "", label: "", price: "", kind: defaultKind, stock: true, extra: [], mods: [], from: "", to: "", days: "", includes: [], picture: "", description: "", points: "", goodFor: "" };
  return {
    isNew: false,
    id: item.id,
    label: item.label,
    price: String(item.price),
    kind: String(item.attrs.kind ?? defaultKind),
    stock: item.attrs.stock !== false,
    extra: Object.entries(item.attrs).filter(([k]) => shown(k)).map(([key, v]) => ({ key, value: String(v) })),
    mods: Object.entries(item.attrs).filter(([k, v]) => isMod(k) && typeof v === "number").map(([k, v]) => {
      const [, group, ...rest] = k.split("_");
      return { group, option: rest.join("_"), delta: String(v) };
    }),
    from: String(item.attrs.menu_from ?? ""),
    to: String(item.attrs.menu_to ?? ""),
    days: String(item.attrs.menu_days ?? ""),
    includes: String(item.attrs.includes ?? "").split(",").map((x) => x.trim()).filter(Boolean),
    picture: String(item.attrs.picture ?? ""),
    description: String(item.attrs.description ?? ""),
    points: String(item.attrs.points ?? "").split("|").map((p) => p.trim()).filter(Boolean).join("\n"),
    goodFor: String(item.attrs.good_for ?? ""),
  };
}

/** Short tags for what an item carries beyond a price: its choices, its hours, that it is a combo. */
function summary(item: Item): string[] {
  const out: string[] = [];
  const mods = Object.entries(item.attrs).filter(([k, v]) => isMod(k) && typeof v === "number");
  if (mods.length) out.push(`${mods.length} price ${mods.length === 1 ? "choice" : "choices"}`);
  if (item.attrs.menu_from && item.attrs.menu_to) out.push(`${item.attrs.menu_from} to ${item.attrs.menu_to}${item.attrs.menu_days ? `, ${item.attrs.menu_days}` : ""}`);
  else if (item.attrs.menu_days) out.push(String(item.attrs.menu_days));
  if (item.attrs.includes) out.push(`combo of ${String(item.attrs.includes).split(",").length}`);
  return out;
}

export default function CatalogEditor({ pack, items, edited, kinds }: { pack: string; items: Item[]; edited: boolean; kinds: string[] }) {
  const router = useRouter();
  const [only, setOnly] = useState<string>(""); // a kind to show on its own ("" is all)
  const categories = [...new Set(items.map((i) => (i.attrs.kind === "addon" ? "" : String(i.attrs.category ?? ""))).filter(Boolean))];
  const shownItems = !only ? items : only === "addon" ? items.filter((i) => i.attrs.kind === "addon") : items.filter((i) => String(i.attrs.category ?? "") === only);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function upload(file: File) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/catalog/picture", { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) return window.location.reload();
      if (!res.ok) return setMsg({ ok: false, text: data.message ?? "Could not upload the picture." });
      setDraft((d) => (d ? { ...d, picture: data.url } : d));
      setMsg({ ok: true, text: "Picture uploaded. Press Save to put it on the item." });
    } catch {
      setMsg({ ok: false, text: "Could not reach the server. Nothing was uploaded." });
    } finally {
      setBusy(false);
    }
  }

  async function call(method: "POST" | "DELETE", body: unknown, done: string) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/catalog", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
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

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const attrs: Record<string, Attr> = { kind: draft.kind };
    if (draft.kind !== "addon") attrs.stock = draft.stock;
    for (const { key, value } of draft.extra) if (key.trim() && value.trim() !== "") attrs[key.trim()] = toValue(value);
    for (const m of draft.mods) {
      const g = word(m.group);
      const o = optionWord(m.option);
      if (g && o && m.delta.trim() !== "" && !Number.isNaN(Number(m.delta))) attrs[`mod_${g}_${o}`] = Math.round(Number(m.delta));
    }
    if (draft.from && draft.to) {
      attrs.menu_from = draft.from;
      attrs.menu_to = draft.to;
    }
    if (draft.days) attrs.menu_days = draft.days;
    if (draft.includes.length) attrs.includes = draft.includes.join(",");
    if (draft.picture) attrs.picture = draft.picture;
    if (draft.description.trim()) attrs.description = draft.description.trim();
    const points = draft.points.split("\n").map((p) => p.trim()).filter(Boolean);
    if (points.length) attrs.points = points.join(" | ");
    if (draft.goodFor.trim()) attrs.good_for = draft.goodFor.trim();
    const id = draft.isNew ? slug(draft.label) : draft.id;
    void call("POST", { pack, item: { id, label: draft.label.trim(), price: Math.round(Number(draft.price)), attrs } }, draft.isNew ? "Added. The next customer can see it." : "Saved. The next customer sees the change.");
  };

  const toggleStock = (item: Item) =>
    void call("POST", { pack, item: { ...item, attrs: { ...item.attrs, stock: item.attrs.stock === false } } }, item.attrs.stock === false ? "Back in stock." : "Marked out of stock: customers will not be offered it.");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground">
          {items.length} items. {edited ? "You have changed this list; the standard menu is kept aside." : "This is the standard menu. Your changes are saved separately."}
        </p>
        <div className="flex gap-2">
          <Button type="button" disabled={busy} onClick={() => setDraft(draftOf(null, kinds[0] ?? "fare"))} >
            Add an item
          </Button>
          {edited && (
            <Button type="button" disabled={busy} onClick={() => void call("POST", { pack, reset: true }, "Back to the standard menu.")} variant="outline">
              Back to the standard menu
            </Button>
          )}
        </div>
      </div>

      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={`whitespace-pre-wrap rounded-lg p-3 text-sm font-medium ${msg.ok ? "bg-success text-success-foreground" : "bg-destructive/10"}`}>
          {msg.text}
        </p>
      )}

      {draft && (
        <form onSubmit={save} className="rounded-[18px] border-2 border-blue-600 bg-card p-5">
          <h3 className="text-lg font-bold">{draft.isNew ? "Add an item" : `Change ${draft.label}`}</h3>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="c-label" className={label}>Name customers hear</label>
              <Input id="c-label" required value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} className="w-full" />
              {draft.isNew && draft.label && <p className={hint}>Short code: {slug(draft.label) || "(type a name)"}. It cannot be changed later.</p>}
            </div>
            <div>
              <label htmlFor="c-price" className={label}>Price in rupees (each)</label>
              <Input id="c-price" required inputMode="numeric" value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value })} className="w-40" />
              <p className={hint}>Whole rupees. The kiosk only ever says prices from here.</p>
            </div>
            <div>
              <label htmlFor="c-kind" className={label}>Kind</label>
              <NativeSelect id="c-kind" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })} className="w-48">
                {[...new Set([...kinds, "addon"])].map((k) => (
                  <option key={k} value={k}>{k === "addon" ? "add-on (offered after a choice)" : k}</option>
                ))}
              </NativeSelect>
            </div>
            {draft.kind !== "addon" && (
              <label className="flex items-center gap-2 self-end pb-2 text-[15px] font-semibold">
                <Checkbox checked={draft.stock} onCheckedChange={(checked) => setDraft({ ...draft, stock: checked === true })} />
                In stock (offered to customers)
              </label>
            )}
          </div>

          {draft.kind !== "addon" && (
            <fieldset className="mt-4">
              <legend className={label}>Choices that change the price</legend>
              <p className={`${hint} mb-2`}>For example a size: group "size", choice "large", plus ₹30. A customer who says "large" pays the base price plus that. A choice at no charge needs no row.</p>
              {draft.mods.map((m, i) => (
                <div key={i} className="mb-2 flex flex-wrap gap-2">
                  <Input aria-label="Group" placeholder="size" value={m.group} onChange={(e) => setDraft({ ...draft, mods: draft.mods.map((r, j) => (j === i ? { ...r, group: e.target.value } : r)) })} className="w-32" />
                  <Input aria-label="Choice" placeholder="large" value={m.option} onChange={(e) => setDraft({ ...draft, mods: draft.mods.map((r, j) => (j === i ? { ...r, option: e.target.value } : r)) })} className="w-36" />
                  <Input aria-label="Price change in rupees" inputMode="numeric" placeholder="+30 or -20" value={m.delta} onChange={(e) => setDraft({ ...draft, mods: draft.mods.map((r, j) => (j === i ? { ...r, delta: e.target.value } : r)) })} className="w-32" />
                  <Button type="button" onClick={() => setDraft({ ...draft, mods: draft.mods.filter((_, j) => j !== i) })} variant="link" className="h-auto p-0">Remove</Button>
                </div>
              ))}
              <Button type="button" onClick={() => setDraft({ ...draft, mods: [...draft.mods, { group: "", option: "", delta: "" }] })} variant="link" className="h-auto p-0">Add a choice</Button>
            </fieldset>
          )}

          {draft.kind !== "addon" && (
            <fieldset className="mt-4">
              <legend className={label}>When it is served</legend>
              <div className="flex flex-wrap items-center gap-2 text-[15px]">
                <Input aria-label="Served from" type="time" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} className="w-32" />
                <span>to</span>
                <Input aria-label="Served until" type="time" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} className="w-32" />
                <NativeSelect aria-label="Days" value={DAYS.some((d) => d.value === draft.days) ? draft.days : "custom"} onChange={(e) => setDraft({ ...draft, days: e.target.value === "custom" ? "mon,tue,wed,thu,fri,sat" : e.target.value })} className="w-64">
                  {DAYS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                  {!DAYS.some((d) => d.value === draft.days) && <option value="custom">{draft.days}</option>}
                </NativeSelect>
                {(draft.from || draft.to || draft.days) && (
                  <Button type="button" onClick={() => setDraft({ ...draft, from: "", to: "", days: "" })} variant="link" className="h-auto p-0">Always</Button>
                )}
              </div>
              <p className={hint}>Leave empty to serve it all day. Outside these hours the kiosk never offers it. Give both times, or neither.</p>
            </fieldset>
          )}

          {draft.kind !== "addon" && items.filter((i) => i.id !== draft.id && i.attrs.kind !== "addon" && !i.attrs.includes).length > 1 && (
            <fieldset className="mt-4">
              <legend className={label}>A combo of other items</legend>
              <p className={`${hint} mb-2`}>Tick the items this combo is made of. It is sold at the price above, and is not offered while any of them is out of stock or not being served.</p>
              <div className="flex max-h-40 flex-wrap gap-x-5 gap-y-1 overflow-y-auto text-[15px]">
                {items.filter((i) => i.id !== draft.id && i.attrs.kind !== "addon" && !i.attrs.includes).map((i) => (
                  <label key={i.id} className="flex items-center gap-1.5">
                    <Checkbox checked={draft.includes.includes(i.id)} onCheckedChange={(checked) => setDraft({ ...draft, includes: checked === true ? [...draft.includes, i.id] : draft.includes.filter((x) => x !== i.id) })} />
                    {i.label}
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {draft.kind !== "addon" && (
            <fieldset className="mt-4">
              <legend className={label}>On the screen</legend>
              <p className={`${hint} mb-2`}>The picture is shown beside the item; the rest when a customer looks at it on its own. The assistant may repeat what you write here, so write only what is true.</p>
              <div className="flex flex-wrap items-start gap-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {draft.picture && <img src={draft.picture} alt="Picture of the item" className="h-28 w-28 rounded-xl border border-border object-contain" />}
                <div>
                  <label htmlFor="c-picture" className={label}>Picture (PNG, JPEG or WebP, at most 1 MB)</label>
                  <Input id="c-picture" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} className="h-auto max-w-full py-2" />
                  {draft.picture && (
                    <Button type="button" onClick={() => setDraft({ ...draft, picture: "" })} variant="link" className="h-auto p-0 mt-2 block">Take the picture off</Button>
                  )}
                </div>
              </div>
              <label htmlFor="c-good" className={`${label} mt-3`}>Good for</label>
              <Input id="c-good" maxLength={80} placeholder="Families of four to six" value={draft.goodFor} onChange={(e) => setDraft({ ...draft, goodFor: e.target.value })} className="w-full" />
              <label htmlFor="c-points" className={`${label} mt-3`}>Selling points (one per line, up to five)</label>
              <Textarea id="c-points" rows={4} value={draft.points} onChange={(e) => setDraft({ ...draft, points: e.target.value })} className="h-auto w-full py-2" />
              <label htmlFor="c-description" className={`${label} mt-3`}>Description</label>
              <Textarea id="c-description" rows={3} maxLength={400} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} className="h-auto w-full py-2" />
            </fieldset>
          )}

          <fieldset className="mt-4">
            <legend className={label}>Details shown in comparisons</legend>
            {draft.extra.map((row, i) => (
              <div key={i} className="mb-2 flex gap-2">
                <Input aria-label="Detail name" placeholder="e.g. validity" value={row.key} onChange={(e) => setDraft({ ...draft, extra: draft.extra.map((r, j) => (j === i ? { ...r, key: e.target.value } : r)) })} className="w-44" />
                <Input aria-label="Detail value" placeholder="e.g. Today, one way" value={row.value} onChange={(e) => setDraft({ ...draft, extra: draft.extra.map((r, j) => (j === i ? { ...r, value: e.target.value } : r)) })} className="min-w-0 flex-1" />
                <Button type="button" onClick={() => setDraft({ ...draft, extra: draft.extra.filter((_, j) => j !== i) })} variant="link" className="h-auto p-0">Remove</Button>
              </div>
            ))}
            <Button type="button" onClick={() => setDraft({ ...draft, extra: [...draft.extra, { key: "", value: "" }] })} variant="link" className="h-auto p-0">Add a detail</Button>
          </fieldset>

          <div className="mt-5 flex gap-3">
            <Button type="submit" disabled={busy} size="lg">{busy ? "Saving..." : "Save"}</Button>
            <Button type="button" onClick={() => setDraft(null)} variant="outline" size="lg">Cancel</Button>
          </div>
        </form>
      )}

      {categories.length > 1 && (
        <div role="group" aria-label="Show one kind" className="mb-3 flex flex-wrap gap-2">
          {[["", "All", items.length], ...categories.map((c) => [c, pretty(c), items.filter((i) => String(i.attrs.category ?? "") === c).length]), ...(items.some((i) => i.attrs.kind === "addon") ? [["addon", "Add-ons", items.filter((i) => i.attrs.kind === "addon").length]] : [])].map(([id, name, n]) => (
            <Button key={String(id)} type="button" size="sm" variant={only === id ? "default" : "outline"} aria-pressed={only === id} onClick={() => setOnly(String(id))} className="rounded-full">
              {name} <span className="opacity-60">{n}</span>
            </Button>
          ))}
        </div>
      )}
      <div className="overflow-x-auto rounded-[18px] border border-border bg-card">
        <Table className="w-full min-w-[640px] text-[15px]">
          <TableHeader>
            <TableRow className="text-muted-foreground">
              {["Item", "Price", "Details", "Stock", ""].map((h) => (
                <TableHead key={h} scope="col" className="border-b border-border px-4 py-3 font-semibold">{h}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shownItems.map((item) => {
              const addon = item.attrs.kind === "addon";
              const out = item.attrs.stock === false;
              return (
                <TableRow key={item.id} className={out ? "opacity-60" : ""}>
                  <TableCell className="border-b border-border px-4 py-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {typeof item.attrs.picture === "string" && item.attrs.picture && <img src={item.attrs.picture} alt="" className="mr-3 float-left h-12 w-12 rounded-lg object-contain" />}
                    <span className="font-semibold">{item.label}</span>
                    <span className="block font-mono text-xs text-muted-foreground">{item.id}</span>
                  </TableCell>
                  <TableCell className="border-b border-border px-4 py-3 tabular-nums">{inr(item.price)}</TableCell>
                  <TableCell className="border-b border-border px-4 py-3 text-sm text-muted-foreground">
                    <span className="mr-2 rounded-md bg-muted px-2 py-0.5 font-semibold text-foreground">{addon ? "add-on" : item.attrs.category ? pretty(String(item.attrs.category)) : String(item.attrs.kind ?? "")}</span>
                    {typeof item.attrs.summary === "string" && item.attrs.summary ? (
                      <>
                        {item.attrs.summary}
                        {item.attrs.brand ? ` · ${item.attrs.brand}` : ""}
                        {item.attrs.warranty_years ? ` · ${item.attrs.warranty_years} yr warranty` : ""}
                      </>
                    ) : (
                      Object.entries(item.attrs).filter(([k]) => shown(k) && !TABLE_HIDDEN.has(k)).map(([k, v]) => `${k}: ${v}`).join(" · ")
                    )}
                    {summary(item).map((t) => (
                      <span key={t} className="ml-2 inline-block rounded-md border border-border px-2 py-0.5 text-foreground">{t}</span>
                    ))}
                  </TableCell>
                  <TableCell className="border-b border-border px-4 py-3">
                    {addon ? (
                      "-"
                    ) : (
                      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => toggleStock(item)} className={out ? "border-foreground" : "border-transparent bg-success text-success-foreground"}>
                        {out ? "Out of stock" : "In stock"}
                      </Button>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap border-b border-border px-4 py-3 text-right">
                    {asking === item.id ? (
                      <span className="inline-flex items-center gap-2">
                        Remove it?
                        <Button type="button" disabled={busy} onClick={() => void call("DELETE", { pack, id: item.id }, "Removed.")} size="sm">Yes</Button>
                        <Button type="button" onClick={() => setAsking(null)} variant="link" className="h-auto p-0">No</Button>
                      </span>
                    ) : (
                      <>
                        <Button type="button" onClick={() => setDraft(draftOf(item, kinds[0] ?? "fare"))} variant="link" className="h-auto p-0 mr-3">Change</Button>
                        <Button type="button" onClick={() => setAsking(item.id)} variant="link" className="h-auto p-0 text-muted-foreground">Remove</Button>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
