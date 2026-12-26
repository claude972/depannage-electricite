import type { Metadata } from "next";
import { PublicInfoPage } from "@/components/role/public-site";

// Real route for the public « Tarifs indicatifs » page (same view as `/#pricing`), so the address itself answers.
export const metadata: Metadata = {
  title: "Tarifs indicatifs",
  description: "Estimations indicatives des dépannages électriques en Martinique. Le prix est confirmé par un devis avant travaux.",
  alternates: { canonical: "/tarifs" },
};

export default function Page() {
  return <PublicInfoPage view="pricing" />;
}
