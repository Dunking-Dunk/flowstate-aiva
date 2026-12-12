"use client";

import { useEffect, useRef, useState } from "react";
import { CharacterAvatar } from "@/modules/avatar/CharacterAvatar";

/**
 * Developer-only simulated counter (not in a production build). Two 3D people stand in front of a pretend camera and a recorded voice drives each one's mouth; a
 * person outside the camera is only a voice. The kiosk runs in the frame on the right and is given the pretend camera and microphone in place of real ones, so
 * the real chain is tested: face detection, lip reading, face ids, the LiveKit room, the voice agent's who-is-talking decisions and its interruptions.
 *
 * Driven from the console (or the browser tools) through window.__sim:
 *   __sim.start(url)                 open the kiosk in the frame (default /?camera=1&judge=1) with the pretend devices
 *   __sim.show("A", true | false)    a person steps in front of the camera or out of it
 *   __sim.say("A" | "B" | "out", "ritu_0")   a recording (public/sim/<name>.wav, from services/agent/tools/make_voices.py) is spoken: through the microphone, and for A and
 *                                            B through that person's mouth. Resolves when it has finished. "out" is a voice nobody in view is making.
 */
type Who = "A" | "B";
const FACE: Record<Who, string> = { A: "/avatars/avaturn.glb", B: "/avatars/mpfb.glb" };

