import type { Metadata } from "next";
import { PublicInfoPage } from "@/components/role/public-site";
import { FAQ } from "@/components/role/public-lists";
import { faqLd, ldScript } from "@/lib/site-seo";

// Real route for the public « Aide » page (same view as `/#help`), so the address itself answers.
export const metadata: Metadata = {
  title: "Aide",
  description: "Le déroulement d’une intervention électrique en Martinique, les questions fréquentes et les moyens de nous joindre.",
  alternates: { canonical: "/aide" },
};

export default function Page() {
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={ldScript(faqLd(FAQ))} />
    <PublicInfoPage view="help" />
  </>;
}
