"use client";

import qrcode from "qrcode-generator";
import { useMemo } from "react";

/** A real, scannable QR code (black on white, with its quiet border), drawn as one SVG path. */
export function QrCode({ text, size, label }: { text: string; size: number; label: string }) {
  const { path, cells } = useMemo(() => {
    const qr = qrcode(0, "M"); // 0: the smallest version that holds the text
    qr.addData(text, "Byte");
    qr.make();
    const n = qr.getModuleCount();
    let d = "";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { path: d, cells: n + 8 };
  }, [text]);
  return (
    <svg role="img" aria-label={label} width={size} height={size} viewBox={`0 0 ${cells} ${cells}`} shapeRendering="crispEdges">
      <rect width={cells} height={cells} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
