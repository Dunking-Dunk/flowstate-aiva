"use client";

import { useState } from "react";
import type { Expression } from "@/core/providers";
import { ProceduralCharacter, type Activity } from "./ProceduralCharacter";
import { TalkingHeadAvatar } from "./TalkingHeadAvatar";

export type { Activity };

/**
 * The 3D counter assistant, the default face in both tiers. Three layers, each the fallback of the one above:
 *   1. TalkingHead with the girl avatar (a rigged model, real facial animation);
 *   2. a simpler character built from basic shapes, if the model or its libraries do not load;
 *   3. the drawn face, if WebGL is not available at all (the caller handles that through `onUnavailable`).
 */
export function CharacterAvatar(props: {
  expression: Expression;
  activity: Activity;
  audio?: MediaStream | null;
  synthetic?: boolean;
  onUnavailable?: () => void;
  label?: string;
  full?: boolean;
  face?: string;
}) {
  const [simple, setSimple] = useState(false);
  if (simple) return <ProceduralCharacter {...props} />;
  return <TalkingHeadAvatar {...props} onUnavailable={() => setSimple(true)} />;
}
