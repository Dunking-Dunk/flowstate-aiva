import { NextResponse } from "next/server";
import { z } from "zod";
import { guard, failure, readBody } from "@/core/adminGuard";
import { addKiosk } from "@/core/shops";

export const dynamic = "force-dynamic";

const NewKiosk = z.strictObject({ id: z.string().min(1).max(60), shopId: z.string().min(1).max(60), name: z.string().min(1).max(80), pack: z.string().min(1).max(60) });

/** POST: a new counter in a shop, which runs one pack. The answer holds the pairing code (eight digits, ten minutes, shown this once). */
export async function POST(req: Request) {
  const denied = guard(req);
  if (denied) return denied;
  const read = await readBody(req);
  if ("response" in read) return read.response;
  const parsed = NewKiosk.safeParse(read.body);
  if (!parsed.success) return NextResponse.json({ error: "invalid", message: z.prettifyError(parsed.error) }, { status: 400 });
  try {
    const made = await addKiosk(parsed.data);
    return NextResponse.json({ ok: true, kiosk: made.kiosk, pairingCode: made.code, expiresAt: made.expiresAt }, { status: 201 });
  } catch (err) {
    return failure(err);
  }
}
