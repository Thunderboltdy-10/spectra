import type { MetadataRoute } from "next";

/** Pages that should stay out of search say so themselves, so they stay open to be read. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
    sitemap: "https://spectra.ink/sitemap.xml",
  };
}
