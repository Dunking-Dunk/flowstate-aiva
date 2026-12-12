"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { DEEPGRAM_VOICES, GEMINI_VOICES, SARVAM_VOICES, PersonaSchema, type Face, type Persona, type VoiceChoice } from "@/core/persona";
import { api, look } from "./client";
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
export default function PersonaConsole({ shop, initial, face: initialFace }: { shop: { id: string; name: string }; initial: Persona; face: Face }) {
  const router = useRouter();
  const [name, setName] = useState(initial.name ?? "");
  const [warmth, setWarmth] = useState<string>(initial.warmth ?? "");
  const [pace, setPace] = useState<string>(initial.pace ?? "");
  const [voice, setVoice] = useState({ sarvam: initial.voice?.sarvam ?? "", deepgram: initial.voice?.deepgram ?? "", gemini: initial.voice?.gemini ?? "" });
  const [face, setFace] = useState<Face>(initialFace);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const persona = { name: name.trim(), warmth, pace, voice };
  const check = PersonaSchema.safeParse(persona);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!check.success) return;
    setBusy(true);
    setNote(null);
    const r = await api("/api/admin/persona", "PATCH", { persona: check.data, ...(face !== initialFace ? { face } : {}) });
    setBusy(false);
    setNote(r.ok ? { ok: true, text: "Saved. The next customer gets it." } : { ok: false, text: r.message });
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
          </div>
        </div>
      </Section>

      <Section title="Voice" note="Picked from voices the platform checked. A choice replaces the standard voice for every customer of this shop, in the languages that provider speaks.">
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

      <SaveBar>
        <Button type="submit" disabled={busy || !check.success}>{busy ? "Saving..." : "Save"}</Button>
        <div className="min-w-0 flex-1 empty:hidden"><Notice note={note} /></div>
      </SaveBar>
    </form>
  );
}
