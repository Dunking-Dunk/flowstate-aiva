"use client";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { api, look, slugOf } from "./client";
import Notice from "./Notice";
import { Badge, Card, inr, when } from "./ui";

/**
 * One change to several shops. Choose the shops, choose the change, look at what it would do to each shop (nothing is written yet), then apply it. A shop that
 * cannot take it says why and the rest go ahead. Each shop of a finished change can be put back on its own.
 */
interface Shop { id: string; name: string; vertical: string; tags: string[]; status: string }
interface Result { shopId: string; status: string; message: string; before: unknown; after: unknown }
interface Batch { id: string; createdAt: string; actor: string; selector: Record<string, unknown>; change: Record<string, any>; results: (Result & { rolledBackAt?: string | null })[] }
type Who = "kind" | "tag" | "pick";
type Type = "price" | "stock" | "settings" | "item";

const SETTINGS = {
  reprompt: { label: "Seconds before it asks again", build: (v: string) => ({ thresholds: { repromptMs: Math.round(Number(v) * 1000) } }), kind: "number" },
  reset: { label: "Seconds of silence before it starts over", build: (v: string) => ({ thresholds: { resetMs: Math.round(Number(v) * 1000) } }), kind: "number" },
  saving: { label: "Save conversations", build: (v: string) => ({ saveConversations: v === "on" }), kind: "onoff" },
  hands: { label: "Hands-free", build: (v: string) => ({ handsFree: v === "on" }), kind: "onoff" },
  camera: { label: "Camera presence", build: (v: string) => ({ camera: v === "on" }), kind: "onoff" },
} as const;

const STATUS: Record<string, { text: string; tone: "blue" | "plain" | "soft" | "dark" }> = {
  will_apply: { text: "Would change", tone: "blue" },
  applied: { text: "Changed", tone: "blue" },
  unchanged: { text: "Already so", tone: "soft" },
  refused: { text: "Refused", tone: "plain" },
  rolled_back: { text: "Put back", tone: "dark" },
};

function itemOf(side: unknown): { price?: number; attrs?: Record<string, unknown> } | null {
  const v = side as { item?: { price?: number; attrs?: Record<string, unknown> } | null } | null;
  return v && typeof v === "object" && "item" in v ? v.item ?? null : null;
}

/** What a shop's row shows as "before to after", in words. */
function delta(change: Batch["change"], r: Result): string {
  if (change.type === "settings") return "settings";
  const b = itemOf(r.before);
  const a = itemOf(r.after);
  if (change.type === "price" && b && a) return `${inr(b.price ?? 0)} to ${inr(a.price ?? 0)}`;
  if (change.type === "stock") return a?.attrs?.stock === false ? "sold out" : "in stock";
  if (change.type === "item") return b ? "item replaced" : "item added";
  return "";
}

function describe(change: Batch["change"], kindName: (id: string) => string): string {
  switch (change.type) {
    case "price": return `${change.id} at ${inr(change.price)} (${kindName(change.pack)})`;
    case "stock": return `${change.id} ${change.inStock ? "back in stock" : "sold out"} (${kindName(change.pack)})`;
    case "item": return `add ${change.item?.label ?? change.item?.id} (${kindName(change.pack)})`;
    default: return `settings: ${Object.keys(change.patch ?? {}).join(", ")}`;
  }
}

