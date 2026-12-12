import { capturing } from "@/core/dataPolicy";
import { NextResponse } from "next/server";
import { adminProtected, shownPin } from "@/core/adminAuth";
import { checkConfig } from "@/core/platform";
import { configFor, identify } from "@/core/shops";
import { faceStill } from "@/core/faceStill";
import { readManifest } from "@/core/packManifest";
import { offeredPacks } from "@/core/verticals";
import { resolveModes } from "@/core/modes";
import { liveRuntime } from "@/core/runtime";

export const dynamic = "force-dynamic";

/** Public part of the configuration for the kiosk: which pack, which languages, timer settings. */
export async function GET(req: Request) {
  const who = await identify(req);
  if (!who.ok) return NextResponse.json({ error: who.error }, { status: who.status });
  try {
    const config = configFor(who.identity, () => checkConfig());
    const { tenant, activePack, languages, turnMode, handsFree, camera, thresholds } = config;
    const screen = config.agent?.screen; // the shop's own welcome-screen words, if any
    const capture = who.identity.shopId ? capturing(config.data) : undefined; // what the screen asks for once there is an order
    const brand = config.brand?.accent || config.brand?.logo ? config.brand : undefined; // and its own colour and logo
    // The talking face is on and the store has put a still of it in data/avatar: show that instead of the drawn face until the video arrives.
    const modes = resolveModes(process.env, config, liveRuntime());
    const faceStillOn = modes.avatarVideo && faceStill() !== null;
    // Which face the kiosk shows: the photoreal one (GPU), else the 3D assistant (the default), else the plain drawn face.
    const avatar = modes.avatarVideo ? "photoreal" : modes.avatarCharacter ? "character" : "drawn";
    // For the setup note: what the store is set to, and the way into the admin (the PIN only when the server is told to publish it).
    const settings = { hearing: config.speech.hearing, voice: config.speech.voice, gemini: config.modules["agent.gemini"]?.enabled !== false };
    const pin = shownPin();
    const admin = { protected: adminProtected(), ...(pin ? { pin } : {}) };
    // The starter prices of a template are invented: the screen says "Demo data" until the shop's manager has looked the menu over (the checklist step), and always on the demo install.
    const demo = !who.identity.shop || who.identity.shop.onboarding?.menuReviewed !== true;
    // A counter that does two things names both, for the welcome screen.
    const packs = offeredPacks(config);
    const offers = packs.length > 1 ? packs.map((pack) => ({ pack, name: readManifest(pack).name })) : undefined;
    return NextResponse.json({ ...(offers ? { offers } : {}), tenant, activePack, languages, turnMode, handsFree, camera, thresholds, ...(screen ? { screen } : {}), ...(brand ? { brand } : {}), ...(capture ? { capture } : {}), faceStill: faceStillOn, avatar, settings, admin, demo, ...(who.identity.shop ? { shopName: who.identity.shop.name } : {}), ...(config.data?.consentText ? { consentText: config.data.consentText } : {}), ...(who.identity.preview ? { preview: { name: who.identity.kiosk?.name ?? "" } } : {}) });
  } catch (err) {
    console.error(err);
    return NextResponse.json({ error: "config_invalid" }, { status: 500 });
  }
}
