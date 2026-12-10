"use client";

import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Banknote } from "lucide-react";
import { api } from "./client";
import Confirm from "./Confirm";

/** Staff took the money for a counter order. Asks once, since it cannot be undone from here. */
export default function MarkPaid({ orderId, amount }: { orderId: string; amount: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function mark() {
    setBusy(true);
    setError("");
    const r = await api(`/api/admin/orders/${encodeURIComponent(orderId)}/paid`, "POST", {});
    setBusy(false);
    if (!r.ok) return setError(r.message);
    router.refresh();
  }

  return (
    <span className="flex flex-wrap items-center gap-2">
      <Confirm title={`Did you receive ${amount}?`} detail={`Order ${orderId} is marked as paid. This cannot be undone here.`} action="Yes, it is paid" onConfirm={() => void mark()}>
        <Button type="button" size="sm" disabled={busy} variant="outline">
          <Banknote aria-hidden="true" />
          {busy ? "Saving..." : "Mark paid"}
        </Button>
      </Confirm>
      {error && <span role="alert" className="text-sm text-destructive">{error}</span>}
    </span>
  );
}