export default function BulkPanel({ shops, kinds, tags, items, batches }: { shops: Shop[]; kinds: { id: string; name: string }[]; tags: string[]; items: Record<string, { id: string; label: string }[]>; batches: Batch[] }) {
  const router = useRouter();
  const [who, setWho] = useState<Who>("kind");
  const [vertical, setVertical] = useState(kinds[0]?.id ?? "");
  const [tag, setTag] = useState(tags[0] ?? "");
  const [picked, setPicked] = useState<string[]>([]);
  const [type, setType] = useState<Type>("price");
  const [pack, setPack] = useState(kinds[0]?.id ?? "");
  const [itemId, setItemId] = useState("");
  const [price, setPrice] = useState("");
  const [inStock, setInStock] = useState(false);
  const [setting, setSetting] = useState<keyof typeof SETTINGS>("reprompt");
  const [value, setValue] = useState("");
  const [newName, setNewName] = useState("");
  const [newCategory, setNewCategory] = useState("");
  const [rows, setRows] = useState<(Result & { name: string })[] | null>(null);
  const [applied, setApplied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const kindName = (id: string) => kinds.find((k) => k.id === id)?.name ?? id;
  const nameOf = (id: string) => shops.find((s) => s.id === id)?.name ?? id;
  const packItems = items[pack] ?? [];

  const selector = useMemo(() => (who === "kind" ? { vertical } : who === "tag" ? { tag } : { shops: picked }), [who, vertical, tag, picked]);
  const reached = shops.filter((s) => (who === "kind" ? s.vertical === vertical : who === "tag" ? s.tags.includes(tag) : picked.includes(s.id)));

  const change = useMemo(() => {
    if (type === "price") return { type: "price", pack, id: itemId || packItems[0]?.id || "", price: Math.round(Number(price)) };
    if (type === "stock") return { type: "stock", pack, id: itemId || packItems[0]?.id || "", inStock };
    if (type === "item") return { type: "item", pack, item: { id: slugOf(newName), label: newName.trim(), price: Math.round(Number(price)), attrs: { kind: "item", ...(newCategory.trim() ? { category: newCategory.trim().toLowerCase() } : {}) } } };
    return { type: "settings", patch: SETTINGS[setting].build(value) };
  }, [type, pack, itemId, packItems, price, inStock, newName, newCategory, setting, value]);

  const ready =
    (who !== "pick" || picked.length > 0) &&
    (who !== "tag" || !!tag) &&
    (type === "price" ? Number(price) > 0 && packItems.length > 0 : type === "item" ? !!newName.trim() && Number(price) > 0 : type === "settings" ? (SETTINGS[setting].kind === "onoff" ? !!value : Number(value) > 0) : packItems.length > 0);

  async function run(apply: boolean) {
    setBusy(true);
    setNote(null);
    const r = await api("/api/admin/bulk", "POST", { selector, change, ...(apply ? { apply: true } : {}) });
    setBusy(false);
    if (!r.ok) return setNote({ ok: false, text: r.message });
    setRows((r.data.rows as Result[]).map((x) => ({ ...x, name: nameOf(x.shopId) })));
    setApplied(apply);
    if (apply) {
      const n = (r.data.rows as Result[]).filter((x) => x.status === "applied").length;
      setNote({ ok: true, text: `Done. ${n} ${n === 1 ? "shop" : "shops"} changed. You can put any one back from the list below.` });
      router.refresh();
    }
  }

  async function putBack(batchId: string, shopId: string) {
    setBusy(true);
    const r = await api(`/api/admin/bulk/${batchId}`, "POST", { shopId });
    setBusy(false);
    setNote(r.ok ? { ok: true, text: `${nameOf(shopId)} is back as it was.` } : { ok: false, text: r.message });
    router.refresh();
  }

  const change2 = () => {
    setRows(null);
    setApplied(false);
  };
  const willApply = rows?.filter((r) => r.status === "will_apply").length ?? 0;

  return (
    <Card title="Change many shops at once" note="Choose the shops and the change. You see what it would do to each shop before anything is written.">
      <div className="grid gap-5 md:grid-cols-2">
        <fieldset>
          <legend className={look.label}>1. Which shops</legend>
          <RadioGroup value={who} onValueChange={(v) => { setWho(v as typeof who); change2(); }} className="flex flex-wrap gap-4 text-[15px]">
            {([["kind", "A kind of shop"], ["tag", "A tag"], ["pick", "Pick shops"]] as const).map(([v, t]) => (
              <label key={v} className="flex items-center gap-1.5 font-medium">
                <RadioGroupItem value={v} /> {t}
              </label>
            ))}
          </RadioGroup>
          <div className="mt-2">
            {who === "kind" && (
              <NativeSelect aria-label="Kind of shop" value={vertical} onChange={(e) => { setVertical(e.target.value); setPack(e.target.value); setItemId(""); change2(); }} className="w-full">
                {kinds.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
              </NativeSelect>
            )}
            {who === "tag" &&
              (tags.length === 0 ? (
                <p className={look.hint}>No shop has a tag yet. Add tags when you create a shop.</p>
              ) : (
                <NativeSelect aria-label="Tag" value={tag} onChange={(e) => { setTag(e.target.value); change2(); }} className="w-full">
                  {tags.map((t) => <option key={t} value={t}>{t}</option>)}
                </NativeSelect>
              ))}
            {who === "pick" && (
              <ul className="max-h-40 overflow-y-auto rounded-xl border border-border p-2 text-[15px]">
                {shops.map((s) => (
                  <li key={s.id}>
                    <label className="flex items-center gap-2 py-0.5">
                      <Checkbox checked={picked.includes(s.id)} onCheckedChange={(checked) => { setPicked(checked === true ? [...picked, s.id] : picked.filter((x) => x !== s.id)); change2(); }} />
                      {s.name} <span className="text-sm text-muted-foreground">{kindName(s.vertical)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <p className={look.hint}>{reached.length} {reached.length === 1 ? "shop" : "shops"} chosen.</p>
          </div>
        </fieldset>

        <fieldset>
          <legend className={look.label}>2. What to change</legend>
          <NativeSelect aria-label="Kind of change" value={type} onChange={(e) => { setType(e.target.value as Type); change2(); }} className="w-full">
            <option value="price">The price of an item</option>
            <option value="stock">Sold out, or back in stock</option>
            <option value="item">Add an item to the menu</option>
            <option value="settings">A setting</option>
          </NativeSelect>
          <div className="mt-2 flex flex-col gap-2">
            {type !== "settings" && (
              <NativeSelect aria-label="Menu" value={pack} onChange={(e) => { setPack(e.target.value); setItemId(""); change2(); }} className="w-full">
                {kinds.map((k) => <option key={k.id} value={k.id}>Menu of: {k.name}</option>)}
              </NativeSelect>
            )}
            {(type === "price" || type === "stock") && (
              <NativeSelect aria-label="Item" value={itemId || packItems[0]?.id || ""} onChange={(e) => { setItemId(e.target.value); change2(); }} className="w-full">
                {packItems.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
              </NativeSelect>
            )}
            {type === "stock" && (
              <NativeSelect aria-label="Stock" value={inStock ? "in" : "out"} onChange={(e) => { setInStock(e.target.value === "in"); change2(); }} className="w-full">
                <option value="out">Sold out</option>
                <option value="in">Back in stock</option>
              </NativeSelect>
            )}
            {type === "item" && (
              <>
                <Input aria-label="Name" placeholder="Name customers hear" value={newName} onChange={(e) => { setNewName(e.target.value); change2(); }} className="w-full" />
                <Input aria-label="Category" placeholder="Category (optional)" value={newCategory} onChange={(e) => { setNewCategory(e.target.value); change2(); }} className="w-full" />
              </>
            )}
            {(type === "price" || type === "item") && (
              <Input aria-label="Price in rupees" inputMode="numeric" placeholder="Price in rupees" value={price} onChange={(e) => { setPrice(e.target.value); change2(); }} className="w-40" />
            )}
            {type === "settings" && (
              <>
                <NativeSelect aria-label="Setting" value={setting} onChange={(e) => { setSetting(e.target.value as keyof typeof SETTINGS); setValue(""); change2(); }} className="w-full">
                  {Object.entries(SETTINGS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
                </NativeSelect>
                {SETTINGS[setting].kind === "onoff" ? (
                  <NativeSelect aria-label="Value" value={value} onChange={(e) => { setValue(e.target.value); change2(); }} className="w-40">
                    <option value="">Choose</option>
                    <option value="on">On</option>
                    <option value="off">Off</option>
                  </NativeSelect>
                ) : (
                  <Input aria-label="Value" inputMode="decimal" placeholder="Seconds" value={value} onChange={(e) => { setValue(e.target.value); change2(); }} className="w-40" />
                )}
              </>
            )}
          </div>
        </fieldset>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button type="button" disabled={busy || !ready} onClick={() => void run(false)} variant="outline">
          3. See what it would do
        </Button>
        {rows && !applied && willApply > 0 && (
          <Button type="button" disabled={busy} onClick={() => void run(true)} >
            Apply to {willApply} {willApply === 1 ? "shop" : "shops"}
          </Button>
        )}
      </div>

      <div className="mt-3"><Notice note={note} /></div>

      {rows && (
        <div className="mt-4 overflow-x-auto rounded-[14px] border border-border">
          <Table className="w-full min-w-[560px] text-[15px]" aria-label={applied ? "What was done" : "What it would do"}>
            <TableHeader>
              <TableRow className="text-muted-foreground">
                {["Shop", "", "What happens"].map((h) => <TableHead key={h} scope="col" className="border-b border-border px-4 py-2 font-semibold">{h}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.shopId}>
                  <TableCell className="border-b border-border px-4 py-2 font-semibold">{r.name}</TableCell>
                  <TableCell className="border-b border-border px-4 py-2"><Badge tone={STATUS[r.status]?.tone}>{STATUS[r.status]?.text ?? r.status}</Badge></TableCell>
                  <TableCell className="border-b border-border px-4 py-2">
                    {r.status === "will_apply" || r.status === "applied" ? delta(change as Batch["change"], r) : r.message}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {batches.length > 0 && (
        <div className="mt-6">
          <h3 className="text-[13px] font-semibold uppercase tracking-wider text-muted-foreground">Recent changes</h3>
          <ul className="mt-2 flex flex-col gap-3">
            {batches.map((b) => (
              <li key={b.id} className="rounded-[14px] border border-border p-4">
                <p className="font-semibold">{describe(b.change, kindName)}</p>
                <p className="text-sm text-muted-foreground">{when(new Date(b.createdAt).getTime())} by {b.actor}</p>
                <ul className="mt-2 flex flex-col gap-1 text-[15px]">
                  {b.results.map((r) => (
                    <li key={r.shopId} className="flex flex-wrap items-center gap-2">
                      <span className="min-w-[140px] font-medium">{nameOf(r.shopId)}</span>
                      <Badge tone={STATUS[r.status]?.tone}>{STATUS[r.status]?.text ?? r.status}</Badge>
                      {r.status === "applied" ? (
                        <Button type="button" disabled={busy} onClick={() => void putBack(b.id, r.shopId)} variant="link" className="h-auto p-0">Put back</Button>
                      ) : (
                        <span className="text-sm text-muted-foreground">{r.status === "rolled_back" ? "" : r.message}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
