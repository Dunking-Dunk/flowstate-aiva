import { listVerticals } from "@/core/verticals";
import { createEngine, loadPack } from "@/engine";
import { loadCatalog } from "@/modules/catalog/catalog";
import { SimulatedNotify } from "@/modules/notify/simulated";
import { DemoPayment } from "@/modules/payment/demo";
import { understand } from "@/nlu";
import { MemorySessionStore } from "@/core/sessionStore";
import { checkConfig, getPlatform } from "@/core/platform";
import type { LangCode } from "@/core/types";

/**
 * The rules build their word lists and phrase patterns the first time a language is used: measured at 4.8 s for the first Hindi sentence, 2.2 s for Tamil
 * and 1.2 s for English, with the whole server stuck meanwhile (the agent's calls to it timed out). Doing that work when the server starts, one language at a time,
 * means the first customer pays nothing. Safe to call twice; errors are logged and never stop the server.
 */
const SAMPLES = [
  "show me all the stations, two tickets to Guindy please, 55 inch tv under fifty thousand, yes no thank you",
  "I want to go to Egmore, how do I get to the airport, which line goes to Vadapalani, make it a return ticket",
  "सभी स्टेशन दिखाओ, दो टिकट एग्मोर, मुझे गिंडी जाना है, हाँ नहीं धन्यवाद",
  "ஏர்போர்ட் போக ரெண்டு டிக்கெட், எக்மோர் போகணும், எல்லா ஸ்டேஷன்களையும் காட்டுங்க",
  "mujhe Egmore jana hai, do ticket, Guindy ka raasta batao, haan nahi",
];
const LANGS: LangCode[] = ["en", "hi", "hinglish", "ta", "thanglish"];

export async function warmUp(log: (line: string) => void = console.log): Promise<number> {
  const started = performance.now();
  try {
    checkConfig(); // the settings, the module registry and the log writer are set up now, not by the first customer
    getPlatform();
  } catch (e) {
    log(`warm-up: settings failed (${e instanceof Error ? e.message : "error"})`);
  }
  for (const pack of listVerticals()) {
    for (const lang of LANGS) {
      try {
        for (const text of SAMPLES) understand(text, { lang, slots: loadPack(pack).slots });
        // And one whole turn through a throw-away engine (its own memory, no log, no model): the catalog's words and the pack's templates are read here too.
        const engine = createEngine({
          ports: { catalog: loadCatalog(pack), payment: new DemoPayment(), notify: new SimulatedNotify(), sessions: new MemorySessionStore() },
          defaultPack: pack,
          llm: null,
        });
        for (const [i, text] of SAMPLES.entries()) {
          await engine.handleTurn({ sessionId: `warmup-${pack}-${lang}-${i}`, lang, source: "typed", text, noLlm: true });
        }
      } catch (e) {
        log(`warm-up: ${pack}/${lang} failed (${e instanceof Error ? e.message : "error"})`);
      }
      await new Promise((r) => setImmediate(r)); // let waiting requests run between the steps
    }
  }
  const took = performance.now() - started;
  log(`warm-up: the rules are ready for ${listVerticals().length} packs in ${LANGS.length} languages (${(took / 1000).toFixed(1)} s)`);
  return took;
}
