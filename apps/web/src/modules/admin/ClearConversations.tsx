"use client";

import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useState } from "react";

/** Deletes every saved conversation, after asking once. */
export default function ClearConversations({ count }: { count: number }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function clear() {
    setBusy(true);
    await fetch("/api/admin/conversations", { method: "DELETE" }).catch(() => {});
    setBusy(false);
    setAsking(false);
    router.refresh();
  }

  if (count === 0) return null;
  if (!asking) {
    return (
      <Button type="button" onClick={() => setAsking(true)} variant="outline">
        Delete all conversations
      </Button>
    );
  }
  return (
    <span className="flex items-center gap-2 rounded-xl bg-destructive/10 p-2 pl-4 text-[15px] font-medium">
      Delete {count} saved turns for good?
      <Button type="button" disabled={busy} onClick={() => void clear()} size="sm">
        {busy ? "Deleting..." : "Yes, delete"}
      </Button>
      <Button type="button" onClick={() => setAsking(false)} variant="link" className="h-auto p-0">
        Keep
      </Button>
    </span>
  );
}
