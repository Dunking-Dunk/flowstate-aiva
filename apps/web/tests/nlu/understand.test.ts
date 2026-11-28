import { describe, expect, it } from "vitest";
import { loadSlots, understand } from "@/nlu";
import type { LangCode } from "@/core/types";
import cases from "../fixtures/utterances.json";

interface Case {
  name: string;
  lang: LangCode;
  pack: "ticketing" | "tv-retail";
  text: string;
  expecting?: string;
  current?: Record<string, string | number>;
  stt?: number;
  expect: {
    slots: Record<string, string | number>;
    corrected?: Record<string, string | number>;
    confidence?: Record<string, number>;
    ambiguousWith?: Record<string, (string | number)[]>;
    primary?: string;
    clearAffirm?: boolean;
    clearDeny?: boolean;
    conflict?: boolean;
    textIncludes?: string[];
  };
}

describe("understanding an utterance (tests/fixtures/utterances.json)", () => {
  for (const c of cases as Case[]) {
    it(`${c.lang} ${c.pack}: ${c.name}  "${c.text}"`, () => {
      const current = c.current && Object.fromEntries(Object.entries(c.current).map(([k, v]) => [k, { value: v }]));
      const u = understand(c.text, {
        lang: c.lang,
        slots: loadSlots(c.pack),
        expecting: c.expecting,
        current,
        sttConfidence: c.stt,
      });
      const e = c.expect;

      expect(Object.fromEntries(u.updates.map((x) => [x.slot, x.value]))).toEqual(e.slots);
      for (const [slot, from] of Object.entries(e.corrected ?? {})) {
        const up = u.updates.find((x) => x.slot === slot);
        expect(up?.kind, `${slot} kind`).toBe("corrected");
        expect(up?.from, `${slot} from`).toBe(from);
      }
      for (const [slot, conf] of Object.entries(e.confidence ?? {})) {
        expect(u.updates.find((x) => x.slot === slot)?.confidence, `${slot} confidence`).toBeCloseTo(conf, 2);
      }
      for (const [slot, others] of Object.entries(e.ambiguousWith ?? {})) {
        expect(u.updates.find((x) => x.slot === slot)?.ambiguousWith).toEqual(others);
      }
      if (e.primary) expect(u.intents.primary).toBe(e.primary);
      if (e.clearAffirm !== undefined) expect(u.intents.clearAffirm).toBe(e.clearAffirm);
      if (e.clearDeny !== undefined) expect(u.intents.clearDeny).toBe(e.clearDeny);
      if (e.conflict !== undefined) expect(u.intents.conflict).toBe(e.conflict);
      for (const word of e.textIncludes ?? []) expect(u.text).toContain(word);
    });
  }
});
