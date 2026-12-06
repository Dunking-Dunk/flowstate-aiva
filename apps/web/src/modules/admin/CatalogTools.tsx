"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, look } from "./client";
import Notice from "./Notice";
import { Badge, inr, when } from "./ui";

/**
 * Around the menu: a newer template to accept, the menu as a spreadsheet (download, edit, bring back), a photo of a menu read into a draft, and the history of
 * changes with an undo for each. Nothing here saves a spreadsheet or a photo's draft until the manager has seen what it would change and confirmed.
 */
type Item = { id: string; label: string; price: number; attrs: Record<string, string | number | boolean> };
interface Plan { added: Item[]; changed: { before: Item; after: Item }[]; removed: Item[]; unchanged: number; problems: string[] }
interface Template { have: number; latest: number; changes: boolean; add: Item[]; update: { before: Item; after: Item }[]; kept: { id: string; reason: string }[] }
interface Hist { id: number; itemId: string; change: string; oldPrice: number | null; newPrice: number | null; by: string; at: string }

const box = "rounded-[18px] border-[1.5px] border-[#D5D8DE] bg-white p-5";

export default function CatalogTools({ pack, hasTemplate }: { pack: string; hasTemplate: boolean }) {
  const [open, setOpen] = useState<"sheet" | "photo" | "history" | null>(null);
  return (
    <div className="flex flex-col gap-3">
      {hasTemplate && <TemplateOffer />}
      <div className="flex flex-wrap gap-2">
        <a href={`/api/admin/catalog/export?pack=${encodeURIComponent(pack)}`} className={`${look.secondary} inline-flex items-center`}>Download as a spreadsheet</a>
        {(["sheet", "photo", "history"] as const).map((k) => (
          <button key={k} type="button" aria-expanded={open === k} onClick={() => setOpen(open === k ? null : k)} className={open === k ? look.primary : look.secondary}>
            {{ sheet: "Bring a spreadsheet back", photo: "Read a menu photo", history: "History of changes" }[k]}
          </button>
        ))}
      </div>
      {open === "sheet" && <Sheet pack={pack} />}
      {open === "photo" && <Photo pack={pack} />}
      {open === "history" && <History pack={pack} />}
    </div>
  );
}

