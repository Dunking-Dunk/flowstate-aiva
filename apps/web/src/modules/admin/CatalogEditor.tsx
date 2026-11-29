"use client";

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
type Draft = { isNew: boolean; id: string; label: string; price: string; kind: string; stock: boolean; extra: { key: string; value: string }[] };

const field = "h-11 rounded-xl border-[1.5px] border-[#D5D8DE] bg-white px-3 text-[15px]";
const label = "mb-1 block text-sm font-semibold";
const hint = "mt-1 text-sm text-[#5B6270]";
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
const HIDDEN = new Set(["kind", "stock", "pack"]);

const toValue = (s: string): Attr => (s.trim() === "true" ? true : s.trim() === "false" ? false : s.trim() !== "" && !Number.isNaN(Number(s)) ? Number(s) : s);

function draftOf(item: Item | null, defaultKind: string): Draft {
  if (!item) return { isNew: true, id: "", label: "", price: "", kind: defaultKind, stock: true, extra: [] };
  return {
    isNew: false,
    id: item.id,
    label: item.label,
    price: String(item.price),
    kind: String(item.attrs.kind ?? defaultKind),
    stock: item.attrs.stock !== false,
    extra: Object.entries(item.attrs).filter(([k]) => !HIDDEN.has(k)).map(([key, v]) => ({ key, value: String(v) })),
  };
}

