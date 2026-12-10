"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * For staff, not customers: which camera and microphone this counter uses, full screen, and starting over. Opened by holding
 * the logo, or the S key. The choice of device is kept in this browser.
 */
export interface Devices {
  camera: string;
  mic: string;
}

const KEY = "aiva.devices";

export function useDevices(): [Devices, (d: Devices) => void] {
  const [devices, setDevices] = useState<Devices>({ camera: "", mic: "" });
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Partial<Devices>;
      setDevices({ camera: saved.camera ?? "", mic: saved.mic ?? "" });
    } catch {
      /* nothing saved, or storage is off: the browser's defaults */
    }
  }, []);
  const save = useCallback((d: Devices) => {
    setDevices(d);
    try {
      window.localStorage.setItem(KEY, JSON.stringify(d));
    } catch {
      /* kept until the page is reloaded */
    }
  }, []);
  return [devices, save];
}

export function StaffPanel({
  devices,
  onDevices,
  onReset,
  judge,
  onJudge,
  onClose,
}: {
  devices: Devices;
  onDevices: (d: Devices) => void;
  onReset: () => void;
  judge: boolean;
  onJudge: () => void;
  onClose: () => void;
}) {
  const [list, setList] = useState<MediaDeviceInfo[]>([]);
  const [full, setFull] = useState(false);

  useEffect(() => {
    const media = navigator.mediaDevices;
    const read = () => void media?.enumerateDevices().then(setList).catch(() => {});
    read();
    media?.addEventListener?.("devicechange", read); // a webcam plugged in while the panel is open
    const onFull = () => setFull(!!document.fullscreenElement);
    onFull();
    document.addEventListener("fullscreenchange", onFull);
    return () => {
      media?.removeEventListener?.("devicechange", read);
      document.removeEventListener("fullscreenchange", onFull);
    };
  }, []);

  const pick = (label: string, kind: MediaDeviceKind, value: string, set: (id: string) => void) => {
    const found = list.filter((d) => d.kind === kind && d.deviceId);
    return (
      <label className="flex flex-col gap-1">
        <span className="font-semibold">{label}</span>
        <select value={found.some((d) => d.deviceId === value) ? value : ""} onChange={(e) => set(e.target.value)} className="h-12 rounded-xl border border-slate-300 bg-white px-3">
          <option value="">The browser&apos;s default</option>
          {found.map((d, i) => (
            // names are blank until the browser has been allowed to use that kind of device
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `${label} ${i + 1}`}
            </option>
          ))}
        </select>
      </label>
    );
  };

  const button = "h-12 rounded-full px-5 font-semibold ring-1 ring-slate-900/20 hover:ring-slate-900/50";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 print:hidden" role="dialog" aria-modal="true" aria-label="Staff settings">
      <div className="flex w-[520px] max-w-[92vw] flex-col gap-4 rounded-3xl bg-white p-6 text-slate-900 shadow-2xl">
        <h2 className="m-0 text-2xl font-bold">Staff settings</h2>
        {pick("Camera", "videoinput", devices.camera, (camera) => onDevices({ ...devices, camera }))}
        {pick("Microphone", "audioinput", devices.mic, (mic) => onDevices({ ...devices, mic }))}
        <p className="m-0 text-sm text-slate-500">
          The microphone choice applies to live voice from the next conversation. Browser voice always uses the system&apos;s default microphone.
        </p>
        <div className="flex flex-wrap gap-3">
          <button type="button" className={button} onClick={() => void (full ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})}>
            {full ? "Leave full screen" : "Full screen"}
          </button>
          <button type="button" className={button} onClick={onJudge}>
            {judge ? "Hide judge view" : "Show judge view"}
          </button>
          <button type="button" className={button} onClick={onReset}>
            Start over now
          </button>
        </div>
        <button type="button" onClick={onClose} className="h-12 rounded-full bg-slate-900 font-semibold text-white">
          Done
        </button>
      </div>
    </div>
  );
}
