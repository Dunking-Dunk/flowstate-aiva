"use client";

import { useEffect, useRef, useState } from "react";
import type { Expression } from "@/core/providers";
import { DrawnAvatar } from "@/modules/avatar/DrawnAvatar";
import type { Strings } from "./i18n";

/**
 * Where the assistant's face lives. Tier 1 hands in the avatar vendor's video stream
 * (from the LiveKit room); with no stream, or while it connects, the drawn face fills
 * the same frame, so nothing around it moves. Subtitles sit on the frame's bottom edge.
 */
export type FaceSource =
  | { kind: "drawn" }
  | { kind: "connecting" }
  | { kind: "still"; url: string } // the face's picture, until the live video arrives
  | { kind: "live"; stream: MediaStream };

export type FaceActivity = "idle" | "listening" | "speaking" | "thinking";

export function FaceStage({
  source,
  expression,
  activity,
  caption,
  heardLive,
  t,
  className = "",
}: {
  source: FaceSource;
  expression: Expression;
  activity: FaceActivity;
  caption: string;
  heardLive?: string;
  t: Strings;
  className?: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stream = source.kind === "live" ? source.stream : null;
  const [stillBroken, setStillBroken] = useState(false); // a missing picture falls back to the drawn face
  const still = source.kind === "still" && !stillBroken ? source.url : null;

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = stream;
  }, [stream]);

  const listening = activity === "listening";
  const status =
    source.kind === "connecting"
      ? t.connecting
      : listening
        ? t.listening
        : activity === "speaking"
          ? t.speaking
          : activity === "thinking"
            ? t.thinking
            : source.kind === "live"
              ? t.live
              : t.aiAssistant;

  return (
    <figure
      className={`relative m-0 overflow-hidden rounded-3xl ${
        stream || still ? "bg-slate-200" : "bg-gray-100"
      } ${listening ? "ring-4 ring-blue-600" : ""} ${className}`}
    >
      {stream ? (
        <video ref={videoRef} autoPlay playsInline className="h-full w-full object-cover" aria-label={t.aiAssistant} />
      ) : still ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={still} alt={t.aiAssistant} onError={() => setStillBroken(true)} className="h-full w-full object-cover" />
      ) : (
        <div className="flex h-full w-full items-center justify-center pb-16">
          <DrawnAvatar
            expression={expression}
            speaking={activity === "speaking"}
            size={176}
            label={t.aiAssistant}
          />
        </div>
      )}

      <span
        className={`absolute left-4 top-4 flex h-9 items-center gap-2 rounded-full px-3.5 text-sm font-semibold ${
          listening ? "bg-blue-600 text-white" : "bg-white text-neutral-900"
        }`}
      >
        <span className={`h-2 w-2 rounded-full ${listening ? "bg-white" : "bg-blue-600"}`} aria-hidden="true" />
        {source.kind === "live" || listening ? `${t.aiAssistant} · ${status}` : status}
      </span>

      <figcaption aria-live="polite" className="absolute inset-x-3 bottom-3">
        {listening && heardLive ? (
          <span className="block rounded-2xl bg-white/95 px-4 py-3 text-xl italic text-gray-600">“{heardLive}…”</span>
        ) : caption ? (
          <span className="block rounded-2xl bg-neutral-900/80 px-4 py-3 text-xl font-medium leading-snug text-white portrait:text-3xl">
            {caption}
          </span>
        ) : null}
      </figcaption>
    </figure>
  );
}
