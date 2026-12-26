import type { Metadata } from "next";
import { AccountDeletionPage } from "@/components/role/account-deletion-page";
import { NOINDEX } from "@/lib/site-seo";

// Public page, readable without an account: the stores require a web address explaining how to delete it.
export const metadata: Metadata = {
  title: "Supprimer mon compte",
  description: "Comment demander la suppression de votre compte DomDépannage et des données associées.",
  alternates: { canonical: "/suppression-compte" },
  robots: NOINDEX,
};

export default function Page() {
  return <AccountDeletionPage />;
}
