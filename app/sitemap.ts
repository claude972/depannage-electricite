import type { MetadataRoute } from "next";
import { PUBLIC_PATHS, siteIndexable, siteUrl } from "@/lib/site-seo";

// Vide tant que le site est fermé aux moteurs de recherche.
export default function sitemap(): MetadataRoute.Sitemap {
  return siteIndexable() ? PUBLIC_PATHS.map((path) => ({ url: siteUrl(path) })) : [];
}
