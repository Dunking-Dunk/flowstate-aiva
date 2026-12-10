"use client";

import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, look } from "./client";

/** Staff took the money for a counter order. Asks once, since it cannot be undone from here. */
export default function MarkPaid({ orderId, amount }: { orderId: string; amount: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function mark() {
    if (!window.confirm(`Did you receive ${amount} for ${orderId}?`)) return;
    setBusy(true);
    setError("");
    const r = await api(`/api/admin/orders/${encodeURIComponent(orderId)}/paid`, "POST", {});
    setBusy(false);
    if (!r.ok) return setError(r.message);
    router.refresh();
  }

  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button type="button" onClick={() => void mark()} disabled={busy} variant="outline">{busy ? "Saving..." : "Mark paid"}</Button>
      {error && <span role="alert" className="text-sm text-destructive">{error}</span>}
    </span>
  );
}
