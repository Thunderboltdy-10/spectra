"use client";

import { Suspense, useEffect } from "react";
import { useConvexAuth } from "convex/react";
import { UniversalKBar } from "../components/universal-kbar";
import { desktopInvoke } from "../desktop/desktop";
import { SpectraMark } from "@/components/spectra-mark";
import { useRouter } from "next/navigation";

/**
 * The page the Ctrl+Space window shows. The window is see-through, so the page
 * paints nothing but the haze and the island; signed out, the island only
 * offers to open Spectra, where signing in happens.
 */
export function OverlayPage() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const router = useRouter();
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.overlay = "";
    return () => {
      delete root.dataset.overlay;
    };
  }, []);
  if (isLoading) return null;
  if (!isAuthenticated) {
    return (
      <div className="overlay-stage">
        <button
          type="button"
          className="overlay-haze"
          aria-label="Put Spectra away"
          tabIndex={-1}
          onClick={() => void desktopInvoke("overlay_hide").catch(() => undefined)}
        />
        <div className="overlay-island">
          <div className="find-box find-box--island overlay-signed-out">
            <SpectraMark size={20} />
            <p>Sign in to Spectra to find and ask from anywhere.</p>
            <button
              type="button"
              className="overlay-signed-out-open"
              onClick={() =>
                void desktopInvoke("overlay_open", { path: "/sign-in" })
                  .then(() => desktopInvoke("overlay_hide"))
                  .catch(() => router.push("/sign-in"))
              }
            >
              Open Spectra
            </button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <Suspense fallback={null}>
      <UniversalKBar variant="overlay" />
    </Suspense>
  );
}
