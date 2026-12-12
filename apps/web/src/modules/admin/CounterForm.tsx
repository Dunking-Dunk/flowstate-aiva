"use client";

import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { api, look } from "./client";
import Notice from "./Notice";
import { SaveBar, Section, SwitchRow } from "./form";
import { TriangleAlert } from "lucide-react";
import type { Integrations } from "@/core/integrations";
import { DEEPGRAM_VOICES, GEMINI_VOICES, SARVAM_VOICES } from "@/core/persona";

/**
 * One counter's choices, from the preset down to a note about where it stands. Saving makes a draft; the preview shows the draft; publishing makes it live
 * for the next customer. Each choice says where its value comes from, and one set here can be handed back.
 * The keys of `Values` are the settings' own paths, so what changed is what gets saved.
 */
export type Values = Record<string, string | number | boolean>;
export type Source = "here" | "shop" | "preset" | "standard";
export interface PresetView {
  id: string;
  name: string;
  summary: string;
  manner: string;
  /** What choosing it sets, by the same paths. */
  sets: Values;
}

const STANDARD = "standard";
const SOURCES: Record<Source, string> = { here: "Set here", shop: "From shop", preset: "From preset", standard: "Standard" };
const ONLINE: Record<Integrations["online"], string> = { demo: "On the screen (demo, no money)", stripe_test: "By phone with Stripe (test, no money)", stripe_live: "By phone with Stripe (real money)" };

function nest(values: Values, pack: string): Record<string, unknown> {
  const out: Record<string, any> = {};
  for (const [path, value] of Object.entries(values)) {
    if (path === "roles") {
      out.roles = { [pack]: { prompt: String(value).trim() } };
      continue;
    }
    const keys = path.split(".");
    let at = out;
    for (const key of keys.slice(0, -1)) at = at[key] ??= {};
    at[keys.at(-1)!] = typeof value === "string" ? value.trim() : value;
  }
  return out;
}