export default function CatalogEditor({ pack, items, edited, kinds }: { pack: string; items: Item[]; edited: boolean; kinds: string[] }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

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
    const id = draft.isNew ? slug(draft.label) : draft.id;
    void call("POST", { pack, item: { id, label: draft.label.trim(), price: Math.round(Number(draft.price)), attrs } }, draft.isNew ? "Added. The next customer can see it." : "Saved. The next customer sees the change.");
  };

  const toggleStock = (item: Item) =>
    void call("POST", { pack, item: { ...item, attrs: { ...item.attrs, stock: item.attrs.stock === false } } }, item.attrs.stock === false ? "Back in stock." : "Marked out of stock: customers will not be offered it.");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[#5B6270]">
          {items.length} items. {edited ? "You have changed this list; the shipped demo list is kept aside." : "This is the shipped demo list. Your changes are saved separately."}
        </p>
        <div className="flex gap-2">
          <button type="button" disabled={busy} onClick={() => setDraft(draftOf(null, kinds[0] ?? "fare"))} className="h-11 rounded-xl bg-[#111111] px-5 text-[15px] font-semibold text-white disabled:opacity-40">
            Add an item
          </button>
          {edited && (
            <button type="button" disabled={busy} onClick={() => void call("POST", { pack, reset: true }, "Back to the shipped demo list.")} className="h-11 rounded-xl border-[1.5px] border-[#111111] px-4 text-[15px] font-semibold disabled:opacity-40">
              Back to the demo list
            </button>
          )}
        </div>
      </div>

      {msg && (
        <p role={msg.ok ? "status" : "alert"} className={`whitespace-pre-wrap rounded-lg p-3 text-sm font-medium ${msg.ok ? "bg-[#EAF5EC]" : "bg-[#FBEAEA]"}`}>
          {msg.text}
        </p>
      )}

      {draft && (
        <form onSubmit={save} className="rounded-[18px] border-2 border-blue-600 bg-white p-5">
          <h3 className="text-lg font-bold">{draft.isNew ? "Add an item" : `Change ${draft.label}`}</h3>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="c-label" className={label}>Name customers hear</label>
              <input id="c-label" required value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} className={`${field} w-full`} />
              {draft.isNew && draft.label && <p className={hint}>Short code: {slug(draft.label) || "(type a name)"}. It cannot be changed later.</p>}
            </div>
            <div>
              <label htmlFor="c-price" className={label}>Price in rupees (each)</label>
              <input id="c-price" required inputMode="numeric" value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value })} className={`${field} w-40`} />
              <p className={hint}>Whole rupees. The kiosk only ever says prices from here.</p>
            </div>
            <div>
              <label htmlFor="c-kind" className={label}>Kind</label>
              <select id="c-kind" value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })} className={`${field} w-48`}>
                {[...new Set([...kinds, "addon"])].map((k) => (
                  <option key={k} value={k}>{k === "addon" ? "add-on (offered after a choice)" : k}</option>
                ))}
              </select>
            </div>
            {draft.kind !== "addon" && (
              <label className="flex items-center gap-2 self-end pb-2 text-[15px] font-semibold">
                <input type="checkbox" checked={draft.stock} onChange={(e) => setDraft({ ...draft, stock: e.target.checked })} className="h-5 w-5" />
                In stock (offered to customers)
              </label>
            )}
          </div>

          <fieldset className="mt-4">
            <legend className={label}>Details shown in comparisons</legend>
            {draft.extra.map((row, i) => (
              <div key={i} className="mb-2 flex gap-2">
                <input aria-label="Detail name" placeholder="e.g. validity" value={row.key} onChange={(e) => setDraft({ ...draft, extra: draft.extra.map((r, j) => (j === i ? { ...r, key: e.target.value } : r)) })} className={`${field} w-44`} />
                <input aria-label="Detail value" placeholder="e.g. Today, one way" value={row.value} onChange={(e) => setDraft({ ...draft, extra: draft.extra.map((r, j) => (j === i ? { ...r, value: e.target.value } : r)) })} className={`${field} min-w-0 flex-1`} />
                <button type="button" onClick={() => setDraft({ ...draft, extra: draft.extra.filter((_, j) => j !== i) })} className="h-11 rounded-xl px-3 text-[15px] font-semibold underline">Remove</button>
              </div>
            ))}
            <button type="button" onClick={() => setDraft({ ...draft, extra: [...draft.extra, { key: "", value: "" }] })} className="text-[15px] font-semibold underline">Add a detail</button>
          </fieldset>

          <div className="mt-5 flex gap-3">
            <button type="submit" disabled={busy} className="h-12 rounded-xl bg-[#111111] px-6 text-base font-semibold text-white disabled:opacity-40">{busy ? "Saving..." : "Save"}</button>
            <button type="button" onClick={() => setDraft(null)} className="h-12 rounded-xl border-[1.5px] border-[#D5D8DE] px-6 text-base font-semibold">Cancel</button>
          </div>
        </form>
      )}

      <div className="overflow-x-auto rounded-[18px] border-[1.5px] border-[#D5D8DE] bg-white">
        <table className="w-full min-w-[640px] border-collapse text-left text-[15px]">
          <thead>
            <tr className="text-[#5B6270]">
              {["Item", "Price", "Details", "Stock", ""].map((h) => (
                <th key={h} scope="col" className="border-b border-[#E4E6EB] px-4 py-3 font-semibold">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const addon = item.attrs.kind === "addon";
              const out = item.attrs.stock === false;
              return (
                <tr key={item.id} className={out ? "opacity-60" : ""}>
                  <td className="border-b border-[#E4E6EB] px-4 py-3">
                    <span className="font-semibold">{item.label}</span>
                    <span className="block font-mono text-xs text-[#5B6270]">{item.id}</span>
                  </td>
                  <td className="border-b border-[#E4E6EB] px-4 py-3 tabular-nums">{inr(item.price)}</td>
                  <td className="border-b border-[#E4E6EB] px-4 py-3 text-sm text-[#5B6270]">
                    <span className="mr-2 rounded-md bg-[#F4F5F7] px-2 py-0.5 font-semibold text-[#111111]">{addon ? "add-on" : String(item.attrs.kind ?? "")}</span>
                    {Object.entries(item.attrs).filter(([k]) => !HIDDEN.has(k)).map(([k, v]) => `${k}: ${v}`).join(" · ")}
                  </td>
                  <td className="border-b border-[#E4E6EB] px-4 py-3">
                    {addon ? (
                      "-"
                    ) : (
                      <button type="button" disabled={busy} onClick={() => toggleStock(item)} className={`rounded-md px-2.5 py-1 text-sm font-semibold ${out ? "border border-[#111111]" : "bg-[#EAF5EC]"}`}>
                        {out ? "Out of stock" : "In stock"}
                      </button>
                    )}
                  </td>
                  <td className="whitespace-nowrap border-b border-[#E4E6EB] px-4 py-3 text-right">
                    {asking === item.id ? (
                      <span className="inline-flex items-center gap-2">
                        Remove it?
                        <button type="button" disabled={busy} onClick={() => void call("DELETE", { pack, id: item.id }, "Removed.")} className="rounded-lg bg-[#111111] px-3 py-1.5 font-semibold text-white">Yes</button>
                        <button type="button" onClick={() => setAsking(null)} className="font-semibold underline">No</button>
                      </span>
                    ) : (
                      <>
                        <button type="button" onClick={() => setDraft(draftOf(item, kinds[0] ?? "fare"))} className="mr-3 font-semibold underline">Change</button>
                        <button type="button" onClick={() => setAsking(item.id)} className="font-semibold text-[#5B6270] underline">Remove</button>
                      </>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
