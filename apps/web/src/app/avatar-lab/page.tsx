"use client";

import { useRef, useState } from "react";
import { notFound } from "next/navigation";
import { CharacterAvatar, type Activity } from "@/modules/avatar/CharacterAvatar";
import type { Expression } from "@/core/providers";

/**
 * Developer-only test bench for the 3D character (it does not exist in a production build): set its expression and activity, and drive its
 * mouth with a speech-like synthetic sound that goes through the same analyser the agent's real voice goes through.
 */
export default function AvatarLab() {
  if (process.env.NODE_ENV === "production") notFound();
  const [expression, setExpression] = useState<Expression>("neutral");
  const [activity, setActivity] = useState<Activity>("idle");
  const [mode, setMode] = useState<"off" | "synthetic" | "audio">("off");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const ctx = useRef<AudioContext | null>(null);

  const startAudio = () => {
    ctx.current?.close();
    const c = new AudioContext();
    ctx.current = c;
    const osc = c.createOscillator();
    osc.type = "sawtooth";
    osc.frequency.value = 140;
    const gain = c.createGain();
    gain.gain.value = 0;
    // syllable-like bursts: a 5 Hz envelope, switched on and off every second or so, as speech has pauses
    const lfo = c.createOscillator();
    lfo.frequency.value = 4.5;
    const depth = c.createGain();
    depth.gain.value = 0.25;
    lfo.connect(depth).connect(gain.gain);
    const bias = c.createConstantSource();
    bias.offset.value = 0.28;
    bias.connect(gain.gain);
    osc.connect(gain);
    const dest = c.createMediaStreamDestination();
    gain.connect(dest);
    osc.start();
    lfo.start();
    bias.start();
    setStream(dest.stream);
    setMode("audio");
    setActivity("speaking");
  };

  const btn = "rounded-full border px-4 py-2 text-sm font-semibold";
  return (
    <div className="flex min-h-screen flex-col gap-6 bg-slate-50 p-8">
      <h1 className="m-0 text-2xl font-bold">Avatar lab (development only)</h1>
      <div className="relative h-[560px] w-[440px] overflow-hidden rounded-[32px] bg-gradient-to-b from-sky-100 via-blue-50 to-indigo-100 shadow-xl">
        <CharacterAvatar expression={expression} activity={activity} audio={mode === "audio" ? stream : null} synthetic={mode === "synthetic"} />
      </div>
      <div className="flex flex-wrap gap-2">
        <span className="w-24 font-semibold">Expression</span>
        {(["neutral", "happy", "sorry", "listening"] as Expression[]).map((e) => (
          <button key={e} className={`${btn} ${expression === e ? "bg-slate-900 text-white" : "bg-white"}`} onClick={() => setExpression(e)}>
            {e}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <span className="w-24 font-semibold">Activity</span>
        {(["idle", "listening", "thinking", "speaking"] as Activity[]).map((a) => (
          <button key={a} className={`${btn} ${activity === a ? "bg-slate-900 text-white" : "bg-white"}`} onClick={() => setActivity(a)}>
            {a}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <span className="w-24 font-semibold">Voice</span>
        <button className={`${btn} bg-white`} onClick={() => { setMode("off"); setActivity("idle"); }}>silent</button>
        <button className={`${btn} bg-white`} onClick={() => { setMode("synthetic"); setActivity("speaking"); }}>browser voice (rhythm)</button>
        <button className={`${btn} bg-white`} onClick={startAudio}>agent voice (analysed sound)</button>
      </div>
    </div>
  );
}
