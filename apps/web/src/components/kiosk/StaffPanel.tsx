"use client";

import { useCallback, useEffect, useState } from "react";
import { Eye, Maximize, Minimize, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { NativeSelect } from "@/components/ui/native-select";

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
  container,
}: {
  devices: Devices;
  onDevices: (d: Devices) => void;
  onReset: () => void;
  judge: boolean;
  onJudge: () => void;
  onClose: () => void;
  container?: HTMLElement | null;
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
        <NativeSelect value={found.some((d) => d.deviceId === value) ? value : ""} onChange={(e) => set(e.target.value)} className="h-12 w-full rounded-xl">
          <option value="">The browser&apos;s default</option>
          {found.map((d, i) => (
            // names are blank until the browser has been allowed to use that kind of device
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `${label} ${i + 1}`}
            </option>
          ))}
        </NativeSelect>
      </label>
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent container={container} className="kiosk w-[520px] max-w-[92vw] gap-4 rounded-3xl print:hidden sm:rounded-3xl">
        <DialogTitle className="m-0 text-2xl font-bold">Staff settings</DialogTitle>
        <DialogDescription className="sr-only">Camera, microphone, full screen and starting over</DialogDescription>
        {pick("Camera", "videoinput", devices.camera, (camera) => onDevices({ ...devices, camera }))}
        {pick("Microphone", "audioinput", devices.mic, (mic) => onDevices({ ...devices, mic }))}
        <p className="m-0 text-sm text-muted-foreground">
          The microphone choice applies to live voice from the next conversation. Browser voice always uses the system&apos;s default microphone.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="outline" size="pill" onClick={() => void (full ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})}>
            {full ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
            {full ? "Leave full screen" : "Full screen"}
          </Button>
          <Button type="button" variant="outline" size="pill" onClick={onJudge}>
            <Eye aria-hidden="true" />
            {judge ? "Hide judge view" : "Show judge view"}
          </Button>
          <Button type="button" variant="outline" size="pill" onClick={onReset}>
            <RotateCcw aria-hidden="true" />
            Start over now
          </Button>
        </div>
        <Button type="button" size="pill" onClick={onClose}>
          Done
        </Button>
      </DialogContent>
    </Dialog>
  );
}
