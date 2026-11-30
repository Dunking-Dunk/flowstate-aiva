import { describe, expect, it } from "vitest";
import { pickVoice } from "@/modules/tts/browser";

const voices = (...list: [string, string][]) => list.map(([name, lang]) => ({ name, lang }) as SpeechSynthesisVoice);
const name = (v: SpeechSynthesisVoice | null) => v?.name ?? null;

// The list Chrome on Windows really gives, in its order: the Indian English man comes before the woman.
const windowsChrome = voices(
  ["Microsoft David - English (United States)", "en-US"],
  ["Microsoft Ravi - English (India)", "en-IN"],
  ["Microsoft Heera - English (India)", "en-IN"],
  ["Microsoft Zira - English (United States)", "en-US"],
  ["Google US English", "en-US"],
  ["Google UK English Female", "en-GB"],
  ["Google UK English Male", "en-GB"],
  ["Google हिन्दी", "hi-IN"],
);

describe("the browser voice is a woman's, like the assistant on screen", () => {
  it("picks a woman for every language the machine can speak", () => {
    expect(name(pickVoice(windowsChrome, "en"))).toBe("Microsoft Heera - English (India)");
    expect(name(pickVoice(windowsChrome, "thanglish"))).toBe("Microsoft Heera - English (India)");
    expect(name(pickVoice(windowsChrome, "hi"))).toBe("Google हिन्दी");
    expect(name(pickVoice(windowsChrome, "hinglish"))).toBe("Google हिन्दी");
    expect(pickVoice(windowsChrome, "ta")).toBeNull(); // no Tamil voice: subtitles only
  });

  it("takes a woman with another accent over a man with the right one", () => {
    const list = voices(["Microsoft Ravi - English (India)", "en-IN"], ["Google UK English Female", "en-GB"]);
    expect(name(pickVoice(list, "en"))).toBe("Google UK English Female");
  });

  it("prefers a voice that says neither over a man's, and still speaks when only a man is there", () => {
    expect(name(pickVoice(voices(["Google UK English Male", "en-GB"], ["English India", "en_IN"]), "en"))).toBe("English India");
    expect(name(pickVoice(voices(["Microsoft Hemant - Hindi (India)", "hi-IN"]), "hi"))).toBe("Microsoft Hemant - Hindi (India)");
  });

  it("never reads Hindi with an English voice", () => {
    expect(pickVoice(voices(["Microsoft Zira - English (United States)", "en-US"]), "hi")).toBeNull();
  });
});
