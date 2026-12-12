"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { BrandSchema, type Brand } from "@/core/brand";
import { DEEPGRAM_VOICES, GEMINI_VOICES, SARVAM_VOICES, PersonaSchema, type Face, type Persona, type VoiceChoice } from "@/core/persona";
import { api, look, onlyChanged } from "./client";
import { Choice, SaveBar, Section } from "./form";
import Notice from "./Notice";

const FACES: [Face, string, string][] = [
  ["character", "3D character", "Drawn in the browser. Needs nothing extra. The standard."],
  ["photoreal", "Photoreal video", "A real-looking face from the GPU renderer. Needs the renderer to be running, or the counter shows the 3D character."],
  ["drawn", "Simple drawn face", "The plainest face. For a very old screen."],
];

function VoiceSelect({ id, label, hint, list, value, onChange }: { id: string; label: string; hint: string; list: VoiceChoice[]; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label htmlFor={id} className={look.label}>{label}</label>
      <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)} className="w-64">
        <option value="">Standard voice</option>
        {list.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
      </NativeSelect>
      <p className={look.hint}>{hint}</p>
    </div>
  );
}

/**
 * Who the assistant is for one shop. The voices are a short list checked by ear; nothing here is typed as an id. The standard value is always "": clearing a
 * choice sends an empty value, because a stored one cannot be removed by leaving it out.
 */
