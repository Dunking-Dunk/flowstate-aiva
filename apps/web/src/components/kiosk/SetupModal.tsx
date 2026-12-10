"use client";

import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";

/**
 * The setup note shown every time the kiosk page is opened, for whoever is setting up or reviewing it: which tier is running, which
 * keys are missing and what that costs, what each tier is, the recommended settings and the way into the admin. Customers who come
 * after it is closed never see it (a new customer does not reload the page). Names of keys only, never a value; the admin password
 * appears only when the server was told to show it (SHOW_ADMIN_PIN).
 */
export interface SetupInfo {
  tier: 0 | 1;
  setup: { summary: string; keys: { id: string; name: string; state: "set" | "missing" | "optional" | "not_needed"; note: string }[] };
}
export interface SetupConfig {
  activePack: string;
  settings?: { hearing: string; voice: string; gemini: boolean };
  admin?: { protected: boolean; pin?: string };
}

const PACKS: Record<string, string> = { "chennai-metro": "Chennai Metro guide", "tv-retail": "TV showroom", ticketing: "Demo metro counter", cafe: "Cafe counter", "cinema-snacks": "Cinema snack counter", "home-appliances": "Home appliances showroom", "cinema-tickets": "Cinema box office", billing: "Billing counter" };
const SPEECH: Record<string, string> = { sarvam: "Sarvam", deepgram: "Deepgram", auto: "Mixed (Deepgram and Sarvam)" };
const STATE = {
  set: { text: "Set", tone: "bg-emerald-100 text-emerald-800" },
  missing: { text: "Key missing", tone: "bg-amber-100 text-amber-900" },
  optional: { text: "Not set", tone: "bg-slate-100 text-slate-700" },
  not_needed: { text: "Not needed", tone: "bg-slate-100 text-slate-500" },
} as const;

const code = "rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[13px]";
const heading = "m-0 text-sm font-bold uppercase tracking-wider text-slate-500";

export function SetupModal({ info, config, onClose, container }: { info: SetupInfo; config: SetupConfig; onClose: () => void; container?: HTMLElement | null }) {
  const done = useRef<HTMLButtonElement>(null);
  const s = config.settings;
  const admin = config.admin;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        container={container}
        onOpenAutoFocus={(e) => {
          e.preventDefault(); // to the way on, not the first link
          done.current?.focus();
        }}
        className="kiosk flex max-h-[92vh] w-full max-w-[720px] flex-col gap-0 overflow-hidden rounded-3xl p-0 print:hidden sm:rounded-3xl"
      >
        <div className="border-b border-border px-6 py-4">
          <DialogTitle className="m-0 text-2xl font-extrabold">Setup check</DialogTitle>
          <DialogDescription className={`m-0 mt-1 text-[15px] font-semibold ${info.tier === 1 ? "text-emerald-700" : "text-amber-800"}`}>{info.setup.summary}</DialogDescription>
        </div>

        <div className="flex min-h-0 flex-col gap-5 overflow-y-auto px-6 py-4 text-[15px] leading-snug">
          <section className="flex flex-col gap-2">
            <h3 className={heading}>Keys</h3>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {info.setup.keys.map((k) => (
                <li key={k.id} className="flex items-start gap-3">
                  <span className="w-[84px] shrink-0 font-semibold">{k.name}</span>
                  <span className={`w-[96px] shrink-0 rounded-full px-2 py-0.5 text-center text-xs font-semibold ${STATE[k.state].tone}`}>{STATE[k.state].text}</span>
                  <span className="text-slate-600">{k.note}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="flex flex-col gap-1">
            <h3 className={heading}>Tier 0: no keys</h3>
            <p className="m-0">
              Starts with <span className={code}>docker compose up</span>. The browser listens and speaks, and the store&apos;s rules understand. You can speak,
              type or tap, and buy a ticket through to the demo payment. The conversation is not free-flowing.
            </p>
          </section>

          <section className="flex flex-col gap-1">
            <h3 className={heading}>Tier 1: live voice</h3>
            <p className="m-0">
              LiveKit carries the conversation to a voice agent, Sarvam hears and speaks, and Gemini talks naturally and drives the screen. Prices and payment
              still come from the store.
            </p>
            <p className="m-0">
              Keys in <span className={code}>.env</span>: <span className={code}>LIVEKIT_URL</span> <span className={code}>LIVEKIT_API_KEY</span>{" "}
              <span className={code}>LIVEKIT_API_SECRET</span> <span className={code}>SARVAM_API_KEY</span> <span className={code}>LLM_PROVIDER=gemini</span>{" "}
              <span className={code}>LLM_API_KEY</span> <span className={code}>LLM_MODEL</span>
            </p>
            <p className="m-0">
              Then restart with <span className={code}>make up</span> or <span className={code}>docker compose --profile voice up --build</span>.
            </p>
          </section>

          <section className="flex flex-col gap-1">
            <h3 className={heading}>Best settings</h3>
            <p className="m-0">
              With all the keys set these are the defaults: Chennai Metro guide, Sarvam for hearing (STT) and speaking (TTS), and open conversation (Gemini) on.
            </p>
            {s && (
              <p className="m-0 text-slate-600">
                Set now: {PACKS[config.activePack] ?? config.activePack} · hearing {SPEECH[s.hearing] ?? s.hearing} · voice {SPEECH[s.voice] ?? s.voice} · open
                conversation {s.gemini ? "on" : "off"}
                {info.tier === 0 ? " (speech and Gemini take effect in Tier 1)" : ""}.
              </p>
            )}
          </section>

          <section className="flex flex-col gap-1">
            <h3 className={heading}>Admin</h3>
            <p className="m-0">
              <a href="/admin/settings" target="_blank" rel="noreferrer" className="font-semibold text-blue-700 underline">
                Open the admin settings
              </a>{" "}
              to change the store, voices and languages, and to see the key status.
            </p>
            <p className="m-0">
              {!admin?.protected ? (
                "No password is needed on this server (ADMIN_PIN is not set)."
              ) : admin.pin ? (
                <>
                  Password: <span className={`${code} text-base font-bold`}>{admin.pin}</span>
                </>
              ) : (
                "Password: the ADMIN_PIN set on this server."
              )}
            </p>
          </section>
        </div>

        <div className="border-t border-border px-6 py-4">
          <Button ref={done} type="button" onClick={onClose} className="h-14 w-full rounded-full text-lg font-semibold">
            Continue to the kiosk
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
