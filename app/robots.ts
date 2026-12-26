import type { MetadataRoute } from "next";
import { siteIndexable, siteUrl } from "@/lib/site-seo";

// Site fermé : aucun « Disallow: / », sinon les moteurs ne liraient pas le noindex des pages.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
    ...(siteIndexable() ? { sitemap: siteUrl("/sitemap.xml") } : {}),
  };
}
