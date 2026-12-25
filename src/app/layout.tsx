import type { Metadata, Viewport } from "next";
import { ClerkProvider } from "@clerk/nextjs";
import { Figtree, IBM_Plex_Mono, Newsreader } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/providers";
import { SkipLink } from "@/components/ui/skip-link";
import { getClerkPublishableKey } from "@/lib/clerk-config";
import { checkDeploymentConsistency } from "@/lib/boot-diagnostics";
import { BOOT_SCRIPT } from "./boot-script";

// Run at module load time (server only). Logs a warning if the Convex
// deployment and public URL variables disagree on environment.
checkDeploymentConsistency();

// The type system (docs/design/LANGUAGE.md): Figtree for the interface, Newsreader for titles and
// reading, Plex Mono for code and figures.
const figtree = Figtree({
  variable: "--font-figtree",
  subsets: ["latin"],
  display: "swap",
});

const newsreader = Newsreader({
  variable: "--font-newsreader",
  subsets: ["latin"],
  style: ["normal", "italic"],
  axes: ["opsz"],
  display: "swap",
});

const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
  // Only code uses it, so it is fetched when code is on the page.
  preload: false,
});

export const metadata: Metadata = {
  title: "Spectra — The AI School Platform",
  description:
    "Spectra is a collaborative AI workspace for connected artifacts, people, and evidence.",
  icons: {
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/favicon.png", type: "image/png", sizes: "64x64" },
    ],
    apple: [{ url: "/icon-192.png", sizes: "192x192" }],
  },
  openGraph: {
    title: "Spectra — The AI School Platform",
    description:
      "Spectra is a collaborative AI workspace for connected artifacts, people, and evidence.",
    siteName: "Spectra",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // The desk reaches under a phone's notch and home bar; what stands there keeps clear of them itself.
  viewportFit: "cover",
  // Where the browser can, the page makes room for the on-screen keyboard instead of hiding behind it.
  interactiveWidget: "resizes-content",
  // The desk's two colours, for the strip a phone draws above the page: the browser reads them before any stylesheet.
  themeColor: [
    // eslint-disable-next-line spectra/no-raw-hex-in-styles -- the browser's own bar takes no variables
    { media: "(prefers-color-scheme: light)", color: "#f3f1ec" },
    // eslint-disable-next-line spectra/no-raw-hex-in-styles -- the browser's own bar takes no variables
    { media: "(prefers-color-scheme: dark)", color: "#121211" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const publishableKey = getClerkPublishableKey();

  const content = (
    // The font variables sit on the root, where the tokens that name them (--font-sans, --font-display) are declared.
    <html lang="en" suppressHydrationWarning className={`${figtree.variable} ${newsreader.variable} ${plexMono.variable}`}>
      <head>
        <meta name="color-scheme" content="light dark" />
        <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
      </head>
      <body className="antialiased">
        <SkipLink />
        <div id="page-content" tabIndex={-1}>
          <Providers>{children}</Providers>
        </div>
      </body>
    </html>
  );

  if (!publishableKey) {
    return content;
  }

  return (
    <ClerkProvider
      publishableKey={publishableKey}
      signInFallbackRedirectUrl="/workspace"
      signUpFallbackRedirectUrl="/workspace"
      afterSignOutUrl="/"
    >
      {content}
    </ClerkProvider>
  );
}
