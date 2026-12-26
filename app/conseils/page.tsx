import type { Metadata } from "next";
import { PublicAdvice } from "../../components/role/public-advice";

export const metadata: Metadata = {
  title: "Le blog du dépannage",
  description: "Des conseils pour décrire une panne, lire un devis et préparer votre rendez-vous.",
  alternates: { canonical: "/conseils" },
};

export default function Page() {
  return <PublicAdvice />;
}
