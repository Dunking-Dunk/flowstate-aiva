import { ensureShopCatalog, openCookie, publicKiosks } from "@/core/shops";
import { getKiosk } from "@/modules/postgres/data.mjs";
import { getPool } from "@/modules/postgres/pool";

export const dynamic = "force-dynamic";

/** GET /shop/<kiosk id>: opens that counter in this browser, if the server lists it in PUBLIC_KIOSKS; any other id goes back to the platform's own demo. */
export async function GET(req: Request, { params }: { params: Promise<{ kiosk: string }> }) {
  const { kiosk: asked } = await params;
  const id = publicKiosks().includes(asked) ? asked : "";
  const pool = id ? getPool() : null;
  if (pool) {
    // A shop made by hand has no products yet: give it the pack's starting catalog. One it already has is left alone.
    const kiosk = await getKiosk(pool, id);
    if (kiosk) await ensureShopCatalog(kiosk.shopId, kiosk.pack);
  }
  // A relative address: behind a proxy the server does not know the one the visitor typed.
  return new Response(null, { status: 307, headers: { Location: "/", "Set-Cookie": openCookie(id, req), "Cache-Control": "no-store" } });
}
