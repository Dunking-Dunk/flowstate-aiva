"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, look } from "./client";
import Notice from "./Notice";
import type { Integrations } from "@/core/integrations";

/** One counter's choices: the preset, its three switches, the assistant's words, and (metro) the station it stands in. Only what was changed is saved. */
type Switches = { severalProducts: boolean; upsell: boolean; pictures: boolean };
type PresetView = { id: string; name: string; summary: string; manner: string; selling: Switches };
export type CounterSettings = Switches & { preset: string; manner: string; station: string; payment: "online" | "counter" | "none" };

const STANDARD = "standard";
const ONLINE: Record<Integrations["online"], string> = { demo: "On the screen (demo, no money)", stripe_test: "By phone with Stripe (test, no money)", stripe_live: "By phone with Stripe (real money)" };
const SWITCHES: { key: keyof Switches; label: string; hint: string }[] = [
  { key: "severalProducts", label: "Several products in one order", hint: "“Add a mixer too”, “make that two”. Off: choosing a product replaces the last one." },
  { key: "upsell", label: "Offer an add-on", hint: "After a choice, once. Off: never offered, still added if the customer asks." },
  { key: "pictures", label: "Pictures and product details", hint: "Product pictures, selling points and descriptions on the screen." },
];

export default function CounterForm({ id, pack, presets, canHoldSeveral, standardManner, saved, stations, services }: { id: string; pack: string; presets: PresetView[]; canHoldSeveral: boolean; standardManner: string; saved: CounterSettings; stations: { id: string; name: string }[]; services: Integrations }) {
  const router = useRouter();
  const [form, setForm] = useState<CounterSettings>(saved);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const preset = presets.find((p) => p.id === form.preset);
  const changed = (Object.keys(saved) as (keyof CounterSettings)[]).filter((k) => saved[k] !== form[k]);

  /** Choosing a preset sets its three switches; each can still be changed afterwards. */
  const pickPreset = (next: string) => {
    const s = presets.find((p) => p.id === next)?.selling ?? { severalProducts: true, upsell: true, pictures: true };
    setForm({ ...form, preset: next, severalProducts: canHoldSeveral && s.severalProducts, upsell: s.upsell, pictures: s.pictures });
  };

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (changed.length === 0) return setNote({ ok: true, text: "Nothing was changed." });
    setBusy(true);
    setNote(null);
    const settings: Record<string, unknown> = {};
    if (changed.some((k) => k === "preset" || k === "severalProducts" || k === "upsell" || k === "pictures")) {
      settings.preset = form.preset;
      settings.selling = { ...(canHoldSeveral ? { severalProducts: form.severalProducts } : {}), upsell: form.upsell, pictures: form.pictures };
    }
    if (changed.includes("manner")) settings.roles = { [pack]: { prompt: form.manner.trim() } };
    if (changed.includes("station")) settings.kioskStation = form.station;
    if (changed.includes("payment")) settings.payment = form.payment;
    const r = await api(`/api/admin/kiosks/${encodeURIComponent(id)}`, "PATCH", { settings });
    setBusy(false);
    setNote(r.ok ? { ok: true, text: "Saved. The next customer at this counter gets it." } : { ok: false, text: r.message });
    if (r.ok) router.refresh();
  }

  async function preview() {
    setNote(null);
    const tab = window.open("", "_blank"); // opened on the click itself, so it is not blocked as a pop-up
    const r = await api(`/api/admin/kiosks/${encodeURIComponent(id)}/preview`, "POST", {});
    if (!r.ok) {
      tab?.close();
      return setNote({ ok: false, text: r.message });
    }
    if (tab) tab.location.href = "/";
    else window.location.href = "/";
  }

  const card = "rounded-[18px] border-[1.5px] border-[#D5D8DE] bg-white p-5";
  const legend = "px-1 text-[13px] font-semibold uppercase tracking-wider text-[#5B6270]";
  return (
    <form onSubmit={save} className="flex flex-col gap-5">
      <fieldset className={card}>
        <legend className={legend}>How it sells</legend>
        <label htmlFor="c-preset" className={look.label}>Preset</label>
        <select id="c-preset" value={form.preset} onChange={(e) => pickPreset(e.target.value)} className={`${look.field} w-full max-w-[420px]`}>
          <option value={STANDARD}>Standard for this kind of counter</option>
          {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <p className={look.hint}>{preset ? preset.summary : "Behaves the way this kind of counter ships."}</p>
        {SWITCHES.filter((s) => s.key !== "severalProducts" || canHoldSeveral).map((s) => (
          <label key={s.key} className="mt-3 flex items-start gap-2 text-[15px] font-medium">
            <input type="checkbox" checked={form[s.key]} onChange={(e) => setForm({ ...form, [s.key]: e.target.checked })} className="mt-0.5 h-5 w-5" />
            <span>{s.label}<span className={`block ${look.hint}`}>{s.hint}</span></span>
          </label>
        ))}
        <div className="mt-4">
          <label htmlFor="c-manner" className={look.label}>How the assistant talks here (optional)</label>
          <textarea id="c-manner" rows={3} maxLength={800} value={form.manner} onChange={(e) => setForm({ ...form, manner: e.target.value })} placeholder={preset?.manner ?? standardManner} className="w-full rounded-xl border-[1.5px] border-[#D5D8DE] p-3 text-[15px]" />
          <p className={look.hint}>Leave empty to use the preset&apos;s manner (shown faintly). It shapes how it talks, never prices or offers. Mostly felt in open conversation with the live voice.</p>
        </div>
      </fieldset>

      {stations.length > 0 && (
        <fieldset className={card}>
          <legend className={legend}>Where it stands</legend>
          <label htmlFor="c-station" className={look.label}>Station</label>
          <select id="c-station" value={form.station} onChange={(e) => setForm({ ...form, station: e.target.value })} className={`${look.field} w-full max-w-[420px]`}>
            {stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <p className={look.hint}>Fares and routes are worked out from here.</p>
        </fieldset>
      )}

      <fieldset className={card}>
        <legend className={legend}>Money and receipts</legend>
        <label htmlFor="c-payment" className={look.label}>How customers pay here</label>
        <select id="c-payment" value={form.payment} onChange={(e) => setForm({ ...form, payment: e.target.value as CounterSettings["payment"] })} className={`${look.field} w-full max-w-[420px]`}>
          <option value="online">{ONLINE[services.online]}</option>
          <option value="counter">At the counter, to staff</option>
        </select>
        <p className={look.hint}>{form.payment === "counter" ? "The screen shows an order number. Mark it paid on the Orders page." : services.online === "demo" ? "No money moves. Set STRIPE_SECRET_KEY on the server for real payments." : "The customer pays on their phone; the order is paid only when Stripe says so."}</p>
        <ul className={`mt-3 flex flex-col gap-1 ${look.hint}`}>
          <li>WhatsApp receipts: {services.whatsapp ? "sent for real" : "pretend (no WhatsApp keys on the server)"}</li>
          <li>Email receipts: {services.email ? "offered" : "not offered (no email keys on the server)"}</li>
          <li>Receipt on the customer's phone: {services.publicAddress ? "offered" : "not offered (PUBLIC_URL is not set)"}</li>
        </ul>
      </fieldset>

      <Notice note={note} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className={look.primary}>{busy ? "Saving..." : "Save"}</button>
        <button type="button" onClick={() => void preview()} className={look.secondary}>Preview this counter</button>
        {changed.length > 0 && <span className={look.hint}>Not saved yet: the preview shows what is saved.</span>}
      </div>
    </form>
  );
}