function PlanView({ plan }: { plan: Plan }) {
  return (
    <div className="flex flex-col gap-2 text-[15px]">
      {plan.problems.length > 0 && (
        <ul role="alert" className="list-disc rounded-lg bg-[#FBEAEA] p-3 pl-7 text-sm font-medium">
          {plan.problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
      <p className="font-semibold">
        {plan.added.length} to add, {plan.changed.length} to change, {plan.removed.length} to remove, {plan.unchanged} the same.
      </p>
      {plan.added.length > 0 && <p><Badge tone="blue">Add</Badge> {plan.added.map((i) => `${i.label} ${inr(i.price)}`).join(", ")}</p>}
      {plan.changed.length > 0 && (
        <p><Badge tone="plain">Change</Badge> {plan.changed.map((c) => (c.before.price !== c.after.price ? `${c.after.label} ${inr(c.before.price)} to ${inr(c.after.price)}` : `${c.after.label}`)).join(", ")}</p>
      )}
      {plan.removed.length > 0 && <p><Badge tone="dark">Remove</Badge> {plan.removed.map((i) => i.label).join(", ")}</p>}
    </div>
  );
}

function TemplateOffer() {
  const router = useRouter();
  const [plan, setPlan] = useState<Template | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [show, setShow] = useState(false);
  useEffect(() => {
    void api<{ plan: Template }>("/api/admin/template").then((r) => r.ok && setPlan(r.data.plan));
  }, []);
  if (!plan || (!plan.changes && plan.have >= plan.latest)) return <Notice note={note} />;
  if (!plan.changes) return null;
  async function accept() {
    setBusy(true);
    const r = await api("/api/admin/template", "POST", {});
    setBusy(false);
    setNote(r.ok ? { ok: true, text: "Your menu is up to date. What you had changed yourself was left as it was." } : { ok: false, text: r.message });
    if (r.ok) {
      setPlan(null);
      router.refresh();
    }
  }
  return (
    <section className={`${box} border-blue-600`} aria-label="A newer menu is available">
      <p className="text-[15px] font-semibold">A newer version of the standard menu is available.</p>
      <p className="text-sm text-[#5B6270]">{plan.add.length} new, {plan.update.length} updated{plan.kept.length ? `, ${plan.kept.length} left alone because you changed them` : ""}.</p>
      <div className="mt-2 flex gap-3">
        <button type="button" onClick={() => setShow(!show)} className={look.link}>{show ? "Hide the list" : "See what changes"}</button>
        <button type="button" disabled={busy} onClick={() => void accept()} className={look.primary}>{busy ? "Updating..." : "Update my menu"}</button>
      </div>
      {show && (
        <ul className="mt-3 list-disc pl-5 text-[15px]">
          {plan.add.map((i) => <li key={i.id}>New: {i.label} {inr(i.price)}</li>)}
          {plan.update.map((u) => <li key={u.before.id}>{u.after.label}: {u.before.price !== u.after.price ? `${inr(u.before.price)} to ${inr(u.after.price)}` : "details change"}</li>)}
          {plan.kept.map((k) => <li key={k.id} className="text-[#5B6270]">{k.id}: left as you have it ({k.reason === "deleted_by_shop" ? "you removed it" : "you changed it"})</li>)}
        </ul>
      )}
      <div className="mt-2"><Notice note={note} /></div>
    </section>
  );
}

function Sheet({ pack }: { pack: string }) {
  const router = useRouter();
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function preview(text: string, m = mode) {
    setBusy(true);
    setNote(null);
    const r = await api("/api/admin/catalog/import", "POST", { pack, csv: text, mode: m });
    setBusy(false);
    if (!r.ok) return setNote({ ok: false, text: r.message });
    setPlan(r.data.plan ?? { added: [], changed: [], removed: [], unchanged: 0, problems: r.data.problems });
    if (!r.data.plan) setNote({ ok: false, text: (r.data.problems as string[]).join("\n") });
  }
  async function confirm() {
    if (!csv) return;
    setBusy(true);
    const r = await api("/api/admin/catalog/import", "POST", { pack, csv, mode, confirm: true });
    setBusy(false);
    if (!r.ok) return setNote({ ok: false, text: r.message });
    setNote({ ok: true, text: "Saved. The next customer sees the new menu." });
    setPlan(null);
    setCsv(null);
    router.refresh();
  }
  async function pick(file: File | undefined) {
    if (!file) return;
    const text = await file.text();
    setCsv(text);
    setFileName(file.name);
    await preview(text);
  }
  const nothing = plan && plan.added.length + plan.changed.length + plan.removed.length === 0;
  return (
    <section className={box} aria-label="Bring a spreadsheet back">
      <p className="text-[15px]">Download the menu, change it in Excel or Google Sheets (keep the id column; a row with no id is a new item), save it as CSV, and choose it here. You see what would change before anything is saved.</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <label className={`${look.secondary} inline-flex cursor-pointer items-center`}>
          Choose a file
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
        </label>
        {fileName && <span className="text-[15px] text-[#5B6270]">{fileName}</span>}
        <label className="flex items-center gap-2 text-[15px] font-medium">
          <select aria-label="How to bring it in" value={mode} onChange={(e) => { const m = e.target.value as "merge" | "replace"; setMode(m); if (csv) void preview(csv, m); }} className={`${look.field} w-72`}>
            <option value="merge">Add and update. Keep what is not in the file.</option>
            <option value="replace">Make the menu exactly the file.</option>
          </select>
        </label>
      </div>
      <div className="mt-3 flex flex-col gap-3">
        <Notice note={note} />
        {plan && <PlanView plan={plan} />}
        {plan && !nothing && plan.problems.length === 0 && (
          <div><button type="button" disabled={busy} onClick={() => void confirm()} className={look.primary}>{busy ? "Saving..." : "Save these changes"}</button></div>
        )}
        {nothing && plan.problems.length === 0 && <p className="text-[15px] text-[#5B6270]">The file matches your menu. Nothing to change.</p>}
      </div>
    </section>
  );
}

/** A phone photo is often 5 MB or more; the menu is readable at 1600 pixels, which is a few hundred KB. */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
}

function Photo({ pack }: { pack: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [rows, setRows] = useState<Item[] | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function read(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setNote(null);
    setPlan(null);
    try {
      const image = await shrink(file);
      const r = await api("/api/admin/menu-photo", "POST", { pack, image });
      if (!r.ok) setNote({ ok: false, text: r.message });
      else {
        setRows(r.data.items);
        setSkipped(r.data.skipped ?? []);
        setPlan(r.data.plan);
      }
    } catch {
      setNote({ ok: false, text: "That file could not be opened as a photo." });
    }
    setBusy(false);
  }
  async function check(next: Item[]) {
    const r = await api("/api/admin/catalog/import", "POST", { pack, items: next, mode: "merge" });
    if (r.ok) setPlan(r.data.plan);
    else setNote({ ok: false, text: r.message });
  }
  const edit = (i: number, patch: Partial<Item>) => {
    const next = rows!.map((r, j) => (j === i ? { ...r, ...patch } : r));
    setRows(next);
    setPlan(null);
  };
  async function save() {
    setBusy(true);
    const r = await api("/api/admin/catalog/import", "POST", { pack, items: rows, mode: "merge", confirm: true });
    setBusy(false);
    if (!r.ok) return setNote({ ok: false, text: r.message });
    setNote({ ok: true, text: "Added to your menu. The next customer sees it." });
    setRows(null);
    setPlan(null);
    router.refresh();
  }

  return (
    <section className={box} aria-label="Read a menu photo">
      <p className="text-[15px]">Take a clear photo of the menu board or printed menu. It is read into a draft below: nothing reaches customers until you have corrected it and saved it.</p>
      <p className={look.hint}>The photo is sent to a language-model service to be read, and is not kept.</p>
      <div className="mt-3">
        <label className={`${look.secondary} inline-flex cursor-pointer items-center`}>
          {busy && !rows ? "Reading..." : "Choose a photo"}
          <input type="file" accept="image/png,image/jpeg,image/webp" capture="environment" className="sr-only" onChange={(e) => void read(e.target.files?.[0])} />
        </label>
      </div>
      <div className="mt-3 flex flex-col gap-3">
        <Notice note={note} />
        {rows && (
          <>
            <p className="text-[15px] font-semibold">Check every name and price against the menu. Fix or remove what is wrong.</p>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] border-collapse text-left text-[15px]">
                <thead><tr className="text-[#5B6270]">{["Name", "Price", "Category", ""].map((h) => <th key={h} scope="col" className="border-b border-[#E4E6EB] px-2 py-2 font-semibold">{h}</th>)}</tr></thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={r.id}>
                      <td className="border-b border-[#E4E6EB] px-2 py-1.5"><input aria-label={`Name of ${r.label}`} value={r.label} onChange={(e) => edit(i, { label: e.target.value })} className={`${look.field} w-full`} /></td>
                      <td className="border-b border-[#E4E6EB] px-2 py-1.5"><input aria-label={`Price of ${r.label}`} inputMode="numeric" value={r.price} onChange={(e) => edit(i, { price: Math.max(0, Math.round(Number(e.target.value.replace(/\D/g, "")))) })} className={`${look.field} w-28`} /></td>
                      <td className="border-b border-[#E4E6EB] px-2 py-1.5"><input aria-label={`Category of ${r.label}`} value={String(r.attrs.category ?? "")} onChange={(e) => edit(i, { attrs: { ...r.attrs, category: e.target.value.toLowerCase() } })} className={`${look.field} w-36`} /></td>
                      <td className="border-b border-[#E4E6EB] px-2 py-1.5 text-right"><button type="button" onClick={() => { setRows(rows.filter((_, j) => j !== i)); setPlan(null); }} className="font-semibold text-[#5B6270] underline">Remove</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {skipped.length > 0 && <p className="text-sm text-[#5B6270]">Not used: {skipped.join(" ")}</p>}
            {plan ? <PlanView plan={plan} /> : null}
            <div className="flex gap-3">
              <button type="button" disabled={busy || rows.length === 0} onClick={() => void check(rows)} className={look.secondary}>See what it would change</button>
              {plan && plan.problems.length === 0 && <button type="button" disabled={busy} onClick={() => void save()} className={look.primary}>{busy ? "Saving..." : "Add to my menu"}</button>}
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function History({ pack }: { pack: string }) {
  const router = useRouter();
  const [rows, setRows] = useState<Hist[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () => api<{ history: Hist[] }>(`/api/admin/catalog?pack=${encodeURIComponent(pack)}&history=1`).then((r) => (r.ok ? setRows(r.data.history) : setNote({ ok: false, text: r.message })));
  useEffect(() => void load(), [pack]); // eslint-disable-line react-hooks/exhaustive-deps
  async function undo(id: number) {
    setBusy(true);
    const r = await api("/api/admin/catalog", "POST", { pack, rollback: id });
    setBusy(false);
    setNote(r.ok ? { ok: true, text: "Put back." } : { ok: false, text: r.message });
    await load();
    router.refresh();
  }
  const words = (h: Hist) =>
    h.change === "added" ? `added at ${inr(h.newPrice ?? 0)}` : h.change === "deleted" ? "removed" : h.oldPrice !== h.newPrice ? `${inr(h.oldPrice ?? 0)} to ${inr(h.newPrice ?? 0)}` : "details changed";
  return (
    <section className={box} aria-label="History of changes">
      <Notice note={note} />
      {!rows && !note && <p className="text-[15px] text-[#5B6270]">Loading...</p>}
      {rows && rows.length === 0 && <p className="text-[15px] text-[#5B6270]">No changes yet.</p>}
      {rows && rows.length > 0 && (
        <ul className="mt-2 flex max-h-96 flex-col overflow-y-auto">
          {rows.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[#E4E6EB] py-2 text-[15px]">
              <span className="min-w-[130px] font-semibold">{h.itemId}</span>
              <span>{words(h)}</span>
              <span className="text-sm text-[#5B6270]">{when(new Date(h.at).getTime())} by {h.by}</span>
              <button type="button" disabled={busy} onClick={() => void undo(h.id)} className={`${look.link} ml-auto`}>Undo</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
