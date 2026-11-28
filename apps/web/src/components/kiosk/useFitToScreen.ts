"use client";

import { useEffect, useState, type CSSProperties } from "react";

/**
 * Scales the kiosk to fill any window, like a kiosk display. Layouts are drawn for a
 * 1280×800 landscape tablet and a 1080×1920 portrait kiosk; the canvas takes the window's
 * aspect ratio at that design scale and is zoomed to the real size, so it always fills
 * the full width and height without stretching.
 */
const LANDSCAPE = { w: 1280, h: 800 };
const PORTRAIT = { w: 1080, h: 1920 };

export function useFitToScreen(): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({ width: "100vw", height: "100vh" });

  useEffect(() => {
    const fit = () => {
      const W = window.innerWidth;
      const H = window.innerHeight;
      const base = H > W ? PORTRAIT : LANDSCAPE;
      const scale = Math.min(W / base.w, H / base.h);
      setStyle({ width: W / scale, height: H / scale, zoom: scale });
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  return style;
}
