import type { Metadata } from "next";
import { PublicInfoPage } from "@/components/role/public-site";

// Real route for the public « Rejoindre le réseau » page (same view as `/#join`), so the address itself answers.
export const metadata: Metadata = {
  title: "Rejoindre le réseau",
  description: "Électriciens en Martinique : le dossier à préparer et le déroulement d’une candidature au réseau.",
  alternates: { canonical: "/rejoindre" },
};

export default function Page() {
  return <PublicInfoPage view="join" />;
}
