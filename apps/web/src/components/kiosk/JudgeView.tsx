"use client";

import { useEffect, useRef, useState } from "react";
import { PEOPLE, type SeenPerson } from "@/modules/vision/people";
import { distanceCm, paddedBox } from "@/modules/vision/geometry";
import type { Frame, Presence } from "@/modules/vision/usePresence";
import type { Heard } from "./liveVoice";

/**
 * A panel for showing how the kiosk decides: the camera picture with a box round each face, who is talking, and what the agent
 * did with the last sentences and why. Opened with the J key or ?judge=1. The picture is drawn here and goes nowhere else.
 */
export function JudgeView({ presence, heard, onClose, onLabel }: { presence: Presence; heard: Heard[]; onClose: () => void; onLabel?: (n: number, customer: boolean) => void }) {
  const [labelled, setLabelled] = useState<Record<number, boolean>>({});
  const video = useRef<HTMLVideoElement>(null);
  const [people, setPeople] = useState<SeenPerson[]>([]);
  const [stats, setStats] = useState<Frame["stats"]>();
  const { subscribe, status, showPicture } = presence;

  useEffect(() => {
    showPicture(true);
    return () => showPicture(false);
  }, [showPicture]);

  useEffect(
    () =>
      subscribe((frame) => {
        const v = video.current;
        if (v && v.srcObject !== frame.stream) v.srcObject = frame.stream;
        setPeople(frame.people);
        setStats(frame.stats);
      }),
    [subscribe],
  );

  return (
    <aside className="fixed bottom-4 right-4 z-40 w-[380px] rounded-2xl bg-slate-900/95 p-4 text-sm text-white shadow-2xl print:hidden" aria-label="Judge view">
      <div className="mb-2 flex items-center justify-between">
        <span className="font-semibold">Judge view · camera {status}</span>
        <button type="button" onClick={onClose} className="rounded px-2 text-slate-300 hover:text-white">
          Close
        </button>
      </div>
      {/* mirrored, so it reads like a mirror to the person standing there */}
      <div className="relative -scale-x-100 overflow-hidden rounded-lg bg-black">
        <video ref={video} autoPlay muted playsInline className="block w-full" />
        {people.map((p) => {
          const box = paddedBox(p.box);
          return (
          <div
            key={p.id}
            className={`absolute border-2 ${p.talking ? "border-emerald-400" : p.facing ? "border-sky-400" : "border-slate-400"}`}
            style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }}
          >
            <span className="absolute left-0 top-0 inline-block -scale-x-100 bg-slate-900/80 px-1">{p.id}</span>
          </div>
          );
        })}
      </div>
      <ul className="mt-2 space-y-1">
        {people.length === 0 && <li className="text-slate-400">Nobody in view</li>}
        {stats && (
          <li className="text-[11px] text-slate-500">
            detector: looked at {stats.analysed} frames ({stats.withFace} with a face, {stats.stale} the same picture as before), could not look at {stats.skipped}, picture {stats.size || "?"}
            {stats.seen && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={stats.seen} alt="what the detector sees" className="mt-1 block w-28 rounded border border-slate-600" />
            )}
            <div>brightness {stats.brightness} of 255 (that is what the detector got, once a second)</div>
          </li>
        )}
        {people.map((p) => (
          <li key={p.id}>
            <b>{p.id}</b> · about {distanceCm(p.box.width) ?? "?"} cm away (near {p.near.toFixed(2)}) · {p.side} · {p.facing ? "facing" : "looking away"}
            {p.face != null && ` · face ${p.face.toFixed(2)}`}
            {p.talking && <span className="text-emerald-400"> · lips moving</span>}
            <div className="font-mono text-xs text-slate-300">
              mouth {p.lips.mouth.toFixed(3)} · change {p.lips.step.toFixed(3)} (counts from {PEOPLE.lipsStep}) · moves {p.lips.moves} (talking from {PEOPLE.lipsMoves})
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-3 border-t border-slate-700 pt-2">
        {heard.length === 0 && <span className="text-slate-400">No decisions from the voice agent yet</span>}
        {heard.map((h, i) => (
          <p key={i} className="m-0">
            <b>{h.action}</b> · {h.from ?? "no one seen"} ({h.role}) · {h.why}
            {typeof h.voice === "number" && ` · voice ${h.voice.toFixed(2)}`}
            {onLabel && typeof h.n === "number" && (
              <span className="ml-2 whitespace-nowrap">
                {([true, false] as const).map((ok) => (
                  <button
                    key={String(ok)}
                    type="button"
                    onClick={() => {
                      onLabel(h.n as number, ok);
                      setLabelled((l) => ({ ...l, [h.n as number]: ok }));
                    }}
                    className={`mx-0.5 rounded border px-1.5 text-xs ${labelled[h.n as number] === ok ? (ok ? "border-emerald-400 bg-emerald-600 text-white" : "border-rose-400 bg-rose-600 text-white") : "border-slate-500 text-slate-300"}`}
                    aria-label={ok ? `Sentence ${h.n} was the customer` : `Sentence ${h.n} was somebody else`}
                  >
                    {ok ? "me" : "not me"}
                  </button>
                ))}
              </span>
            )}
          </p>
        ))}
      </div>
    </aside>
  );
}
