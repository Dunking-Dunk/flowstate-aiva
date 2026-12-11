"use client";

import { useEffect, useRef, useState } from "react";
import type { Expression } from "@/core/providers";
import { DrawnAvatar } from "@/modules/avatar/DrawnAvatar";
import { CharacterAvatar } from "@/modules/avatar/CharacterAvatar";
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
  | { kind: "character"; audio: MediaStream | null } // the 3D character, drawn here; it follows the agent's voice when we can hear it
  | { kind: "live"; stream: MediaStream };

export type FaceActivity = "idle" | "listening" | "speaking" | "thinking";

export function FaceStage({
  source,
  expression,
  activity,
  caption,
  heardLive,
  synthetic = false,
  onCharacterUnavailable,
  t,
  className = "",
  scene = false,
}: {
  source: FaceSource;
  expression: Expression;
  activity: FaceActivity;
  caption: string;
  heardLive?: string;
  /** The browser's own voice is speaking: the character's mouth then follows a speech-like rhythm (that voice cannot be analysed). */
  synthetic?: boolean;
  onCharacterUnavailable?: () => void;
  t: Strings;
  className?: string;
  /** She stands in the room itself: no card around her, her whole figure, and what she says under her feet. */
  scene?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stream = source.kind === "live" ? source.stream : null;
  const [stillBroken, setStillBroken] = useState(false); // a missing picture falls back to the drawn face
  const still = source.kind === "still" && !stillBroken ? source.url : null;
  const character = source.kind === "character" ? source : null;
  const [shape, setShape] = useState(1); // width / height of the video or picture: its window takes the same shape, so nothing is cut off
  const fit = (width: number, height: number) => width && height && setShape(width / height);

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

  const framed = stream || still; // a video or a picture has edges of its own
  const face = stream ? (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      onLoadedMetadata={(e) => fit(e.currentTarget.videoWidth, e.currentTarget.videoHeight)}
      onResize={(e) => fit(e.currentTarget.videoWidth, e.currentTarget.videoHeight)}
      className="h-full w-full object-cover"
      aria-label={t.aiAssistant}
    />
  ) : character ? (
    <CharacterAvatar
      expression={expression}
      activity={activity}
      audio={character.audio}
      synthetic={synthetic}
      onUnavailable={onCharacterUnavailable}
      label={t.aiAssistant}
      full={scene}
    />
  ) : still ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={still}
      alt={t.aiAssistant}
      onLoad={(e) => fit(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)}
      onError={() => setStillBroken(true)}
      className="h-full w-full object-cover"
    />
  ) : (
    <div className="flex h-full w-full items-center justify-center pb-16">
      <DrawnAvatar expression={expression} speaking={activity === "speaking"} size={scene ? 260 : 176} label={t.aiAssistant} />
    </div>
  );

  const badge = (
    <span
      className={`absolute flex h-10 items-center gap-2.5 rounded-full px-4 text-[15px] font-semibold shadow-sm backdrop-blur ${
        scene ? "left-6 landscape:top-2 portrait:top-1" : "left-5 top-5"
      } ${listening ? "bg-blue-600 text-white" : "bg-white/90 text-slate-900"}`}
    >
      <span
        className={`h-2.5 w-2.5 rounded-full ${
          listening ? "animate-pulse bg-white" : activity === "thinking" ? "animate-pulse bg-amber-500" : "bg-emerald-500"
        }`}
        aria-hidden="true"
      />
      {source.kind === "live" || listening ? `${t.aiAssistant} · ${status}` : status}
    </span>
  );

  const words =
    listening && heardLive ? (
      <span className="block rounded-2xl bg-white/95 px-4 py-3 text-xl italic text-gray-600 shadow-lg">“{heardLive}…”</span>
    ) : caption ? (
      <span
        className={`block rounded-2xl px-5 py-3.5 font-medium leading-snug backdrop-blur portrait:text-3xl ${
          scene ? "mx-auto w-fit max-w-full bg-white/95 text-center text-lg text-slate-900 shadow-[0_16px_40px_-16px_rgba(15,23,42,0.5)]" : "bg-slate-900/75 text-xl text-white"
        }`}
      >
        {caption}
      </span>
    ) : null;

  if (scene)
    return (
      <figure className={`relative m-0 flex flex-col ${className}`}>
        <div className="relative min-h-0 flex-1">
          {/* where her feet meet the floor */}
          {!framed && <span aria-hidden="true" className="absolute bottom-[1%] left-1/2 h-5 w-44 -translate-x-1/2 rounded-[100%] bg-slate-900/25 blur-md portrait:w-64" />}
          {/* on an unusually tall window she stops growing and stays on the floor */}
          {framed ? (
            // a window as large as fits here, in the picture's own shape: the whole person, uncropped
            <div className="absolute inset-x-6 bottom-0 top-[84px] flex items-center justify-center [container-type:size]">
              <div style={{ width: `min(100cqw, 100cqh * ${shape})`, aspectRatio: shape }} className="overflow-hidden rounded-[32px] bg-slate-200 shadow-2xl ring-4 ring-white/80">
                {face}
              </div>
            </div>
          ) : (
            <div className="absolute inset-x-0 bottom-0 h-full max-h-[1100px]">{face}</div>
          )}
        </div>
        {/* A fixed height, so she does not move as her words change; a long reply grows upwards. */}
        <figcaption aria-live="polite" className="relative shrink-0 landscape:h-[88px] portrait:h-[128px]">
          <div className="absolute inset-x-6 bottom-1">{words}</div>
        </figcaption>
        {badge}
      </figure>
    );

  return (
    <figure
      className={`relative m-0 overflow-hidden rounded-[32px] shadow-[0_24px_60px_-24px_rgba(15,23,42,0.45)] ring-1 ring-slate-900/5 transition-shadow ${
        framed ? "bg-slate-200" : character ? "bg-gradient-to-b from-sky-100 via-blue-50 to-indigo-100" : "bg-gradient-to-b from-slate-100 to-slate-200"
      } ${listening ? "ring-4 !ring-blue-500/80" : ""} ${className}`}
    >
      {face}
      {badge}
      {(caption || (listening && heardLive)) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-slate-900/60 to-transparent" aria-hidden="true" />
      )}
      <figcaption aria-live="polite" className="absolute inset-x-4 bottom-4">
        {words}
      </figcaption>
    </figure>
  );
}
