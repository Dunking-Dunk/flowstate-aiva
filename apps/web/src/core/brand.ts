import { z } from "zod";

/**
 * A shop's own look on its counters: a logo in the corner and one accent colour for the buttons. Pure: no files, no network, so the kiosk and the admin share it.
 * "" always means "the standard one", because a stored value cannot be removed by leaving it out (settings are merged). The logo is a picture uploaded in the
 * admin, never an address typed in: a counter must not load anything from somewhere else.
 */

const channels = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];

/** How far the colour stands out from white (WCAG). The buttons carry white words and the same colour is used for words on white. */
export function contrastOnWhite(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}
export const MIN_CONTRAST = 3;

export const BrandSchema = z
  .strictObject({
    accent: z.union([z.literal(""), z.string().regex(/^#[0-9a-fA-F]{6}$/, "a colour looks like #1d4ed8").refine((h) => contrastOnWhite(h) >= MIN_CONTRAST, "that colour is too light to read on the screen: pick a darker one")]),
    logo: z.union([z.literal(""), z.string().regex(/^\/api\/pictures\/[a-f0-9]{32}\.(png|jpg|webp)$/, "upload the logo here")]),
  })
  .partial();
export type Brand = z.infer<typeof BrandSchema>;

/** The accent as the screen's colour variables ("H S% L%", the form the styles expect), or nothing for the standard blue. */
export function accentVars(accent: string | undefined): Record<"--primary" | "--ring", string> | undefined {
  if (!accent || !/^#[0-9a-fA-F]{6}$/.test(accent)) return undefined;
  const [r, g, b] = channels(accent);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const hsl = `${Math.round(h * 60)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
  return { "--primary": hsl, "--ring": hsl };
}