export default function PersonaConsole({ shop, initial, face: initialFace, brand: initialBrand = {}, starts = [], warmthChosen = false, drafting = false }: { shop: { id: string; name: string }; initial: Persona; face: Face; brand?: Brand; starts?: { name: string; warmth: string }[]; warmthChosen?: boolean; drafting?: boolean }) {
  const router = useRouter();
  const [name, setName] = useState(initial.name ?? "");
  const [warmth, setWarmth] = useState<string>(initial.warmth ?? "");
  const [pace, setPace] = useState<string>(initial.pace ?? "");
  const [voice, setVoice] = useState({ sarvam: initial.voice?.sarvam ?? "", deepgram: initial.voice?.deepgram ?? "", gemini: initial.voice?.gemini ?? "" });
  const [face, setFace] = useState<Face>(initialFace);
  const [accent, setAccent] = useState(initialBrand.accent ?? "");
  const [logo, setLogo] = useState(initialBrand.logo ?? "");
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const persona = { name: name.trim(), warmth, pace, voice };
  const opened = { name: initial.name ?? "", warmth: initial.warmth ?? "", pace: initial.pace ?? "", voice: { sarvam: initial.voice?.sarvam ?? "", deepgram: initial.voice?.deepgram ?? "", gemini: initial.voice?.gemini ?? "" } };
  const check = PersonaSchema.safeParse(persona);
  const brand = { accent: accent.trim(), logo };
  const checkedBrand = BrandSchema.safeParse(brand);
  const brandChanged = brand.accent !== (initialBrand.accent ?? "") || brand.logo !== (initialBrand.logo ?? "");

  async function upload(file: File) {
    setUploading(true);
    setNote(null);
    try {
      const res = await fetch("/api/admin/catalog/picture", { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) return window.location.reload();
      if (!res.ok) return setNote({ ok: false, text: data.message ?? "Could not upload the picture." });
      setLogo(data.url);
    } catch {
      setNote({ ok: false, text: "Could not reach the server." });
    } finally {
      setUploading(false);
    }
  }

  async function save(e?: React.FormEvent, asked = false) {
    const draft = drafting || asked; // the form shows the draft, so a plain save must not send it live
    e?.preventDefault();
    if (!check.success || !checkedBrand.success) return;
    setBusy(true);
    setNote(null);
    const voiceChanged = onlyChanged(persona.voice, opened.voice);
    const changed = { ...onlyChanged(persona, opened), ...(Object.keys(voiceChanged).length ? { voice: voiceChanged } : {}) };
    const r = await api("/api/admin/persona", "PATCH", { ...(draft ? { draft } : {}), persona: changed, ...(face !== initialFace ? { face } : {}), ...(brandChanged ? { brand: checkedBrand.data } : {}) });
    setBusy(false);
    setNote(r.ok ? { ok: true, text: draft ? "Saved as a draft. Try it, then publish it." : "Saved. The next customer gets it." } : { ok: false, text: r.message });
    if (r.ok) router.refresh();
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-6">
      <Section title="Name and manner" note="Wording only. The assistant uses its name when asked who it is, and keeps to the manner while it talks.">
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="pe-name" className={look.label}>Name</label>
            <Input id="pe-name" value={name} maxLength={30} placeholder="AIVA" onChange={(e) => setName(e.target.value)} aria-invalid={!check.success} />
            <p className={look.hint}>Leave empty for the standard. Letters and spaces.</p>
            {!check.success && <p role="alert" className="mt-1 text-sm text-destructive">{check.error.issues[0]?.message}</p>}
          </div>
          <div>
            <p className={look.label}>Manner</p>
            <Choice label="Manner" options={[["", "Standard"], ["friendly", "Friendly"], ["formal", "Formal"]]} value={warmth} onChange={setWarmth} />
            {starts.length > 0 && (
              <p className={look.hint}>
                {warmthChosen ? "Chosen for this shop, for every counter. With nothing chosen: " : "Not chosen for this shop, so each type of counter uses its own: "}
                {starts.map((s) => `${s.name} ${s.warmth || "standard"}`).join(", ")}.
              </p>
            )}
          </div>
        </div>
      </Section>

      <Section title="Voice" note="Picked from voices the platform checked. The standard voice is a woman's, picked for each language, unless the server is set otherwise. A choice replaces the standard voice for every customer of this shop, in the languages that provider speaks.">
        <div className="grid gap-4 md:grid-cols-2">
          <VoiceSelect id="pe-sarvam" label="Indian languages and English (Sarvam)" hint="Used for English, Hindi and Tamil when Sarvam is the voice. One voice for all of them." list={SARVAM_VOICES} value={voice.sarvam} onChange={(v) => setVoice({ ...voice, sarvam: v })} />
          <VoiceSelect id="pe-deepgram" label="English (Deepgram)" hint="Used for English when Deepgram speaks." list={DEEPGRAM_VOICES} value={voice.deepgram} onChange={(v) => setVoice({ ...voice, deepgram: v })} />
          <VoiceSelect id="pe-gemini" label="Hindi and Tamil backup (Gemini)" hint="Used only when the first choice fails." list={GEMINI_VOICES} value={voice.gemini} onChange={(v) => setVoice({ ...voice, gemini: v })} />
          <div>
            <p className={look.label}>Speaking pace</p>
            <Choice label="Speaking pace" options={[["", "Standard"], ["slow", "Slower"], ["normal", "Normal"], ["brisk", "Brisker"]]} value={pace} onChange={setPace} />
            <p className={look.hint}>Applies to Sarvam voices.</p>
          </div>
        </div>
      </Section>

      <Section title="Face" note="Which face the counter shows. It uses the same switches as the platform's Modules.">
        <Choice label="Face" options={FACES.map(([v, text]) => [v, text])} value={face} onChange={(v) => setFace(v as Face)} />
        <p className={look.hint}>{FACES.find(([v]) => v === face)?.[2]}</p>
      </Section>

      <Section title="Colour and logo" note="Shown on this shop's counters. Save puts them on for the next customer.">
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="pe-accent" className={look.label}>Accent colour</label>
            <div className="flex items-center gap-2">
              <input type="color" aria-label="Pick the accent colour" value={/^#[0-9a-fA-F]{6}$/.test(accent) ? accent : "#2563eb"} onChange={(e) => setAccent(e.target.value)} className="h-9 w-12 cursor-pointer rounded-md border bg-transparent p-1" />
              <Input id="pe-accent" className="w-32" value={accent} placeholder="Standard" maxLength={7} onChange={(e) => setAccent(e.target.value)} aria-invalid={!checkedBrand.success} />
              {accent && <Button type="button" variant="link" className="h-auto p-0" onClick={() => setAccent("")}>Use standard</Button>}
            </div>
            <p className={`${look.hint} ${checkedBrand.success ? "" : "text-destructive"}`}>{checkedBrand.success ? "The buttons and highlights. Empty keeps the standard blue." : checkedBrand.error.issues[0]?.message}</p>
          </div>
          <div>
            <label htmlFor="pe-logo" className={look.label}>Logo</label>
            <div className="flex flex-wrap items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- the shop's own upload, served by this app */}
              {logo && <img src={logo} alt="The shop's logo" className="h-12 w-12 rounded-lg border bg-white object-contain" />}
              <input id="pe-logo" type="file" accept="image/png,image/jpeg,image/webp" disabled={uploading} onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} className="text-sm" />
              {logo && <Button type="button" variant="link" className="h-auto p-0" onClick={() => setLogo("")}>Remove</Button>}
            </div>
            <p className={look.hint}>{uploading ? "Uploading..." : "A square PNG, JPEG or WebP under 1 MB. It takes the place of the AIVA mark in the corner."}</p>
          </div>
        </div>
      </Section>

      <SaveBar>
        <Button type="submit" disabled={busy || uploading || !check.success || !checkedBrand.success}>{busy ? "Saving..." : drafting ? "Save to the draft" : "Save"}</Button>
        {!drafting && <Button type="button" variant="outline" disabled={busy || uploading || !check.success || !checkedBrand.success} onClick={() => void save(undefined, true)}>Save as draft</Button>}
        <div className="min-w-0 flex-1 empty:hidden"><Notice note={note} /></div>
      </SaveBar>
    </form>
  );
}
