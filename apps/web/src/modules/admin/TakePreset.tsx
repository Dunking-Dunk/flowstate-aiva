"use client";

import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, look } from "./client";

/** Takes a preset's newer version for this shop. */
export default function TakePreset({ preset }: { preset: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function take() {
    setBusy(true);
    const r = await api("/api/admin/shop-presets", "POST", { preset });
    setBusy(false);
    if (r.ok) router.refresh();
    else setProblem(r.message);
  }
  return (
    <>
      <Button type="button" disabled={busy} onClick={() => void take()} variant="outline">{busy ? "Updating..." : "Use the update"}</Button>
      {problem && <p role="alert" className="mt-2 text-sm text-destructive">{problem}</p>}
    </>
  );
}
