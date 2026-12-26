import type { Metadata } from "next";
import type { ReactNode } from "react";
import { NOINDEX } from "@/lib/site-seo";

// The page itself is a client component: its title is set here.
export const metadata: Metadata = { title: "Nouveau mot de passe", robots: NOINDEX };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
