import type { Metadata } from "next";
import { PublicCatalogue } from "@/components/role/public-service-list";

export const metadata: Metadata = {
  title: "Dépannages électriques",
  description: "Retrouvez les interventions de dépannage électrique et leurs estimations indicatives.",
  alternates: { canonical: "/prestations" },
};

export default function Page() {
  return <PublicCatalogue />;
}
