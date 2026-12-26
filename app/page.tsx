import type { Metadata } from "next";
import CourantApp from "../components/courant-app";
import { faqLd, ldScript, organizationLd } from "@/lib/site-seo";
import { WEB_FAQ } from "../shared/public-home";

export const metadata: Metadata = { alternates: { canonical: "/" } };

export default function Page() {
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={ldScript(organizationLd())} />
    <script type="application/ld+json" dangerouslySetInnerHTML={ldScript(faqLd(WEB_FAQ.map(({ title, text }) => ({ question: title, answer: text }))))} />
    <CourantApp supportWhatsAppPhone={process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP_PHONE} showSupportPreview={process.env.VERCEL_ENV === "preview"} />
  </>;
}
