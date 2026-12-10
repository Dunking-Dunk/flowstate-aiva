"use client";

import { ThemeProvider as NextThemes } from "next-themes";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/** Light, dark or the device's choice for the admin and the staff screen. The kiosk and everything a customer sees stays light: it has no dark version. */
export default function ThemeProvider({ children }: { children: ReactNode }) {
  const themed = /^\/(admin|staff)(\/|$)/.test(usePathname() ?? "/");
  return (
    <NextThemes attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange forcedTheme={themed ? undefined : "light"}>
      {children}
    </NextThemes>
  );
}
