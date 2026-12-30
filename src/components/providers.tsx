"use client";

import { DesktopDownloads } from "@/features/spectra/desktop/desktop-downloads";
import { ImageViewerHost } from "@/features/spectra/files/image-viewer-host";
import { Toaster } from "sonner";
import { CookieConsentManager } from "@/components/cookie-consent-manager";
import { KeptFocusGuards } from "@/components/kept-focus-guards";
import { QuietReturnFocus } from "@/components/quiet-return-focus";
import { ThemeProvider } from "@/components/theme-provider";
import { DynamicFavicon } from "@/components/spectra-logo";
import { GlobalErrorBoundary } from "@/components/global-error-boundary";
import { useRecoverableClerkAuth } from "./use-recoverable-clerk-auth";
import { DirectReadsSource } from "./direct-reads-source";
import { ConvexReactClient } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { LocalComputeCacheController } from "@/features/spectra/compute/cache/local-compute-cache-controller";
import { SpectraMotionConfig } from "@/features/spectra/motion/motion-primitives";
import { LifeField } from "@/features/spectra/life/life-field";
import { SchoolLoginSync } from "@/features/spectra/school/school-login-sync";
import { AiAllowanceNotice } from "@/features/spectra/settings/ui/ai-allowance-settings";
import { PageTimings } from "@/features/spectra/telemetry/page-timings";
import { AccountStorageBoundary } from "./account-storage-boundary";
import { setKeptQueryClient } from "@/features/spectra/data/use-kept-query";
import { LibraryIndexOpener } from "@/features/spectra/library-index/library-index-opener";
import { guardLeaving } from "@/features/spectra/data/leave-guard";
import { useLayoutProfile } from "@/features/spectra/shell/layout-profile";
import { HOME_PATH } from "@/app/landing/home/messages";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
const convexClient = convexUrl ? new ConvexReactClient(convexUrl, { unsavedChangesWarning: false }) : null;
if (convexClient) guardLeaving(convexClient);
setKeptQueryClient(convexClient);

function LiveDataProvider({ children }: { children: React.ReactNode }) {
  const { ownWindow } = useLayoutProfile();
  if (!convexClient) throw new Error("NEXT_PUBLIC_CONVEX_URL is required.");
  return <ConvexProviderWithClerk client={convexClient} useAuth={useRecoverableClerkAuth}><DirectReadsSource url={convexUrl!} /><AccountStorageBoundary>{ownWindow ? <SchoolLoginSync /> : null}<LibraryIndexOpener /><AiAllowanceNotice />{children}</AccountStorageBoundary></ConvexProviderWithClerk>;
}

/** The life field under and over every page, except the landing page, which has its own. */
function AppLifeField() {
  const pathname = usePathname();
  if (pathname === "/" || pathname?.startsWith("/landing")) return null;
  return <LifeField />;
}

function PathScopedErrorBoundary({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return <GlobalErrorBoundary resetKey={pathname}>{children}</GlobalErrorBoundary>;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const profile = useLayoutProfile();
  // The Home beside the sign-in form is a picture in a frame: the page around it has the window.
  const ownWindow = usePathname() !== HOME_PATH && profile.ownWindow;
  const content = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
    ? <LiveDataProvider>{children}</LiveDataProvider>
    : children;
  return (
    <PathScopedErrorBoundary>
      <ThemeProvider>
        <SpectraMotionConfig>
          {content}
          {ownWindow ? <AppLifeField /> : null}
        </SpectraMotionConfig>
        {ownWindow ? <DynamicFavicon /> : null}
        <LocalComputeCacheController />
        {ownWindow ? <CookieConsentManager /> : null}
        <QuietReturnFocus />
        <KeptFocusGuards />
        {ownWindow ? <PageTimings /> : null}
        <ImageViewerHost />
        {ownWindow ? <DesktopDownloads /> : null}
        <Toaster
          theme="system"
          position="bottom-right"
          offset={{ bottom: 104, right: 20 }}
          mobileOffset={{ bottom: "calc(88px + env(safe-area-inset-bottom, 0px))" }}
          closeButton
          richColors
          visibleToasts={3}
          expand
          toastOptions={{
            className: "!rounded-xl !border-[var(--border-default)] !bg-[var(--bg-elevated)] !text-[var(--text-primary)] !shadow-[var(--shadow-soft)]",
            descriptionClassName: "!text-[var(--text-secondary)]",
          }}
        />
      </ThemeProvider>
    </PathScopedErrorBoundary>
  );
}
