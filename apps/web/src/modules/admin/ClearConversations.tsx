"use client";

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
      <button type="button" onClick={() => setAsking(true)} className="h-11 rounded-xl border-[1.5px] border-[#D5D8DE] px-4 text-[15px] font-semibold">
        Delete all conversations
      </button>
    );
  }
  return (
    <span className="flex items-center gap-2 rounded-xl bg-[#FBEAEA] p-2 pl-4 text-[15px] font-medium">
      Delete {count} saved turns for good?
      <button type="button" disabled={busy} onClick={() => void clear()} className="h-10 rounded-lg bg-[#111111] px-4 font-semibold text-white disabled:opacity-40">
        {busy ? "Deleting..." : "Yes, delete"}
      </button>
      <button type="button" onClick={() => setAsking(false)} className="h-10 rounded-lg px-3 font-semibold underline">
        Keep
      </button>
    </span>
  );
}