export default function CounterForm({
  id, pack, presets, others, canHoldSeveral, standardManner, standard, saved, sources, stations, services, draft, technical = false,
}: {
  /** Our team: also the sale (preset, stages, selling) and the manner and notes. A shop manager never sees those. */
  technical?: boolean;
  id: string;
  pack: string;
  presets: PresetView[];
  /** The other catalogue types this counter could also offer. */
  others: { id: string; name: string }[];
  canHoldSeveral: boolean;
  standardManner: string;
  /** What the catalogue type does with no preset. */
  standard: Values;
  saved: Values;
  sources: Record<string, Source>;
  stations: { id: string; name: string }[];
  services: Integrations;
  draft: boolean;
}) {
  const router = useRouter();
  const url = `/api/admin/kiosks/${encodeURIComponent(id)}`;
  const [form, setForm] = useState<Values>(saved);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const preset = presets.find((p) => p.id === form.preset);
  const changed = Object.keys(saved).filter((k) => saved[k] !== form[k]);
  const set = (key: string, value: string | number | boolean) => setForm((f) => ({ ...f, [key]: value }));

  /** Choosing a preset shows what it sets; anything can still be changed afterwards. */
  const pickPreset = (next: string) => {
    const sets = presets.find((p) => p.id === next)?.sets ?? {};
    setForm((f) => ({ ...f, ...standard, ...sets, preset: next }));
  };

  async function send(body: unknown, done: string) {
    setBusy(true);
    setNote(null);
    const r = await api(url, "PATCH", body);
    setBusy(false);
    setNote(r.ok ? { ok: true, text: done } : { ok: false, text: r.message });
    if (r.ok) router.refresh();
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (changed.length === 0) return setNote({ ok: true, text: "Nothing was changed." });
    let keys = changed;
    let reset: string[] = [];
    if (changed.includes("preset")) {
      // A new preset brings its own values: only what was then changed from them is kept as set here.
      const sets = { ...standard, ...(presets.find((p) => p.id === form.preset)?.sets ?? {}) };
      const own = Object.keys(sets).filter((k) => k !== "payment" || sets.payment !== standard.payment);
      keys = [...new Set([...changed.filter((k) => !own.includes(k)), ...own.filter((k) => form[k] !== sets[k])])];
      reset = own.filter((k) => !keys.includes(k));
    }
    // "As the shop" for a voice means having none of its own here: an empty value kept on the counter would hide the shop's choice.
    const handBack = keys.filter((k) => k.startsWith("persona.voice.") && form[k] === "");
    keys = keys.filter((k) => !handBack.includes(k));
    reset = [...reset, ...handBack];
    await send({ draft: nest(Object.fromEntries(keys.map((k) => [k, form[k]])), pack), reset }, "Saved as a draft. Preview it, then publish.");
  }

  async function preview() {
    setNote(null);
    const tab = window.open("", "_blank"); // opened on the click itself, so it is not blocked as a pop-up
    const r = await api(`${url}/preview`, "POST", {});
    if (!r.ok) {
      tab?.close();
      return setNote({ ok: false, text: r.message });
    }
    if (tab) tab.location.href = "/";
    else window.location.href = "/";
  }

  const from = (key: string) => {
    const source = sources[key] ?? "standard";
    return (
      <span className="ml-2 inline-flex items-center gap-2 align-middle text-xs font-normal">
        <span className={`rounded-full px-2 py-0.5 ${source === "here" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{SOURCES[source]}</span>
        {source === "here" && (
          <Button type="button" disabled={busy} onClick={() => void send({ reset: [key] }, "Handed back, as a draft.")} variant="link" className="h-auto p-0">Reset</Button>
        )}
      </span>
    );
  };
  const check = (key: string, label: string, hint?: string) => (
    <SwitchRow id={key} label={label} hint={hint} extra={from(key)} checked={!!form[key]} onChange={(on) => set(key, on)} />
  );
  const pick = (key: string, label: string, options: [string | number, string][], hint?: ReactNode) => (
    <div className="mt-4">
      <span className={look.label}><label htmlFor={key}>{label}</label>{from(key)}</span>
      <NativeSelect id={key} value={String(form[key])} onChange={(e) => set(key, typeof saved[key] === "number" ? Number(e.target.value) : e.target.value)} className="w-full max-w-[420px]">
        {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </NativeSelect>
      {hint && <p className={look.hint}>{hint}</p>}
    </div>
  );
  const words = (key: string, label: string, max: number, placeholder: string, hint?: string) => (
    <div className="mt-4">
      <span className={look.label}><label htmlFor={key}>{label}</label>{from(key)}</span>
      <Textarea id={key} rows={2} maxLength={max} value={String(form[key])} onChange={(e) => set(key, e.target.value)} placeholder={placeholder} className="w-full" />
      {hint && <p className={look.hint}>{hint}</p>}
    </div>
  );

  return (
    <form onSubmit={save} className="flex flex-col gap-5">
      {draft && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/60 bg-warning p-4 text-warning-foreground">
          <span className="flex items-center gap-2 text-[15px] font-semibold"><TriangleAlert aria-hidden="true" className="h-5 w-5 shrink-0" />There is a draft. Customers still get the published version.</span>
          <span className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy} onClick={() => void preview()} variant="outline">Preview draft</Button>
            <Button type="button" disabled={busy || changed.length > 0} onClick={() => void send({ publish: true }, "Published. The next customer at this counter gets it.")} >Publish</Button>
            <Button type="button" disabled={busy} onClick={() => void send({ discard: true }, "Draft discarded.")} variant="link" className="h-auto p-0">Discard</Button>
          </span>
        </div>
      )}

      {technical && <Section title="The sale">
        <span className={look.label}><label htmlFor="preset">Preset</label>{from("preset")}</span>
        <NativeSelect id="preset" value={String(form.preset)} onChange={(e) => pickPreset(e.target.value)} className="w-full max-w-[420px]">
          <option value={STANDARD}>Standard for this kind of counter</option>
          {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </NativeSelect>
        <p className={look.hint}>{preset ? preset.summary : "Behaves the way this kind of counter ships."}</p>
        {canHoldSeveral && pick("stages.needs", "Finding out what they need", [["ask", "Ask first, then show"], ["skip", "Show products straight away"]])}
        {pick("stages.cards", "Products shown at once", [[1, "1"], [2, "2"], [3, "3"], [4, "4"]])}
        {check("stages.compare", "Let customers compare products")}
        {canHoldSeveral && check("selling.severalProducts", "Several products in one order", "“Add a mixer too”, “make that two”. Off: choosing a product replaces the last one.")}
        {check("selling.upsell", "Offer an add-on", "Off: never offered, still added if the customer asks.")}
        {pick("stages.offers", "Most offers in one visit", [[0, "As this kind of counter does"], [1, "1"], [2, "2"], [3, "3"]])}
        {check("selling.pictures", "Pictures and product details")}
        <p className={`mt-4 ${look.hint}`}>The customer is always asked to confirm the order. That cannot be switched off.</p>
      </Section>}

      <Section title={technical ? "How it talks" : "About this counter"}>
        {technical && words("roles", "The assistant's manner", 800, preset?.manner ?? standardManner, "Leave empty for the preset's manner (shown faintly). It shapes how it talks, never prices or offers.")}
        {technical && words("notes.finding", "While finding what they need", 200, "e.g. Ask one question at a time.")}
        {technical && words("notes.offering", "When offering an add-on", 200, "e.g. Mention the warranty only for fridges.")}
        {words("note", "About this counter", 200, "e.g. This counter faces the TV wall.")}
      </Section>

      {technical && (
        <Section title="Voice at this counter">
          {pick("persona.voice.sarvam", "Indian languages and English (Sarvam)", [["", "As the shop"], ...SARVAM_VOICES.map((v): [string, string] => [v.id, v.label])])}
          {pick("persona.voice.deepgram", "English (Deepgram)", [["", "As the shop"], ...DEEPGRAM_VOICES.map((v): [string, string] => [v.id, v.label])])}
          {pick("persona.voice.gemini", "Hindi and Tamil backup (Gemini)", [["", "As the shop"], ...GEMINI_VOICES.map((v): [string, string] => [v.id, v.label])])}
        </Section>
      )}

      {stations.length > 0 && (
        <Section title="Where it stands">
          {pick("kioskStation", "Station", stations.map((s) => [s.id, s.name]), "Fares and routes are worked out from here.")}
        </Section>
      )}

      <Section title="A second service">
        {pick(
          "alsoSells",
          "Also offer at this counter",
          [["none", "Nothing else"], ...others.map((o): [string, string] => [o.id, o.name])],
          "The welcome screen then asks which one the customer wants. The live voice keeps this counter's own manner.",
        )}
      </Section>

      <Section title="Money and receipts">
        {pick(
          "payment",
          "How customers pay here",
          [["online", ONLINE[services.online]], ["counter", "At the counter, to staff"], ["none", "Nothing to pay (the order is only recorded)"]],
          form.payment === "counter" ? "The screen shows an order number. Mark it paid on the Orders page." : form.payment === "none" ? "For a pantry or a free counter." : services.online === "demo" ? "No money moves. Set STRIPE_SECRET_KEY on the server for real payments." : "The customer pays on their phone; the order is paid only when Stripe says so.",
        )}
        {check("stages.receipt.qr", "Receipt on the customer's phone", services.publicAddress ? "A code on the screen opens it." : "Needs PUBLIC_URL on the server; not offered until then.")}
        {check("stages.receipt.whatsapp", "Receipt by WhatsApp", services.whatsapp ? "Sent for real." : "Pretend: no WhatsApp keys on the server.")}
        {check("stages.receipt.email", "Receipt by email", services.email ? "Offered." : "No email keys on the server; not offered until then.")}
        {check("stages.receipt.sms", "Receipt by SMS", services.sms ? (services.whatsapp ? "Used when WhatsApp is switched off here." : "Sent for real.") : "No SMS keys on the server; not offered until then.")}
        {check("stages.receipt.print", "Print the receipt by itself", "Opens the print window when the receipt appears. With a receipt printer set as the browser's printer, and the browser started with kiosk printing, it prints without asking.")}
      </Section>

      <Notice note={note} />
      <SaveBar>
        <Button type="submit" disabled={busy}>{busy ? "Saving..." : "Save draft"}</Button>
        <Button type="button" onClick={() => void preview()} variant="outline">Preview this counter</Button>
        {changed.length > 0 && <span className="text-sm text-muted-foreground">{changed.length} {changed.length === 1 ? "change" : "changes"} not saved: the preview shows what is saved.</span>}
      </SaveBar>
    </form>
  );
}
