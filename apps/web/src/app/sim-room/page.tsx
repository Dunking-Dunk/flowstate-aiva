"use client";

import { useEffect, useRef, useState } from "react";
import { notFound } from "next/navigation";
import { CharacterAvatar } from "@/modules/avatar/CharacterAvatar";
import { People } from "@/modules/vision/people";
import { faceFromLandmarks } from "@/modules/vision/presence";

/**
 * Developer-only probe (not in a production build): does the kiosk's own face detector find the 3D assistant's face in what the browser draws, and does it see
 * the lips move while a recorded voice drives her mouth? The picture goes through the same steps as a real camera's: canvas.captureStream() -> video ->
 * a copy on a 2D canvas -> MediaPipe Face Landmarker -> faceFromLandmarks -> People (the same code as usePresence). Results are shown and kept in window.__sim.
 */
export default function SimRoom() {
  if (process.env.NODE_ENV === "production") notFound();
  const stage = useRef<HTMLDivElement>(null);
  const [audio, setAudio] = useState<MediaStream | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [line, setLine] = useState("starting…");
  const ctxRef = useRef<AudioContext | null>(null);

  const play = async (name: string) => {
    ctxRef.current?.close();
    const ctx = new AudioContext();
    ctxRef.current = ctx;
    const buffer = await ctx.decodeAudioData(await (await fetch(`/sim/${name}.wav`)).arrayBuffer());
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const dest = ctx.createMediaStreamDestination();
    source.connect(dest);
    setAudio(dest.stream);
    setSpeaking(true);
    source.onended = () => setSpeaking(false);
    source.start();
    (window as unknown as { __sim: { speaking: boolean } }).__sim.speaking = true;
    source.addEventListener("ended", () => ((window as unknown as { __sim: { speaking: boolean } }).__sim.speaking = false));
  };

  useEffect(() => {
    const w = window as unknown as { __sim: Record<string, unknown>; __play: typeof play };
    w.__sim = { frames: 0, withFace: 0, talkingFrames: 0, speaking: false, log: [] as unknown[] };
    w.__play = play;
    let stopped = false;
    let timer: number | undefined;
    void (async () => {
      const { FaceLandmarker, FilesetResolver } = await import("@mediapipe/tasks-vision");
      const files = await FilesetResolver.forVisionTasks("/vendor/mediapipe");
      const landmarker = await FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: "/vision/face_landmarker.task" },
        runningMode: "IMAGE",
        numFaces: 3,
        minFaceDetectionConfidence: 0.3,
        minFacePresenceConfidence: 0.3,
        minTrackingConfidence: 0.3,
      });
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      const copy = document.createElement("canvas");
      const cx = copy.getContext("2d", { willReadFrequently: true })!;
      const people = new People();
      let attached: HTMLCanvasElement | null = null;
      timer = window.setInterval(() => {
        if (stopped) return;
        const canvas = stage.current?.querySelector("canvas") ?? null;
        if (canvas && canvas !== attached) {
          attached = canvas;
          video.srcObject = (canvas as HTMLCanvasElement).captureStream(25);
          void video.play();
        }
        if (!attached || video.readyState < 2 || !video.videoWidth) return;
        copy.width = video.videoWidth;
        copy.height = video.videoHeight;
        cx.drawImage(video, 0, 0);
        const faces = landmarker.detect(copy).faceLandmarks.map(faceFromLandmarks);
        const seen = people.update(faces, performance.now());
        const s = w.__sim as { frames: number; withFace: number; talkingFrames: number; speaking: boolean; log: unknown[] };
        s.frames++;
        if (faces.length) s.withFace++;
        if (seen.some((p) => p.talking)) s.talkingFrames++;
        const first = seen[0];
        s.log.push({ t: Math.round(performance.now()), faces: faces.length, facing: first?.facing, talking: first?.talking, mouth: first?.lips.mouth, speaking: s.speaking });
        if (s.log.length > 600) s.log.shift();
        setLine(`${video.videoWidth}x${video.videoHeight} · faces ${faces.length} · facing ${first?.facing} · talking ${first?.talking} · mouth ${first?.lips.mouth?.toFixed(3)}`);
      }, 100);
    })();
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const btn = "rounded-full border bg-white px-4 py-2 text-sm font-semibold";
  return (
    <div className="flex min-h-screen flex-col gap-4 bg-slate-50 p-6">
      <h1 className="m-0 text-xl font-bold">Sim room (development only)</h1>
      <div ref={stage} className="relative h-[560px] w-[440px] overflow-hidden rounded-[32px] bg-gradient-to-b from-sky-100 via-blue-50 to-indigo-100 shadow-xl">
        <CharacterAvatar expression="neutral" activity={speaking ? "speaking" : "listening"} audio={audio} />
      </div>
      <p className="m-0 font-mono text-sm">{line}</p>
      <div className="flex gap-2">
        {["ritu_0", "ritu_1", "shubh_0"].map((n) => (
          <button key={n} className={btn} onClick={() => void play(n)}>
            play {n}
          </button>
        ))}
      </div>
    </div>
  );
}
