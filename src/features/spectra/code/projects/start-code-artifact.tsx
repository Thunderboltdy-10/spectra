"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { WorkHomeCancelled } from "../../bridge/device-works";
import { newArtifactPayload } from "../../components/blueprint-choices";
import { useTreeActions } from "../../organization/tree-client";

/** The other way to write code: something small, kept in the Library, that runs in the browser. */
export function StartCodeArtifact() {
  const router = useRouter();
  const { createWorkHere } = useTreeActions();
  const [making, setMaking] = useState(false);
  const start = async () => {
    setMaking(true);
    try {
      const { title, summary, content } = await newArtifactPayload("code");
      const { artifactId } = await createWorkHere({ blueprintKey: "code", title, summary, content, parentId: null });
      router.push(`/library/${encodeURIComponent(artifactId)}`);
    } catch (error) {
      setMaking(false);
      if (error instanceof WorkHomeCancelled) return;
      toast.error("The code artifact wasn’t created", { description: "Try again in a moment." });
    }
  };
  return (
    <>
      <p className="max-w-[44ch] text-caption text-[var(--text-secondary)]">For something small, a code artifact runs here in the browser and is kept in your Library.</p>
      <Button variant="ghost" disabled={making} onClick={() => void start()}>Start a code artifact</Button>
    </>
  );
}
