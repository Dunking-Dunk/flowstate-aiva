"use client";

import { useEffect } from "react";

/**
 * The address of a shop's page names the shop, so the platform admin's menu and the other screens must show that shop too: opened once when the address and
 * the opened shop differ (a link or a bookmark).
 */
export default function OpenShop({ shop }: { shop: string }) {
  useEffect(() => {
    void fetch("/api/admin/view-shop", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shop }) }).then((r) => {
      if (r.ok) window.location.reload();
    });
  }, [shop]);
  return null;
}
