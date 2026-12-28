import type { MetadataRoute } from "next";

/** The pages meant to be found in search. */
const PAGES = [
  "/",
  "/landing/work/how-it-works",
  "/landing/work/chatgpt-and-claude",
  "/landing/work/desktop",
  "/landing/work/connectors",
  "/legal/privacy",
  "/legal/terms",
  "/legal/cookies",
];

export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((path) => ({ url: `https://spectra.ink${path}` }));
}
