"use client";

import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import Confirm from "./Confirm";

/** Deletes every saved conversation, after asking once. */
export default function ClearConversations({ count }: { count: number }) {
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  async function clear() {
    setBusy(true);
    await fetch("/api/admin/conversations", { method: "DELETE" }).catch(() => {});
    setBusy(false);
    router.refresh();
  }

  if (count === 0) return null;
  return (
    <Confirm title="Delete all conversations?" detail={`${count} saved turns are deleted for good, with any names and numbers customers typed.`} action="Delete" danger onConfirm={() => void clear()}>
      <Button type="button" variant="outline" disabled={busy}>
        <Trash2 aria-hidden="true" />
        {busy ? "Deleting..." : "Delete all conversations"}
      </Button>
    </Confirm>
  );
}
