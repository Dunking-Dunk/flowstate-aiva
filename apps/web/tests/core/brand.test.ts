import { describe, expect, it } from "vitest";
import { BrandSchema, accentVars, contrastOnWhite } from "@/core/brand";
import { ManagerSettingsSchema, PlatformShopSettingsSchema, managerMay } from "@/core/shopSettings";

describe("a shop's colour and logo", () => {
  const logo = `/api/pictures/${"a".repeat(32)}.png`;
  it("takes a readable colour and an uploaded picture, or nothing", () => {
    expect(BrandSchema.safeParse({ accent: "#9d174d", logo }).success).toBe(true);
    expect(BrandSchema.safeParse({ accent: "", logo: "" }).success).toBe(true);
  });
  it("refuses a colour too light to read, anything that is not a colour, and a picture from elsewhere", () => {
    for (const accent of ["#fde047", "#ffffff", "red", "#fff", "url(x)", "#2563eb;}"]) expect(BrandSchema.safeParse({ accent }).success, accent).toBe(false);
    for (const bad of ["https://example.com/logo.png", "/api/pictures/../secret.png", "data:image/png;base64,AAAA"]) expect(BrandSchema.safeParse({ logo: bad }).success, bad).toBe(false);
  });
  it("turns the colour into the screen's own variables, and leaves the standard one alone", () => {
    expect(accentVars("#2563eb")).toEqual({ "--primary": "221 83% 53%", "--ring": "221 83% 53%" });
    expect(accentVars("#000000")?.["--primary"]).toBe("0 0% 0%");
    expect(accentVars("")).toBeUndefined();
    expect(accentVars("red")).toBeUndefined();
    expect(contrastOnWhite("#000000")).toBeCloseTo(21, 0);
  });
  it("is our team's to set, not a shop manager's", () => {
    expect(PlatformShopSettingsSchema.safeParse({ brand: { accent: "#9d174d" } }).success).toBe(true);
    expect(ManagerSettingsSchema.safeParse({ brand: { accent: "#9d174d" } }).success).toBe(false);
    expect([managerMay("persona.voice.sarvam"), managerMay("brand")]).toEqual([false, false]);
  });
});