export function SimRoom() {
  const stages = useRef<Record<Who, HTMLDivElement | null>>({ A: null, B: null });
  const frame = useRef<HTMLIFrameElement>(null);
  const [src, setSrc] = useState<string>("");
  const [mouth, setMouth] = useState<Record<Who, MediaStream | null>>({ A: null, B: null });
  const [talking, setTalking] = useState<Record<Who, boolean>>({ A: false, B: false });
  const [shown, setShown] = useState<Record<Who, boolean>>({ A: true, B: false });
  const rig = useRef<{ ctx: AudioContext; mic: MediaStreamAudioDestinationNode; mouths: Record<Who, MediaStreamAudioDestinationNode>; camera: MediaStream; shown: Record<Who, boolean> } | null>(null);

  useEffect(() => {
    const ctx = new AudioContext();
    const mic = ctx.createMediaStreamDestination();
    const keepAlive = ctx.createConstantSource(); // the microphone is never silent-and-dead: it carries a flat line between recordings
    keepAlive.offset.value = 0;
    keepAlive.connect(mic);
    keepAlive.start();
    const mouths = { A: ctx.createMediaStreamDestination(), B: ctx.createMediaStreamDestination() };
    setMouth({ A: mouths.A.stream, B: mouths.B.stream });

    // The pretend camera: each person's picture (their own canvas, as a video) in half of one canvas; a person who has stepped out leaves their half empty.
    const W = 1280;
    const H = 720;
    const out = document.createElement("canvas");
    out.width = W;
    out.height = H;
    const g = out.getContext("2d")!;
    const videos: Record<Who, HTMLVideoElement> = { A: document.createElement("video"), B: document.createElement("video") };
    const attached: Record<Who, HTMLCanvasElement | null> = { A: null, B: null };
    const state = { A: true, B: false };
    rig.current = { ctx, mic, mouths, camera: out.captureStream(25), shown: state };
    const draw = () => {
      g.fillStyle = "#cbd5e1";
      g.fillRect(0, 0, W, H);
      (["A", "B"] as Who[]).forEach((who, i) => {
        const canvas = stages.current[who]?.querySelector("canvas") ?? null;
        if (canvas && canvas !== attached[who]) {
          attached[who] = canvas;
          videos[who].muted = true;
          videos[who].srcObject = canvas.captureStream(25);
          void videos[who].play();
        }
        const v = videos[who];
        if (!state[who] || v.readyState < 2 || !v.videoWidth) return;
        const slotW = W / 2;
        // Close on the head and shoulders (the face is about a quarter of the picture's width), as a customer standing at a counter would be.
        const cropW = v.videoWidth * 0.53;
        const cropH = (cropW * H) / slotW;
        const sy = Math.max(0, v.videoHeight * 0.32 - cropH * 0.38);
        g.drawImage(v, (v.videoWidth - cropW) / 2, sy, cropW, Math.min(cropH, v.videoHeight - sy), i * slotW, 0, slotW, H);
      });
    };
    const timer = window.setInterval(draw, 40);

    const sim = {
      state,
      snap: () => out.toDataURL("image/jpeg", 0.5),
      async start(url = "/?camera=1&judge=1") {
        await ctx.resume();
        setSrc(url);
        const until = Date.now() + 20_000;
        const patch = window.setInterval(() => {
          if (Date.now() > until) return window.clearInterval(patch);
          try {
            const md = frame.current?.contentWindow?.navigator.mediaDevices as (MediaDevices & { __sim?: boolean }) | undefined;
            if (!md || md.__sim) return;
            const real = md.getUserMedia.bind(md);
            md.getUserMedia = async (c?: MediaStreamConstraints) => {
              if (c && (c.video || c.audio)) {
                const tracks: MediaStreamTrack[] = [];
                if (c.video) tracks.push(...rig.current!.camera.getVideoTracks().map((t) => t.clone()));
                if (c.audio) tracks.push(...rig.current!.mic.stream.getAudioTracks().map((t) => t.clone()));
                return new MediaStream(tracks);
              }
              return real(c);
            };
            md.__sim = true;
          } catch {
            /* the frame is between documents */
          }
        }, 2);
      },
      show(who: Who, on: boolean) {
        state[who] = on;
        setShown((s) => ({ ...s, [who]: on }));
      },
      async say(who: Who | "out", name: string, gain = 1) {
        await ctx.resume();
        const buffer = await ctx.decodeAudioData(await (await fetch(`/sim/${name}.wav`)).arrayBuffer());
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        const level = ctx.createGain(); // how loud it reaches the microphone: somebody further back is quieter
        level.gain.value = gain;
        source.connect(level);
        level.connect(mic);
        if (who !== "out") {
          source.connect(mouths[who]);
          setTalking((t) => ({ ...t, [who]: true }));
        }
        source.start();
        await new Promise<void>((done) => (source.onended = () => done()));
        if (who !== "out") setTalking((t) => ({ ...t, [who]: false }));
      },
    };
    (window as unknown as { __sim: typeof sim }).__sim = sim;
    return () => {
      window.clearInterval(timer);
      void ctx.close();
    };
  }, []);

  const label = "absolute left-3 top-3 rounded-full bg-white/80 px-3 py-1 text-xs font-semibold";
  return (
    <div className="flex min-h-screen gap-4 bg-slate-50 p-4">
      <div className="flex flex-col gap-3">
        <h1 className="m-0 text-lg font-bold">Sim room (development only)</h1>
        <div className="flex gap-3">
          {(["A", "B"] as Who[]).map((who) => (
            <div key={who} className="relative h-[420px] w-[330px] overflow-hidden rounded-3xl bg-gradient-to-b from-sky-100 to-indigo-100 shadow" style={{ opacity: shown[who] ? 1 : 0.25 }}>
              <div ref={(el) => void (stages.current[who] = el)} className="absolute inset-0">
                <CharacterAvatar expression="neutral" activity={talking[who] ? "speaking" : "listening"} audio={mouth[who]} face={FACE[who]} />
              </div>
              <span className={label}>
                {who} · {shown[who] ? "in view" : "out of view"}
              </span>
            </div>
          ))}
        </div>
        <p className="m-0 text-sm text-slate-600">Drive it with window.__sim (see the top of the page's source).</p>
      </div>
      <iframe ref={frame} src={src || "about:blank"} title="kiosk" className="h-[900px] w-[1100px] flex-1 rounded-2xl border bg-white" />
    </div>
  );
}
