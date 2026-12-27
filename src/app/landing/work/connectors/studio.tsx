"use client";

import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { presentWork } from "@/features/spectra/artifacts/presentation";
import { StudioContractProvider, useStudioContractValue, type StudioContract } from "@/features/spectra/components/studio-contract";
import type { WorkType } from "@/features/spectra/work/registry";

/*
 * An artifact's own page in Spectra around an editor this page holds the
 * content of: the title over it, and the tools the editor puts in its bar.
 */

const SYNC: StudioContract["sync"] = { state: "saved", label: "Saved" };

export function Studio({ id, type, title, children }: { id: string; type: WorkType; title: string; children: ReactNode }) {
  const [open, setOpen] = useState<StudioContract["inspector"]["open"]>(null);
  const inspector = useMemo(() => ({ open, show: setOpen, hide: () => setOpen(null) }), [open]);
  const contract = useStudioContractValue({ artifactId: id, type, role: "edit", surface: "panel", sync: SYNC, density: "compact", inspector });
  return (
    <div className="sp-studio cn-studio">
      <div className="spectra-artifact-studio relative flex h-full min-h-0 flex-col" data-studio-mode="split" data-studio-density="compact" data-blueprint={type} style={{ "--studio-accent": presentWork(type, title).color } as CSSProperties}>
        <header className="spectra-artifact-header relative z-chrome flex shrink-0 flex-col bg-transparent">
          <div className="spectra-artifact-header-topline flex min-w-0 items-center justify-between gap-3">
            <div className="spectra-artifact-identity-cluster flex min-w-0 flex-1 items-center gap-2.5">
              <div className="spectra-artifact-identity">
                <span className="spectra-artifact-title min-h-6 overflow-hidden bg-transparent font-display font-semibold leading-tight text-[var(--text-primary)]">{title}</span>
              </div>
            </div>
          </div>
        </header>
        <StudioContractProvider value={contract}>{children}</StudioContractProvider>
      </div>
    </div>
  );
}
