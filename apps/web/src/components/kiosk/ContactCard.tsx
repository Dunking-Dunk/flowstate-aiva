"use client";

import { Delete } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { Capture } from "@/core/dataPolicy";
import { cn } from "@/lib/utils";
import type { Strings } from "./i18n";

const LETTERS = ["qwertyuiop", "asdfghjkl", "zxcvbnm.'-"];
const DIGITS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"];

/**
 * The screen step that asks for a name and number once there is an order. The customer types them here; they are never spoken to, or heard by, the model.
 * Its own on-screen keys, so no keyboard of the device opens. The reason is shown before anything is typed.
 */
export default function ContactCard({ t, ask, note, onSave, onSkip, onActivity }: {
  t: Strings;
  ask: Capture;
  note: string;
  onSave: (contact: { name: string; phone: string }) => Promise<boolean>;
  onSkip: () => void;
  /** Every key press: someone is here. */
  onActivity: () => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [field, setField] = useState<"name" | "phone">(ask.name !== "off" ? "name" : "phone");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const goodPhone = /^[6-9]\d{9}$/.test(phone);
  const good = (name.trim() || goodPhone) && (ask.name !== "required" || name.trim()) && (ask.phone !== "required" || goodPhone) && (!phone || goodPhone);
  const skippable = ask.name !== "required" && ask.phone !== "required";
  const typed = (change: () => void) => () => {
    onActivity();
    setFailed(false);
    change();
  };
  const addLetter = (c: string) => typed(() => setName((v) => (v.length < 60 && (v || /\p{L}/u.test(c)) ? v + (v === "" || v.endsWith(" ") ? c.toUpperCase() : c) : v)));
  const key = "h-12 min-w-0 flex-1 rounded-lg px-0 text-xl font-semibold portrait:h-16 portrait:text-3xl";
  const box = (which: "name" | "phone", label: string, value: string) => (
    <label className="flex flex-col gap-1.5">
      <span className="text-[15px] font-semibold portrait:text-xl">{label}</span>
      <input readOnly value={value} aria-label={label} onFocus={() => setField(which)} onClick={() => setField(which)}
        className={cn("h-14 rounded-xl border-2 bg-card px-4 text-2xl font-semibold portrait:h-20 portrait:text-4xl", field === which ? "border-primary" : "border-border")} />
    </label>
  );
  return (
    <div role="dialog" aria-modal="true" aria-label={t.contactTitle} className="absolute inset-0 z-40 flex items-center justify-center bg-slate-900/45 p-6">
      <div className="flex max-h-full w-full max-w-[640px] flex-col overflow-y-auto gap-3 rounded-3xl bg-card p-6 shadow-2xl portrait:gap-4 portrait:p-8">
        <h2 className="m-0 text-2xl font-bold portrait:text-4xl">{t.contactTitle}</h2>
        <p className="m-0 text-base text-muted-foreground portrait:text-xl">{note || t.contactNote}</p>
        {ask.name !== "off" && box("name", t.contactName, name)}
        {ask.phone !== "off" && box("phone", t.contactPhone, phone)}
        {field === "name" ? (
          <>
            {LETTERS.map((row) => (
              <div key={row} className="flex gap-1">
                {[...row].map((c) => <Button key={c} variant="outline" onClick={addLetter(c)} className={key}>{c}</Button>)}
              </div>
            ))}
            <div className="flex gap-1">
              <Button variant="outline" onClick={addLetter(" ")} aria-label={t.contactSpace} className={cn(key, "flex-[5]")}>{t.contactSpace}</Button>
              <Button variant="outline" onClick={typed(() => setName((v) => v.slice(0, -1)))} aria-label={t.deleteDigit} className={cn(key, "flex-[2]")}><Delete aria-hidden="true" /></Button>
            </div>
          </>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {DIGITS.map((d) => <Button key={d} variant="outline" onClick={typed(() => setPhone((v) => (v + d).slice(0, 10)))} className={key}>{d}</Button>)}
            <Button variant="ghost" onClick={typed(() => setPhone(""))} className={cn(key, "text-base portrait:text-xl")}>{t.clear}</Button>
            <Button variant="outline" onClick={typed(() => setPhone((v) => (v + "0").slice(0, 10)))} className={key}>0</Button>
            <Button variant="ghost" onClick={typed(() => setPhone((v) => v.slice(0, -1)))} aria-label={t.deleteDigit} className={key}><Delete aria-hidden="true" /></Button>
          </div>
        )}
        {failed && <p role="alert" className="m-0 text-base font-semibold text-destructive">{t.contactFailed}</p>}
        <div className="flex gap-2">
          <Button size="touch" disabled={!good || busy} className="h-14 flex-[2] text-lg portrait:h-20"
            onClick={async () => {
              onActivity();
              setBusy(true);
              const ok = await onSave({ name: name.trim(), phone });
              setBusy(false);
              setFailed(!ok);
            }}>
            {t.contactSave}
          </Button>
          {(skippable || failed) && <Button size="touch" variant="outline" onClick={onSkip} className="h-14 flex-1 text-lg portrait:h-20">{t.skip}</Button>}
        </div>
      </div>
    </div>
  );
}
