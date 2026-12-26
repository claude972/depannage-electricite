import type { Metadata } from "next";
import { AccountLookupPage } from "@/components/role/account-lookup-page";
import { NOINDEX } from "@/lib/site-seo";

export const metadata: Metadata = {
  title: "Suivre ma demande",
  description: "Connectez-vous à votre compte pour retrouver une intervention avec son numéro de dossier.",
  robots: NOINDEX,
};

export default function Page() {
  return <AccountLookupPage />;
}
